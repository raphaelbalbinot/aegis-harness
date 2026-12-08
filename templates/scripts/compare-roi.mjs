#!/usr/bin/env node
// @ts-check
/**
 * scripts/compare-roi.mjs — Instrumentação de ROI Real (Com Aegis vs. Sem Aegis) & Histórico FinOps
 *
 * - Nível 1 (A/B): compara conversas `--baseline` vs `--aegis` (issues independentes ou épicos inteiros),
 *   varrendo recursivamente `transcript.jsonl` do pai + todos os subagentes filhos.
 * - Nível 2 (Histórico): registra entregas contínuas em `docs/FINOPS_HISTORY.md` + `scratch/finops_history.jsonl`.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { aggregateStepsIntoBuckets, formatTokensCompact } from './aegis-finops-telemetry.mjs';
import { buildFinOpsMetricsSummary, runPostCommitFinOpsRecorder } from './finops-watermark.mjs';
import { ensurePricingSyncedAsync } from './sync-finops-pricing.mjs';

export { runPostCommitFinOpsRecorder };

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
const DEFAULT_HISTORY_TABLE_HEADER = [
  '# 💰 Histórico FinOps (`docs/FINOPS_HISTORY.md`)',
  '',
  '<!-- FINOPS-HISTORY:ROWS -->',
  '| Data | Cenário | Entrega / Issue / Épico | Chamadas | Subagentes | Input Novo | Cache Hit % | Output | Custo Real (US$) | Defeitos | Tempo (s) | Desvios (%) | Testes |',
  '| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |',
].join('\n');
const PERCENT_SCALE = 100;
const ENRICHED_AB_MIN_COLS = 10;
const ENRICHED_PASSIVE_MIN_COLS = 13;
const UUID_SUBAGENT_REGEX = /\\*"conversationId\\*"\s*:\s*\\*"([0-9a-f-]{8,64})\\*"/gi;
const HISTORY_MARKER = '<!-- FINOPS-HISTORY:ROWS -->';
const AB_MARKER = '<!-- FINOPS-AB:ROWS -->';

/**
 * Sanitiza texto para célula de tabela Markdown (evita injeção de `|`, quebras de linha e HTML).
 * @param {unknown} rawValue
 * @returns {string}
 */
export function sanitizeMarkdownCell(rawValue) {
  return String(rawValue ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\|/g, '\\|')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .trim();
}

/**
 * Lê e faz parse seguro das linhas JSON de um arquivo `transcript.jsonl`.
 * @param {string} transcriptPath
 * @returns {Array<Record<string, any>>}
 */
export function parseTranscriptLines(transcriptPath) {
  if (!fs.existsSync(transcriptPath)) return [];
  const rawLines = fs.readFileSync(transcriptPath, 'utf8').split(/\r?\n/).filter(Boolean);
  const parsed = [];
  for (const line of rawLines) {
    try {
      parsed.push(JSON.parse(line));
    } catch {
      continue;
    }
  }
  return parsed;
}

/**
 * Extrai IDs de conversas de subagentes filhos referenciados nos passos de um `transcript.jsonl`.
 * @param {Array<Record<string, any>>} steps
 * @returns {string[]}
 */
export function extractChildConversationIds(steps) {
  const discovered = new Set();
  for (const step of steps) {
    const serialized = JSON.stringify(step ?? '');
    for (const match of serialized.matchAll(UUID_SUBAGENT_REGEX)) {
      if (match[1]) discovered.add(match[1]);
    }
  }
  return Array.from(discovered);
}

/**
 * Resolve o caminho do `transcript.jsonl` de um `conversationId` no diretório `brainDir`.
 * @param {string} brainDir
 * @param {string} conversationId
 * @returns {string}
 */
function resolveTranscriptPath(brainDir, conversationId) {
  const safeId = path.basename(String(conversationId));
  if (!/^[0-9a-zA-Z_-]+$/.test(safeId)) {
    throw new RangeError(`conversationId inválido: recebido ${JSON.stringify(conversationId)}, esperado [0-9a-zA-Z_-]+`);
  }
  return path.join(brainDir, safeId, '.system_generated', 'logs', 'transcript.jsonl');
}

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
  prev.realUsd = Number((prev.realUsd + item.realUsd).toFixed(4));
  prev.noCacheUsd = Number((prev.noCacheUsd + item.noCacheUsd).toFixed(4));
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
    const steps = parseTranscriptLines(resolveTranscriptPath(brainDir, current.id));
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
      realUsd: Number((acc.realUsd + item.realUsd).toFixed(4)),
      noCacheUsd: Number((acc.noCacheUsd + item.noCacheUsd).toFixed(4)),
      wallClockSeconds: acc.wallClockSeconds + item.wallClockSeconds,
    }),
    { calls: 0, subagents: 0, inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, realUsd: 0, noCacheUsd: 0, wallClockSeconds: 0 },
  );
  const totalIn = totals.inputTokens + totals.cacheReadTokens;
  const cacheHitPct = totalIn > 0 ? Number(((totals.cacheReadTokens / totalIn) * PERCENT_SCALE).toFixed(1)) : 0;
  const unmappedModels = Array.from(new Set(perConversation.flatMap((c) => c.unmappedModels ?? [])));
  return { ...totals, cacheHitPct, byModel: mergeByModelLists(perConversation), unmappedModels, perConversation };
}

/**
 * Calcula a variação percentual (`(aegis - baseline) / baseline * 100`).
 * @param {number} baselineValue
 * @param {number} aegisValue
 * @returns {string}
 */
function formatDeltaPercent(baselineValue, aegisValue) {
  if (baselineValue <= 0) return 'N/A';
  const delta = ((aegisValue - baselineValue) / baselineValue) * PERCENT_SCALE;
  const sign = delta > 0 ? '+' : '';
  return `${sign}${delta.toFixed(1)}%`;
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
    `| **Custo Real (com Cache)** | **\`US$ ${baseline.realUsd.toFixed(2)}\`** | **\`US$ ${aegis.realUsd.toFixed(2)}\`** | **\`${formatDeltaPercent(baseline.realUsd, aegis.realUsd)}\`** |`,
  ];
  if (aegis.perConversation.length > 1) {
    lines.push('', '### Curva por Issue (Com Aegis)', '| # | Conversa | Subagentes | Tempo (s) | Cache Hit % | Custo Real (US$) |', '| :---: | :--- | :---: | :---: | :---: | :---: |');
    aegis.perConversation.forEach((item, index) => {
      lines.push(`| ${index + 1} | \`${sanitizeMarkdownCell(item.conversationId.slice(0, 8))}\` | \`${item.subagents}\` | \`${item.wallClockSeconds}s\` | \`${item.cacheHitPct}%\` | \`US$ ${item.realUsd.toFixed(2)}\` |`);
    });
  }
  return lines.join('\n');
}

/**
 * Detecta a quantidade de colunas da tabela Markdown imediatamente acima do marcador (GF-03).
 * @param {string} content
 * @param {string} marker
 * @returns {number}
 */
function detectTableColumnsAboveMarker(content, marker) {
  const markerIndex = content.indexOf(marker);
  if (markerIndex < 0) return 0;
  const afterLines = content.slice(markerIndex + marker.length).replace(/^\r?\n/, '').split(/\r?\n/);
  const belowSep = afterLines[0]?.trim().startsWith('|') && afterLines[1]?.includes('---') ? afterLines[1] : '';
  const headerLines = content.slice(0, markerIndex).trimEnd().split(/\r?\n/);
  const separatorLine = belowSep || (headerLines[headerLines.length - 1] ?? '');
  return separatorLine.split('|').map((cell) => cell.trim()).filter(Boolean).length;
}

/**
 * Formata célula opcional (`-` quando `null`/`undefined`).
 * @param {number | null | undefined} numericValue
 * @param {string} [suffix]
 * @returns {string}
 */
function formatOptionalCell(numericValue, suffix = '') {
  if (numericValue === null || numericValue === undefined) return '-';
  return `\`${numericValue}${suffix}\``;
}

function formatUsdCell(metrics) {
  const warn = (metrics?.unmappedModels?.length ?? 0) > 0 ? ' ⚠️' : '';
  return `US$ ${Number(metrics?.realUsd ?? 0).toFixed(2)}${warn}`;
}

/**
 * Monta linha Markdown para a tabela A/B respeitando cabeçalho legado (7 cols) ou enriquecido (>=10 cols).
 * @param {{ dateStr: string; record: Record<string, any>; columnsCount: number }} options
 * @returns {string}
 */
function buildAbHistoryRow({ dateStr, record, columnsCount }) {
  const safeScenario = sanitizeMarkdownCell(record.scenario);
  const safeLabel = sanitizeMarkdownCell(record.label);
  const deltaUsd = formatDeltaPercent(record.baseline.realUsd, record.aegis.realUsd);
  const baseUsd = formatUsdCell(record.baseline);
  const aegisUsd = formatUsdCell(record.aegis);
  if (columnsCount < ENRICHED_AB_MIN_COLS) {
    return `| ${dateStr} | \`${safeScenario}\` | ${safeLabel} | \`${baseUsd}\` | \`${aegisUsd}\` | **\`${deltaUsd}\`** | \`${record.defects ?? 0}\` |`;
  }
  const deltaTime = formatDeltaPercent(record.baseline.wallClockSeconds, record.aegis.wallClockSeconds);
  return `| ${dateStr} | \`${safeScenario}\` | ${safeLabel} | \`${baseUsd}\` | \`${aegisUsd}\` | **\`${deltaUsd}\`** | \`${deltaTime}\` | ${formatOptionalCell(record.deviationsPct, '%')} | ${formatOptionalCell(record.testsCount)} | ${formatOptionalCell(record.specDriftPct, '%')} |`;
}

/**
 * Monta linha Markdown para a tabela passiva respeitando cabeçalho legado (10 cols) ou enriquecido (>=13 cols).
 * @param {{ dateStr: string; record: Record<string, any>; columnsCount: number }} options
 * @returns {string}
 */
function buildPassiveHistoryRow({ dateStr, record, columnsCount }) {
  const metrics = record.aegis;
  const safeScenario = sanitizeMarkdownCell(record.scenario);
  const safeLabel = sanitizeMarkdownCell(record.label);
  const base = `| ${dateStr} | \`${safeScenario}\` | ${safeLabel} | \`${metrics.calls}\` | \`${metrics.subagents}\` | \`${formatTokensCompact(metrics.inputTokens)}\` | \`${metrics.cacheHitPct}%\` | \`${formatTokensCompact(metrics.outputTokens)}\` | **\`${formatUsdCell(metrics)}\`** | \`${record.defects ?? 0}\``;
  if (columnsCount < ENRICHED_PASSIVE_MIN_COLS) return `${base} |`;
  return `${base} | \`${metrics.wallClockSeconds}s\` | ${formatOptionalCell(record.deviationsPct, '%')} | ${formatOptionalCell(record.testsCount)} |`;
}

/**
 * Insere uma linha Markdown logo abaixo do marcador alvo no documento de histórico.
 * @param {{ filePath: string; marker: string; row: string }} options
 */
function insertRowBelowMarker({ filePath, marker, row }) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : `${marker}\n`;
  if (!existing.includes(marker)) {
    fs.writeFileSync(filePath, `${existing.trimEnd()}\n${row}\n`, 'utf8');
    return;
  }
  const lines = existing.split(/\r?\n/);
  const markerIdx = lines.findIndex((line) => line.includes(marker));
  const insertIdx = lines[markerIdx + 1]?.trim().startsWith('|') && lines[markerIdx + 2]?.includes('---')
    ? markerIdx + 3
    : markerIdx + 1;
  lines.splice(insertIdx, 0, row);
  fs.writeFileSync(filePath, lines.join('\n'), 'utf8');
}

/**
 * Persiste o registro de telemetria em `scratch/finops_history.jsonl` e opcionalmente insere a linha em `docs/FINOPS_HISTORY.md`.
 * @param {{ historyDocPath?: string; jsonlPath?: string; record: Record<string, any>; writeDoc?: boolean }} options
 */
export function recordFinOpsHistory({ historyDocPath, jsonlPath, record, writeDoc = true }) {
  const targetDoc = historyDocPath ?? path.join(REPO_ROOT, 'docs', 'FINOPS_HISTORY.md');
  const targetJsonl = jsonlPath ?? path.join(REPO_ROOT, 'scratch', 'finops_history.jsonl');
  fs.mkdirSync(path.dirname(targetJsonl), { recursive: true });
  fs.appendFileSync(targetJsonl, `${JSON.stringify(record)}\n`, 'utf8');
  if (!writeDoc) return;

  const dateStr = String(record.date ?? new Date().toISOString().slice(0, 10));
  const existingDoc = fs.existsSync(targetDoc) ? fs.readFileSync(targetDoc, 'utf8') : '';
  const isAb = record.mode === 'ab' && Boolean(record.baseline && record.aegis);
  const marker = isAb ? AB_MARKER : HISTORY_MARKER;
  const columnsCount = detectTableColumnsAboveMarker(existingDoc, marker);
  const row = isAb
    ? buildAbHistoryRow({ dateStr, record, columnsCount })
    : buildPassiveHistoryRow({ dateStr, record, columnsCount });
  insertRowBelowMarker({ filePath: targetDoc, marker, row });
}

function deduplicatePassiveRows(records, columnsCount) {
  const seenKeys = new Set();
  const renderedRows = [];
  for (const record of [...records].reverse()) {
    if (record.mode === 'ab' || !record.aegis) continue;
    const dateStr = String(record.date ?? new Date().toISOString().slice(0, 10));
    const row = buildPassiveHistoryRow({ dateStr, record, columnsCount });
    const dedupKey = record.commitHash ? `sha:${record.commitHash}` : `row:${row}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);
    renderedRows.push(row);
  }
  return renderedRows;
}

/**
 * Re-renderiza a tabela `<!-- FINOPS-HISTORY:ROWS -->` em `docs/FINOPS_HISTORY.md` a partir de `scratch/finops_history.jsonl` de forma idempotente (GF-11).
 * @param {{ historyDocPath?: string; jsonlPath?: string }} [options]
 */
export function renderFinOpsReport({ historyDocPath, jsonlPath } = {}) {
  const targetDoc = historyDocPath ?? path.join(REPO_ROOT, 'docs', 'FINOPS_HISTORY.md');
  const targetJsonl = jsonlPath ?? path.join(REPO_ROOT, 'scratch', 'finops_history.jsonl');
  const records = parseTranscriptLines(targetJsonl);
  fs.mkdirSync(path.dirname(targetDoc), { recursive: true });
  const existing = fs.existsSync(targetDoc) ? fs.readFileSync(targetDoc, 'utf8') : `${DEFAULT_HISTORY_TABLE_HEADER}\n`;
  const docContent = existing.includes(HISTORY_MARKER) ? existing : `${existing.trimEnd()}\n\n${DEFAULT_HISTORY_TABLE_HEADER}\n`;
  const columnsCount = detectTableColumnsAboveMarker(docContent, HISTORY_MARKER) || ENRICHED_PASSIVE_MIN_COLS;
  const rows = deduplicatePassiveRows(records, columnsCount);
  const lines = docContent.split(/\r?\n/);
  const markerIdx = lines.findIndex((line) => line.includes(HISTORY_MARKER));
  const dataStart = lines[markerIdx + 1]?.trim().startsWith('|') && lines[markerIdx + 2]?.includes('---') ? markerIdx + 3 : markerIdx + 1;
  let dataEnd = dataStart;
  while (dataEnd < lines.length && lines[dataEnd].trim().startsWith('|')) dataEnd += 1;
  lines.splice(dataStart, dataEnd - dataStart, ...rows);
  fs.writeFileSync(targetDoc, `${lines.join('\n').replace(/\n*$/, '\n')}`, 'utf8');
  return { rendered: rows.length, historyDocPath: targetDoc, jsonlPath: targetJsonl };
}

/**
 * Valida e converte uma métrica numérica limitada de CLI (GF-05, GF-06, R10).
 * @param {{ flagName: string; rawValue: string | undefined; min: number; max: number; integer?: boolean }} options
 * @returns {number}
 */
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
  ['--amend', 'amend'],
  ['--post-commit', 'postCommit'],
  ['--render-report', 'renderReport'],
  ['--strict-pricing', 'strictPricing'],
  ['--no-auto-sync', 'noAutoSync'],
]);

/** Resolve o título do commit HEAD como rótulo padrão quando `--label` não é informado. */
export function resolveCommitLabel(repoRoot = REPO_ROOT) {
  try {
    return execFileSync('git', ['log', '-1', '--pretty=%s'], { cwd: repoRoot, shell: false, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || 'Entrega sem rótulo';
  } catch {
    return 'Entrega sem rótulo';
  }
}

/** Inclui `docs/FINOPS_HISTORY.md` no commit HEAD via `git commit --amend --no-edit --no-verify` com guarda anti-loop e rollback de index (GF-01). */
export function amendFinOpsHistoryDoc(docPath, repoRoot = REPO_ROOT) {
  const opts = { cwd: repoRoot, shell: false, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, AEGIS_POST_COMMIT_ACTIVE: '1' } };
  execFileSync('git', ['add', '--', docPath], opts);
  try {
    execFileSync('git', ['commit', '--amend', '--no-edit', '--no-verify'], opts);
  } catch (err) {
    try { execFileSync('git', ['reset', '-q', 'HEAD', '--', docPath], opts); } catch { /* best-effort index rollback */ }
    throw err;
  }
}

/**
 * Faz o parse validado de argumentos CLI (GF-05, GF-06).
 * @param {string[]} argv
 */
export function parseCliArguments(argv) {
  const args = { baseline: [], aegis: [], scenario: 'issue', label: null, host: null, stateFile: null, brainDir: null, historyDoc: null, jsonlPath: null, record: false, json: false, amend: false, postCommit: false, renderReport: false, strictPricing: false, noAutoSync: false, defects: 0, deviationsPct: null, specDriftPct: null, testsCount: null };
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
    const targetDoc = path.join(REPO_ROOT, 'docs', 'FINOPS_HISTORY.md');
    recordFinOpsHistory({
      historyDocPath: targetDoc,
      record: { date: new Date().toISOString().slice(0, 10), mode: baseline ? 'ab' : 'passive', scenario: args.scenario, label: resolvedLabel, defects: args.defects, deviationsPct: args.deviationsPct, testsCount: args.testsCount, specDriftPct: args.specDriftPct, baseline, aegis },
    });
    if (args.amend) amendFinOpsHistoryDoc(targetDoc);
  }
  if (args.json) {
    return JSON.stringify({ label: resolvedLabel, scenario: args.scenario, deviationsPct: args.deviationsPct, testsCount: args.testsCount, specDriftPct: args.specDriftPct, baseline, aegis }, null, 2);
  }
  const amendSuffix = args.record && args.amend ? ' [amended em HEAD]' : '';
  return baseline
    ? formatRoiComparisonMarkdown({ label: resolvedLabel, scenario: args.scenario, baseline, aegis })
    : `Registrado: ${resolvedLabel} (${args.scenario}) — US$ ${aegis.realUsd.toFixed(2)} | ${aegis.wallClockSeconds}s | Cache Hit: ${aegis.cacheHitPct}% | Subagentes: ${aegis.subagents}${amendSuffix}`;
}

async function handlePostCommitCli(args) {
  const outcome = await runPostCommitFinOpsRecorder({
    repoRoot: REPO_ROOT, host: args.host ?? undefined, brainDir: args.brainDir ?? undefined,
    statePath: args.stateFile ?? undefined, conversationIds: args.aegis, scenario: args.scenario,
    label: args.label, amend: args.amend, noAutoSync: args.noAutoSync, strictPricing: args.strictPricing,
    recordFn: recordFinOpsHistory, amendFn: amendFinOpsHistoryDoc,
  });
  if (args.json) { process.stdout.write(`${JSON.stringify(outcome, null, 2)}\n`); return; }
  if (outcome.skipped) return;
  const suffix = outcome.amended ? ' [amended em HEAD]' : '';
  process.stdout.write(`FinOps pós-commit: ${outcome.label} — US$ ${outcome.metrics.realUsd.toFixed(2)} | ${outcome.metrics.calls} calls | Cache Hit: ${outcome.metrics.cacheHitPct}%${suffix}\n`);
  if (outcome.amendError) process.stderr.write(`Aviso FinOps (--amend ignorado, watermark preservado): ${outcome.amendError}\n`);
}

async function runCli() {
  let args;
  try { args = parseCliArguments(process.argv.slice(2)); } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
    return;
  }
  if (args.renderReport) {
    const result = renderFinOpsReport({ historyDocPath: args.historyDoc ?? undefined, jsonlPath: args.jsonlPath ?? undefined });
    process.stdout.write(args.json ? `${JSON.stringify(result, null, 2)}\n` : `Relatório FinOps atualizado: ${result.rendered} entrega(s) -> ${result.historyDocPath}\n`);
    return;
  }
  if (args.postCommit) { await handlePostCommitCli(args); return; }
  if (args.aegis.length === 0) {
    process.stderr.write('Uso: node scripts/compare-roi.mjs --aegis <id1,id2> [--baseline <id3,id4>] [--scenario issue|epic] [--label "..."] [--post-commit] [--render-report] [--strict-pricing] [--no-auto-sync] [--record] [--amend] [--json]\n');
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
