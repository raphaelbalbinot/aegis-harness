#!/usr/bin/env node
// @ts-check
/**
 * scripts/compare-roi.mjs — Instrumentação de ROI Real (Com Aegis vs. Sem Aegis) & Histórico FinOps (BDD-04)
 *
 * - Nível 1 (A/B): compara conversas `--baseline` vs `--aegis` (issues independentes ou épicos inteiros),
 *   varrendo recursivamente `transcript.jsonl` do pai + todos os subagentes filhos.
 * - Nível 2 (Histórico): registra entregas contínuas em `docs/FINOPS_HISTORY.md` + `scratch/finops_history.jsonl` (zero `--amend`).
 */

import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { aggregateStepsIntoBuckets, formatTokensCompact } from './aegis-finops-telemetry.mjs';
import {
  extractChildConversationIds,
  parseTranscriptLines,
  resolveAntigravityTranscriptPath,
} from './finops-ide-adapters.mjs';
import {
  buildFinOpsMetricsSummary,
  recordFinOpsHistory,
  renderFinOpsReport,
  runPostCommitFinOpsRecorder,
  sanitizeMarkdownCell,
} from './finops-watermark.mjs';
import { ensurePricingSyncedAsync } from './sync-finops-pricing.mjs';

export {
  extractChildConversationIds,
  parseTranscriptLines,
  recordFinOpsHistory,
  renderFinOpsReport,
  runPostCommitFinOpsRecorder,
  sanitizeMarkdownCell,
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const NESTED_SCRIPT_PARENTS = new Set(['templates', '.agents', '.agent']);

/**
 * Resolve a raiz do repositório suportando scripts em `scripts/`, `templates/scripts/`, `.agents/scripts/` e `.agent/scripts/` (GF-02, GF-11).
 * @param {string} [scriptDir]
 * @returns {string}
 */
export function resolveRepoRootFromScriptDir(scriptDir = __dirname) {
  const parentDir = path.resolve(scriptDir, '..');
  return NESTED_SCRIPT_PARENTS.has(path.basename(parentDir))
    ? path.resolve(parentDir, '..')
    : parentDir;
}

const REPO_ROOT = resolveRepoRootFromScriptDir(__dirname);
const PERCENT_SCALE = 100;
const ISO_DATE_LENGTH = 10;
const SHORT_ID_LENGTH = 8;
const COST_DECIMALS = 2;
const USD_PRECISION = 4;
const CACHE_HIT_DECIMALS = 1;
const JSON_INDENT = 2;
const CLI_ARGS_OFFSET = 2;

function accumulateModelRow(merged, item) {
  const prev = merged.get(item.model);
  if (!prev) {
    merged.set(item.model, { ...item });
    return;
  }
  prev.calls += item.calls;
  prev.mediaUnits += item.mediaUnits;
  prev.inputTokens += item.inputTokens;
  prev.cacheReadTokens += item.cacheReadTokens;
  prev.outputTokens += item.outputTokens;
  prev.realUsd = Number((prev.realUsd + item.realUsd).toFixed(USD_PRECISION));
  prev.noCacheUsd = Number((prev.noCacheUsd + item.noCacheUsd).toFixed(USD_PRECISION));
}

function mergeByModelLists(conversations) {
  const merged = new Map();
  for (const item of conversations.flatMap((conv) => conv.byModel ?? [])) {
    accumulateModelRow(merged, item);
  }
  return Array.from(merged.values());
}

function walkConversationTree({ rootId, brainDir, visited }) {
  const queue = [{ id: rootId, depth: 0 }];
  const allSteps = [];
  const trackedChildConversationIds = new Set();
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || visited.has(current.id)) continue;
    visited.add(current.id);
    const steps = parseTranscriptLines(resolveAntigravityTranscriptPath(brainDir, current.id));
    if (current.depth > 0 && steps.length > 0) trackedChildConversationIds.add(current.id);
    allSteps.push(...steps);
    for (const childId of extractChildConversationIds(steps)) {
      if (!visited.has(childId)) queue.push({ id: childId, depth: current.depth + 1 });
    }
  }
  return { allSteps, trackedChildConversationIds };
}

function collectSingleRootTree({ rootId, brainDir, visited, rootDir, strict }) {
  const { allSteps, trackedChildConversationIds } = walkConversationTree({ rootId, brainDir, visited });
  const { totalBucket, modelMap, unmappedModels } = aggregateStepsIntoBuckets(allSteps, { rootDir, strict, trackedChildConversationIds });
  const summary = buildFinOpsMetricsSummary({ totalBucket, modelMap, unmappedModels, subagentsCount: trackedChildConversationIds.size, steps: allSteps });
  return { conversationId: rootId, ...summary };
}

/**
 * Agrega métricas de uma lista de conversas (issue única ou épico multi-issue) incluindo subagentes.
 * @param {{ conversationIds: string[]; brainDir?: string; rootDir?: string; strict?: boolean }} options
 */
export function collectConversationTreeMetrics({ conversationIds, brainDir, rootDir, strict }) {
  const resolvedBrainDir = brainDir ?? path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
  const visited = new Set();
  const perConversation = conversationIds.map((rootId) =>
    collectSingleRootTree({ rootId, brainDir: resolvedBrainDir, visited, rootDir: rootDir ?? REPO_ROOT, strict }),
  );
  const totals = perConversation.reduce(
    (acc, item) => ({
      calls: acc.calls + item.calls,
      subagents: acc.subagents + item.subagents,
      inputTokens: acc.inputTokens + item.inputTokens,
      cacheReadTokens: acc.cacheReadTokens + item.cacheReadTokens,
      outputTokens: acc.outputTokens + item.outputTokens,
      realUsd: Number((acc.realUsd + item.realUsd).toFixed(USD_PRECISION)),
      noCacheUsd: Number((acc.noCacheUsd + item.noCacheUsd).toFixed(USD_PRECISION)),
      wallClockSeconds: acc.wallClockSeconds + item.wallClockSeconds,
    }),
    { calls: 0, subagents: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, realUsd: 0, noCacheUsd: 0, wallClockSeconds: 0 },
  );
  const totalIn = totals.inputTokens + totals.cacheReadTokens;
  const cacheHitPct = totalIn > 0 ? Number(((totals.cacheReadTokens / totalIn) * PERCENT_SCALE).toFixed(CACHE_HIT_DECIMALS)) : 0;
  const unmappedModels = Array.from(new Set(perConversation.flatMap((c) => c.unmappedModels ?? [])));
  return { ...totals, cacheHitPct, byModel: mergeByModelLists(perConversation), unmappedModels, perConversation };
}

function formatDeltaPercent(baselineValue, aegisValue) {
  if (baselineValue <= 0) return 'N/A';
  const delta = ((aegisValue - baselineValue) / baselineValue) * PERCENT_SCALE;
  const sign = delta > 0 ? '+' : '';
  return `${sign}${delta.toFixed(CACHE_HIT_DECIMALS)}%`;
}

/**
 * Gera a tabela Markdown comparativa A/B (Sem Aegis vs. Com Aegis), incluindo tempo de máquina e curva por issue.
 * @param {{ label: string; scenario: string; baseline: ReturnType<typeof collectConversationTreeMetrics>; aegis: ReturnType<typeof collectConversationTreeMetrics> }} options
 * @returns {string}
 */
export function formatRoiComparisonMarkdown({ label, scenario, baseline, aegis }) {
  const safeLabel = sanitizeMarkdownCell(label);
  const safeScenario = sanitizeMarkdownCell(scenario);
  const lines = [
    `## 📊 Comparativo ROI Real — ${safeLabel} (\`${safeScenario}\`)`,
    '',
    '| Métrica | Sem Aegis (Baseline) | Com Aegis | Delta (%) |',
    '| :--- | :---: | :---: | :---: |',
    `| **Chamadas (Steps)** | \`${baseline.calls}\` | \`${aegis.calls}\` | \`${formatDeltaPercent(baseline.calls, aegis.calls)}\` |`,
    `| **Subagentes Filhos** | \`${baseline.subagents}\` | \`${aegis.subagents}\` | \`${formatDeltaPercent(baseline.subagents, aegis.subagents)}\` |`,
    `| **Tempo de Máquina (s)** | \`${baseline.wallClockSeconds}s\` | \`${aegis.wallClockSeconds}s\` | \`${formatDeltaPercent(baseline.wallClockSeconds, aegis.wallClockSeconds)}\` |`,
    `| **Input Novo** | \`${formatTokensCompact(baseline.inputTokens)}\` | \`${formatTokensCompact(aegis.inputTokens)}\` | \`${formatDeltaPercent(baseline.inputTokens, aegis.inputTokens)}\` |`,
    `| **Cache Lido (Hit %)** | \`${formatTokensCompact(baseline.cacheReadTokens)} (${baseline.cacheHitPct}%)\` | \`${formatTokensCompact(aegis.cacheReadTokens)} (${aegis.cacheHitPct}%)\` | \`${formatDeltaPercent(baseline.cacheReadTokens, aegis.cacheReadTokens)}\` |`,
    `| **Output** | \`${formatTokensCompact(baseline.outputTokens)}\` | \`${formatTokensCompact(aegis.outputTokens)}\` | \`${formatDeltaPercent(baseline.outputTokens, aegis.outputTokens)}\` |`,
    `| **Custo Real (com Cache)** | **\`US$ ${baseline.realUsd.toFixed(COST_DECIMALS)}\`** | **\`US$ ${aegis.realUsd.toFixed(COST_DECIMALS)}\`** | **\`${formatDeltaPercent(baseline.realUsd, aegis.realUsd)}\`** |`,
  ];
  if (aegis.perConversation.length > 1) {
    lines.push('', '### Curva por Issue (Com Aegis)', '| # | Conversa | Subagentes | Tempo (s) | Cache Hit % | Custo Real (US$) |', '| :---: | :--- | :---: | :---: | :---: | :---: |');
    aegis.perConversation.forEach((item, index) => {
      lines.push(`| ${index + 1} | \`${sanitizeMarkdownCell(item.conversationId.slice(0, SHORT_ID_LENGTH))}\` | \`${item.subagents}\` | \`${item.wallClockSeconds}s\` | \`${item.cacheHitPct}%\` | \`US$ ${item.realUsd.toFixed(COST_DECIMALS)}\` |`);
    });
  }
  return lines.join('\n');
}

function parseBoundedMetric({ flagName, rawValue, min, max, integer = false }) {
  if (rawValue === undefined || rawValue.trim() === '') {
    throw new RangeError(`Flag ${flagName} requer valor numérico entre ${min} e ${max}; recebido: ${JSON.stringify(rawValue)}.`);
  }
  const parsed = Number(rawValue);
  const invalidType = !Number.isFinite(parsed) || (integer && !Number.isInteger(parsed));
  if (invalidType || parsed < min || parsed > max) {
    throw new RangeError(`Valor inválido para ${flagName}: recebido "${rawValue}", esperado ${integer ? 'inteiro' : 'número'} entre ${min} e ${max}.`);
  }
  return parsed;
}

const CLI_VALUE_HANDLERS = new Map([
  ['--baseline', (args, raw) => { args.baseline = raw.split(',').map((s) => s.trim()).filter(Boolean); }],
  ['--aegis', (args, raw) => { args.aegis = raw.split(',').map((s) => s.trim()).filter(Boolean); }],
  ['--scenario', (args, raw) => { args.scenario = raw; }],
  ['--label', (args, raw) => { args.label = raw; }],
  ['--defects', (args, raw) => { args.defects = parseBoundedMetric({ flagName: '--defects', rawValue: raw, min: 0, max: Number.MAX_SAFE_INTEGER, integer: true }); }],
  ['--deviations-pct', (args, raw) => { args.deviationsPct = parseBoundedMetric({ flagName: '--deviations-pct', rawValue: raw, min: 0, max: PERCENT_SCALE }); }],
  ['--spec-drift-pct', (args, raw) => { args.specDriftPct = parseBoundedMetric({ flagName: '--spec-drift-pct', rawValue: raw, min: 0, max: PERCENT_SCALE }); }],
  ['--tests-count', (args, raw) => { args.testsCount = parseBoundedMetric({ flagName: '--tests-count', rawValue: raw, min: 0, max: Number.MAX_SAFE_INTEGER, integer: true }); }],
  ['--state-file', (args, raw) => { args.stateFile = path.resolve(raw); }],
  ['--brain-dir', (args, raw) => { args.brainDir = path.resolve(raw); }],
  ['--host', (args, raw) => { args.host = raw; }],
  ['--history-doc', (args, raw) => { args.historyDoc = path.resolve(raw); }],
  ['--jsonl-path', (args, raw) => { args.jsonlPath = path.resolve(raw); }],
]);

const CLI_BOOL_FLAGS = new Map([
  ['--record', 'record'],
  ['--json', 'json'],
  ['--post-commit', 'postCommit'],
  ['--render-report', 'renderReport'],
  ['--strict-pricing', 'strictPricing'],
  ['--no-auto-sync', 'noAutoSync'],
]);

/** Resolve o título do commit HEAD como rótulo padrão quando `--label` não é informado. */
export function resolveCommitLabel(repoRoot = REPO_ROOT) {
  try {
    const subject = execFileSync('git', ['log', '-1', '--pretty=%s'], { cwd: repoRoot, shell: false, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return subject ? subject : 'Entrega sem rótulo';
  } catch {
    return 'Entrega sem rótulo';
  }
}

/**
 * Faz o parse validado de argumentos CLI sem flags de reescrita de histórico (GF-05, GF-06, BDD-04).
 * @param {string[]} argv
 */
export function parseCliArguments(argv) {
  const args = { baseline: [], aegis: [], scenario: 'issue', label: null, host: null, stateFile: null, brainDir: null, historyDoc: null, jsonlPath: null, record: false, json: false, postCommit: false, renderReport: false, strictPricing: false, noAutoSync: false, defects: 0, deviationsPct: null, specDriftPct: null, testsCount: null };
  for (let idx = 0; idx < argv.length; idx += 1) {
    const token = argv[idx];
    const boolKey = CLI_BOOL_FLAGS.get(token);
    if (boolKey) { args[boolKey] = true; continue; }
    const handler = CLI_VALUE_HANDLERS.get(token);
    if (!handler) continue;
    const nextValue = argv[idx + 1];
    if (nextValue === undefined || nextValue.startsWith('--')) {
      throw new RangeError(`Flag ${token} requer um valor subsequente; recebido: ${JSON.stringify(nextValue)}.`);
    }
    handler(args, nextValue);
    idx += 1;
  }
  return args;
}

function persistAndFormatCliResult({ args, resolvedLabel, aegis, baseline }) {
  if (args.record) {
    recordFinOpsHistory({
      historyDocPath: path.join(REPO_ROOT, 'docs', 'FINOPS_HISTORY.md'),
      record: { date: new Date().toISOString().slice(0, ISO_DATE_LENGTH), mode: baseline ? 'ab' : 'passive', scenario: args.scenario, label: resolvedLabel, defects: args.defects, deviationsPct: args.deviationsPct, testsCount: args.testsCount, specDriftPct: args.specDriftPct, baseline, aegis },
    });
  }
  if (args.json) {
    return JSON.stringify({ label: resolvedLabel, scenario: args.scenario, deviationsPct: args.deviationsPct, testsCount: args.testsCount, specDriftPct: args.specDriftPct, baseline, aegis }, null, JSON_INDENT);
  }
  return baseline
    ? formatRoiComparisonMarkdown({ label: resolvedLabel, scenario: args.scenario, baseline, aegis })
    : `Registrado: ${resolvedLabel} (${args.scenario}) — US$ ${aegis.realUsd.toFixed(COST_DECIMALS)} | ${aegis.wallClockSeconds}s | Cache Hit: ${aegis.cacheHitPct}% | Subagentes: ${aegis.subagents}`;
}

async function handlePostCommitCli(args) {
  const outcome = await runPostCommitFinOpsRecorder({
    repoRoot: REPO_ROOT, host: args.host ?? undefined, brainDir: args.brainDir ?? undefined,
    statePath: args.stateFile ?? undefined, conversationIds: args.aegis, scenario: args.scenario,
    label: args.label, noAutoSync: args.noAutoSync, strictPricing: args.strictPricing,
  });
  if (args.json) { process.stdout.write(`${JSON.stringify(outcome, null, JSON_INDENT)}\n`); return; }
  if (outcome.skipped) return;
  process.stdout.write(`FinOps pós-commit: ${outcome.label} — US$ ${outcome.metrics.realUsd.toFixed(COST_DECIMALS)} | ${outcome.metrics.calls} calls | Cache Hit: ${outcome.metrics.cacheHitPct}%\n`);
}

async function runCli() {
  let args;
  try { args = parseCliArguments(process.argv.slice(CLI_ARGS_OFFSET)); } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
    return;
  }
  if (args.renderReport) {
    const result = renderFinOpsReport({ historyDocPath: args.historyDoc ?? undefined, jsonlPath: args.jsonlPath ?? undefined });
    process.stdout.write(args.json ? `${JSON.stringify(result, null, JSON_INDENT)}\n` : `Relatório FinOps atualizado: ${result.rendered} entrega(s) -> ${result.historyDocPath}\n`);
    return;
  }
  if (args.postCommit) { await handlePostCommitCli(args); return; }
  if (args.aegis.length === 0) {
    process.stderr.write('Uso: node .agents/scripts/compare-roi.mjs --aegis <id1,id2> [--baseline <id3,id4>] [--scenario issue|epic] [--label "..."] [--post-commit] [--render-report] [--strict-pricing] [--no-auto-sync] [--record] [--json]\n');
    process.exitCode = 1;
    return;
  }
  await ensurePricingSyncedAsync({ rootDir: REPO_ROOT, noAutoSync: args.noAutoSync });
  const aegis = collectConversationTreeMetrics({ conversationIds: args.aegis, strict: args.strictPricing });
  const baseline = args.baseline.length > 0 ? collectConversationTreeMetrics({ conversationIds: args.baseline, strict: args.strictPricing }) : null;
  process.stdout.write(`${persistAndFormatCliResult({ args, resolvedLabel: args.label ?? resolveCommitLabel(), aegis, baseline })}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli().catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
