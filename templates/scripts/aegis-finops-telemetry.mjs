#!/usr/bin/env node
// @ts-check
/**
 * scripts/aegis-finops-telemetry.mjs — Motor de Telemetria FinOps por Fase, Modelo & Mídia (GF-01..GF-09)
 *
 * Gera duas tabelas enxutas para o fechamento da Issue:
 * 1. Tabela 1 — Consumo por Fase (`DEFINE & PLAN` | `BUILD` | `REVIEW` | `TOTAL DESTA ISSUE`)
 * 2. Tabela 2 — Breakdown por Modelo Efetivamente Utilizado (`calls > 0`, preservando `step.model`)
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  isCatalogStale,
  loadPricingCatalog,
  normalizeCanonicalModelId,
  resolveModelPricing,
} from './finops-pricing-engine.mjs';
import { ensurePricingSyncedAsync } from './sync-finops-pricing.mjs';

const ideAdapters = await import('./finops-ide-adapters.mjs').catch(() => null);

export { loadPricingCatalog, normalizeCanonicalModelId, resolveModelPricing };

const TOKENS_PER_MILLION = 1000000;
const TOKENS_PER_THOUSAND = 1000;
const PERCENT_SCALE = 100;
const PHASE_NAMES = Object.freeze(['DEFINE & PLAN', 'BUILD', 'REVIEW']);
const MEDIA_CLI_REGEX = /gemini-api\s+(image|tts|video|music)\b([^"'\n]*)/i;
const MODEL_FLAG_REGEX = /--model(?:=|\s+)([^\s"']+)/i;
const RES_FLAG_REGEX = /\b(0\.5k|1k|2k|4k|720p|1080p)\b/i;

function resolveUnitRate(pricing, resolution) {
  const resKey = String(resolution || 'default').toLowerCase();
  if (pricing.unitRates) return pricing.unitRates[resKey] ?? pricing.unitRates.default ?? 0;
  if (pricing.perSecondRates) return pricing.perSecondRates[resKey] ?? pricing.perSecondRates.default ?? 0;
  return 0;
}

function computeUnitMediaUsd(metric, pricing, inputTokens) {
  const qty = pricing.perSecondRates && Number(metric.durationSeconds ?? 0) > 0
    ? Number(metric.durationSeconds)
    : Math.max(1, Number(metric.mediaUnits ?? 1));
  const mediaUsd = qty * resolveUnitRate(pricing, metric.resolution);
  const inputUsd = (inputTokens / TOKENS_PER_MILLION) * pricing.inRate;
  return { realUsd: inputUsd + mediaUsd, noCacheUsd: inputUsd + mediaUsd, pricing };
}

/**
 * Calcula custo real (com cache) e sem cache de um passo textual ou de mídia em US$.
 * @param {{ model: string; inputTokens?: number; cacheReadTokens?: number; outputTokens?: number; stepDate?: string; mediaUnits?: number; durationSeconds?: number; resolution?: string }} metric
 * @param {{ catalog?: ReturnType<typeof loadPricingCatalog>; rootDir?: string; referenceDate?: string; strict?: boolean }} [options]
 */
export function computeStepUsdCosts(metric, options = {}) {
  const inputTokens = Number(metric.inputTokens ?? 0);
  const cacheReadTokens = Number(metric.cacheReadTokens ?? 0);
  const outputTokens = Number(metric.outputTokens ?? 0);
  const pricing = resolveModelPricing(metric.model, {
    ...options,
    stepDate: metric.stepDate || options.referenceDate,
    promptTokens: inputTokens + cacheReadTokens,
  });
  if (!pricing.matched) return { realUsd: 0, noCacheUsd: 0, pricing };
  const hasUnitMedia = Number(metric.mediaUnits ?? 0) > 0 || Number(metric.durationSeconds ?? 0) > 0;
  if (hasUnitMedia && (pricing.unitRates || pricing.perSecondRates)) {
    return computeUnitMediaUsd(metric, pricing, inputTokens);
  }
  const modalityRates = { image: pricing.imageOutRate, video: pricing.videoOutRate };
  const outRate = modalityRates[pricing.modality] ?? pricing.outRate;
  const inputUsd = (inputTokens / TOKENS_PER_MILLION) * pricing.inRate;
  const cacheUsd = (cacheReadTokens / TOKENS_PER_MILLION) * pricing.cacheRate;
  const fullCacheAsInputUsd = (cacheReadTokens / TOKENS_PER_MILLION) * pricing.inRate;
  const outputUsd = (outputTokens / TOKENS_PER_MILLION) * outRate;
  return { realUsd: inputUsd + cacheUsd + outputUsd, noCacheUsd: inputUsd + fullCacheAsInputUsd + outputUsd, pricing };
}

function inferStepPhase(step, currentPhase) {
  if (typeof step?.phase === 'string' && PHASE_NAMES.includes(step.phase)) return step.phase;
  const toolBlob = JSON.stringify(step?.tool_calls ?? '');
  if (/review\.mjs|review\.ps1|Revisor Tecnico Senior/i.test(toolBlob)) return 'REVIEW';
  if (/snapshot-slice|verify-slice|slice-executor|generate_image|image-generator/i.test(toolBlob)) return 'BUILD';
  return currentPhase;
}

function createEmptyBucket(label, meta = {}) {
  return {
    label,
    canonicalModel: meta.canonicalModel ?? '',
    modality: meta.modality ?? 'text',
    tierLabel: meta.tierLabel ?? '',
    matched: meta.matched ?? true,
    calls: 0,
    mediaUnits: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    realUsd: 0,
    noCacheUsd: 0,
  };
}

function addMetricToBucket(bucket, metric, costs) {
  bucket.calls += 1;
  bucket.mediaUnits += Number(metric.mediaUnits ?? 0);
  bucket.inputTokens += Number(metric.inputTokens ?? 0);
  bucket.cacheReadTokens += Number(metric.cacheReadTokens ?? 0);
  bucket.outputTokens += Number(metric.outputTokens ?? 0);
  bucket.realUsd += costs.realUsd;
  bucket.noCacheUsd += costs.noCacheUsd;
}

/**
 * Formata uma contagem de tokens de forma legível (`12.4k` ou `1.42M`).
 * @param {number} count
 * @returns {string}
 */
export function formatTokensCompact(count) {
  if (count >= TOKENS_PER_MILLION) return `${(count / TOKENS_PER_MILLION).toFixed(2)}M`;
  if (count >= TOKENS_PER_THOUSAND) return `${(count / TOKENS_PER_THOUSAND).toFixed(1)}k`;
  return String(count);
}

function formatUsdValue(usd, hasUnmapped) {
  return hasUnmapped ? `US$ ${usd.toFixed(2)} ⚠️` : `US$ ${usd.toFixed(2)}`;
}

function formatPhaseTableRow(bucket, { isTotal = false, hasUnmapped = false } = {}) {
  const totalIn = bucket.inputTokens + bucket.cacheReadTokens;
  const hitPct = totalIn > 0 ? ((bucket.cacheReadTokens / totalIn) * PERCENT_SCALE).toFixed(1) : '0.0';
  const safeLabel = bucket.label.replace(/\|/g, '\\|');
  const title = isTotal ? `**🏆 ${safeLabel}**` : `**${safeLabel}**`;
  const costStr = formatUsdValue(bucket.realUsd, isTotal && hasUnmapped);
  const costCell = isTotal
    ? `**\`${costStr}\`** *(Sem cache: \`US$ ${bucket.noCacheUsd.toFixed(2)}\`)*`
    : `\`${costStr}\``;
  return `| ${title} | \`${bucket.calls}\` | \`${formatTokensCompact(bucket.inputTokens)}\` | \`${formatTokensCompact(bucket.cacheReadTokens)} (${hitPct}%)\` | \`${formatTokensCompact(bucket.outputTokens)}\` | ${costCell} |`;
}

function formatModelTableRow(bucket) {
  const safeLabel = bucket.label.replace(/\|/g, '\\|');
  const costText = bucket.matched ? `**\`US$ ${bucket.realUsd.toFixed(2)}\`**` : '**`⚠️ Unmapped`**';
  const outLabel = bucket.mediaUnits > 0
    ? `${formatTokensCompact(bucket.outputTokens)} / ${bucket.mediaUnits}u`
    : formatTokensCompact(bucket.outputTokens);
  return `| \`${safeLabel}\` | ${bucket.tierLabel} | \`${bucket.calls}\` | \`${formatTokensCompact(bucket.inputTokens)}\` | \`${formatTokensCompact(bucket.cacheReadTokens)}\` | \`${outLabel}\` | ${costText} |`;
}

function loadLatestAntigravityFallback(brainDirOverride) {
  const brainDir = brainDirOverride ?? path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
  if (!fs.existsSync(brainDir)) return [];
  const candidates = [];
  for (const entry of fs.readdirSync(brainDir)) {
    const transcriptFile = path.join(brainDir, entry, '.system_generated', 'logs', 'transcript.jsonl');
    if (fs.existsSync(transcriptFile)) {
      candidates.push({ file: transcriptFile, mtimeMs: fs.statSync(transcriptFile).mtimeMs });
    }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  if (candidates.length === 0) return [];
  return fs.readFileSync(candidates[0].file, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    })
    .filter(Boolean);
}

/**
 * Localiza a sessão mais recente do host de IDE ativo (ou Antigravity) quando `steps` não é fornecido (GF-07b).
 * @param {{ host?: string; brainDir?: string; claudeDir?: string; codexDir?: string; opencodeDir?: string; repoRoot?: string }} [options]
 * @returns {Array<Record<string, any>>}
 */
export function loadLatestConversationSteps(options = {}) {
  if (!ideAdapters) return loadLatestAntigravityFallback(options.brainDir);
  const discovered = ideAdapters.discoverIdeSessions(options);
  if (!discovered.supported || discovered.conversations.length === 0) return [];
  const latest = discovered.conversations[0];
  return ideAdapters.parseIdeSessionSteps({ host: discovered.host, filePath: latest.filePath });
}

function parseSingleToolMediaCall(toolCall, stepDate, trackedChildIds) {
  const name = String(toolCall?.name ?? '');
  const args = typeof toolCall?.args === 'string' ? toolCall.args : JSON.stringify(toolCall?.args ?? toolCall?.arguments ?? {});
  if (name === 'invoke_subagent' && /image-generator/i.test(args) && trackedChildIds.size > 0) return null;
  if (name === 'generate_image') {
    const modelMatch = args.match(/"model"\s*:\s*"([^"]+)"/i);
    return { model: modelMatch ? modelMatch[1] : 'generate_image (sem modelo)', mediaUnits: 1, resolution: args.match(RES_FLAG_REGEX)?.[1], stepDate };
  }
  if (name === 'run_command' && MEDIA_CLI_REGEX.test(args)) {
    const modelMatch = args.match(MODEL_FLAG_REGEX);
    return { model: modelMatch ? modelMatch[1] : 'gemini-api-media (sem modelo)', mediaUnits: 1, resolution: args.match(RES_FLAG_REGEX)?.[1], stepDate };
  }
  return null;
}

function extractToolMediaMetrics(step, trackedChildIds) {
  if (!Array.isArray(step?.tool_calls) || step?.status === 'ERROR') return [];
  const stepDate = String(step?.created_at ?? step?.timestamp ?? '');
  return step.tool_calls.map((tc) => parseSingleToolMediaCall(tc, stepDate, trackedChildIds)).filter(Boolean);
}

function extractStepMetrics(step, trackedChildIds) {
  const stepDate = String(step?.created_at || step?.timestamp || '');
  if (Array.isArray(step?.media_usage) && step.media_usage.length > 0) {
    return step.media_usage.map((item) => ({
      model: String(item?.model ?? ''),
      inputTokens: Number(item?.inputTokens ?? 0),
      cacheReadTokens: Number(item?.cacheReadTokens ?? 0),
      outputTokens: Number(item?.outputTokens ?? 0),
      mediaUnits: Number(item?.units ?? 1),
      durationSeconds: Number(item?.durationSeconds ?? 0),
      resolution: item?.resolution,
      stepDate,
    }));
  }
  const metrics = [];
  if (!step?.type || step.type === 'PLANNER_RESPONSE') {
    metrics.push({
      model: String(step?.model ?? ''),
      inputTokens: Number(step?.input_tokens ?? 0),
      cacheReadTokens: Number(step?.cache_read_tokens ?? 0),
      outputTokens: Number(step?.output_tokens ?? 0),
      stepDate,
    });
  }
  metrics.push(...extractToolMediaMetrics(step, trackedChildIds));
  return metrics;
}

function recordStepMetric({ metric, activePhase, state, options }) {
  const displayModel = metric.model || 'unknown';
  const costs = computeStepUsdCosts(metric, { ...options, catalog: state.catalog });
  if (!costs.pricing.matched) state.unmappedSet.add(displayModel);
  if (!state.modelMap.has(displayModel)) {
    state.modelMap.set(displayModel, createEmptyBucket(displayModel, costs.pricing));
  }
  addMetricToBucket(state.phaseMap.get(activePhase) ?? state.phaseMap.get('BUILD'), metric, costs);
  addMetricToBucket(state.modelMap.get(displayModel), metric, costs);
  addMetricToBucket(state.totalBucket, metric, costs);
}

/**
 * Agrega passos de `transcript.jsonl` nos acumuladores por Fase, Modelo e Total (100% síncrono, GF-01).
 * @param {Array<Record<string, any>>} steps
 * @param {{ rootDir?: string; catalog?: ReturnType<typeof loadPricingCatalog>; referenceDate?: string; strict?: boolean; trackedChildConversationIds?: Set<string> }} [options]
 */
export function aggregateStepsIntoBuckets(steps, options = {}) {
  const state = {
    catalog: options.catalog ?? loadPricingCatalog({ rootDir: options.rootDir }),
    phaseMap: new Map(PHASE_NAMES.map((p) => [p, createEmptyBucket(p)])),
    modelMap: new Map(),
    unmappedSet: new Set(),
    totalBucket: createEmptyBucket('TOTAL DESTA ISSUE'),
  };
  const trackedChildIds = options.trackedChildConversationIds ?? new Set();
  let activePhase = 'DEFINE & PLAN';

  for (const step of steps) {
    activePhase = inferStepPhase(step, activePhase);
    for (const metric of extractStepMetrics(step, trackedChildIds)) {
      recordStepMetric({ metric, activePhase, state, options });
    }
  }
  return { phaseMap: state.phaseMap, modelMap: state.modelMap, totalBucket: state.totalBucket, unmappedModels: Array.from(state.unmappedSet), catalog: state.catalog };
}

function buildMarkdownWarnings(unmappedModels, staleness) {
  const warnings = [];
  if (unmappedModels.length > 0) {
    warnings.push('', `> ⚠️ **Custo parcial:** modelos sem tabela mapeada (\`${unmappedModels.join('`, `')}\`). Cadastre em \`harness.config.json\` (\`finops.modelPricing\` / \`finops.selfHostedPrefixes\`) ou execute \`node scripts/sync-finops-pricing.mjs\`.`);
  }
  if (staleness.stale) {
    warnings.push('', `> ℹ️ **Catálogo FinOps desatualizado** (última atualização: \`${staleness.updatedAt ?? 'desconhecida'}\`). Execute \`node scripts/sync-finops-pricing.mjs\` para sincronizar via LiteLLM.`);
  }
  return warnings;
}

/**
 * Gera o bloco Markdown com a Tabela 1 (por Fase) e Tabela 2 (por Modelo com `calls > 0`).
 * @param {Array<Record<string, any>>} [rawSteps]
 * @param {{ rootDir?: string; catalog?: ReturnType<typeof loadPricingCatalog>; referenceDate?: string; strict?: boolean }} [options]
 * @returns {string}
 */
export function computeIssueFinOpsMarkdown(rawSteps, options = {}) {
  const steps = Array.isArray(rawSteps) ? rawSteps : loadLatestConversationSteps(options);
  const { phaseMap, modelMap, totalBucket, unmappedModels, catalog } = aggregateStepsIntoBuckets(steps, options);
  const usedModels = Array.from(modelMap.values()).filter((row) => row.calls > 0);
  const savedUsd = Math.max(0, totalBucket.noCacheUsd - totalBucket.realUsd);
  const savedPct = totalBucket.noCacheUsd > 0 ? ((savedUsd / totalBucket.noCacheUsd) * PERCENT_SCALE).toFixed(1) : '0.0';
  const lines = [
    '## 💰 Telemetria FinOps da Entrega (`review.mjs`)',
    `- **Economia Real do Prompt Cache & Tiers DAG:** **\`US$ ${savedUsd.toFixed(2)} (-${savedPct}%)\`**`,
    '',
    '#### 1. Consumo por Fase do Ciclo Aegis (Issue Atual)',
    '| Fase da Entrega | Chamadas (`Steps`) | Input Novo | Cache Lido (`Hit %`) | Output | Custo Equiv. API (US$) |',
    '| :--- | :---: | :---: | :---: | :---: | :---: |',
    ...PHASE_NAMES.map((p) => formatPhaseTableRow(phaseMap.get(p))),
    formatPhaseTableRow(totalBucket, { isTotal: true, hasUnmapped: unmappedModels.length > 0 }),
    '',
    '#### 2. Breakdown por Modelo Efetivamente Utilizado nesta Issue (`calls > 0`)',
    '| Modelo (`transcript.jsonl`) | Tabela / Modalidade | Chamadas | Input Novo | Cache Lido | Output | Custo Equiv. API (US$) |',
    '| :--- | :---: | :---: | :---: | :---: | :---: | :---: |',
    ...usedModels.map((row) => formatModelTableRow(row)),
    ...buildMarkdownWarnings(unmappedModels, isCatalogStale(catalog, options.referenceDate)),
  ];
  return lines.join('\n');
}

function extractCliFlagValue(argv, flag) {
  const idx = argv.indexOf(flag);
  return idx >= 0 && argv[idx + 1] && !argv[idx + 1].startsWith('--') ? argv[idx + 1] : undefined;
}

async function runCli() {
  const argv = process.argv.slice(2);
  const host = extractCliFlagValue(argv, '--host');
  const steps = loadLatestConversationSteps({ host });
  const candidateModels = steps.map((s) => s?.model).filter(Boolean);
  await ensurePricingSyncedAsync({
    rootDir: process.cwd(),
    candidateModels,
    noAutoSync: argv.includes('--no-auto-sync'),
  });
  process.stdout.write(`${computeIssueFinOpsMarkdown(steps, { strict: argv.includes('--strict-pricing') })}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli().catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
