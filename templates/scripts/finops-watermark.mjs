#!/usr/bin/env node
// @ts-check
/**
 * scripts/finops-watermark.mjs — Registro FinOps determinístico via Watermark Delta (GF-01..GF-13, BDD-04)
 *
 * Opera com zero `--amend`:
 * - Pré-commit (`aegis-commit.mjs`): grava JSONL + `docs/FINOPS_HISTORY.md` para 1 único commit imutável;
 * - Pós-commit (`post-commit`): grava exclusivamente em `scratch/finops_history.jsonl` sem reescrever `HEAD`.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aggregateStepsIntoBuckets, formatTokensCompact } from './aegis-finops-telemetry.mjs';
import {
  discoverIdeSessions,
  extractChildConversationIds,
  parseIdeSessionSteps,
  parseTranscriptLines,
  resolveAntigravityTranscriptPath,
} from './finops-ide-adapters.mjs';
import { ensurePricingSyncedAsync } from './sync-finops-pricing.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const NESTED_SCRIPT_PARENTS = new Set(['templates', '.agents', '.agent']);
const SCHEMA_VERSION = 1;
const DEFAULT_LOOKBACK_HOURS = 24;
const MS_PER_HOUR = 3600000;
const MS_PER_SECOND = 1000;
const PERCENT_SCALE = 100;
const MAX_RECORDED_COMMITS = 500;
const ENRICHED_AB_MIN_COLS = 10;
const ENRICHED_PASSIVE_MIN_COLS = 13;
const ISO_DATE_LENGTH = 10;
const HEADER_SEPARATOR_OFFSET = 3;
const COST_DECIMALS = 2;
const USD_PRECISION = 4;
const CACHE_HIT_DECIMALS = 1;
const HISTORY_MARKER = '<!-- FINOPS-HISTORY:ROWS -->';
const AB_MARKER = '<!-- FINOPS-AB:ROWS -->';
const DEFAULT_HISTORY_TABLE_HEADER = [
  '# 💰 Histórico FinOps (`docs/FINOPS_HISTORY.md`)',
  '',
  HISTORY_MARKER,
  '| Data | Cenário | Entrega / Issue / Épico | Chamadas | Subagentes | Input Novo | Cache Hit % | Output | Custo Real (US$) | Defeitos | Tempo (s) | Desvios (%) | Testes |',
  '| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |',
].join('\n');
const CONVERSATION_ID_REGEX = /^[0-9a-zA-Z_-]+$/;
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const DEFAULT_BRAIN_DIR = process.env.AEGIS_FINOPS_BRAIN_DIR
  ? path.resolve(process.env.AEGIS_FINOPS_BRAIN_DIR)
  : path.join(os.homedir(), '.gemini', 'antigravity', 'brain');

function resolveRepoRootInternal(scriptDir = __dirname) {
  const parentDir = path.resolve(scriptDir, '..');
  return NESTED_SCRIPT_PARENTS.has(path.basename(parentDir))
    ? path.resolve(parentDir, '..')
    : parentDir;
}

const REPO_ROOT = resolveRepoRootInternal(__dirname);

function createEmptyWatermarkState() {
  return { schemaVersion: SCHEMA_VERSION, lastCommitHash: '', lastCommitAt: '', watermarks: Object.create(null), recordedCommits: [] };
}

function sanitizeWatermarks(rawMap) {
  const safe = Object.create(null);
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return safe;
  for (const [convId, entry] of Object.entries(rawMap)) {
    if (RESERVED_KEYS.has(convId) || !CONVERSATION_ID_REGEX.test(convId)) continue;
    const lastStepIndex = Number(entry?.lastStepIndex);
    if (!Number.isInteger(lastStepIndex) || lastStepIndex < -1) continue;
    safe[convId] = { lastStepIndex, updatedAt: String(entry?.updatedAt ?? '') };
  }
  return safe;
}

/** Carrega o estado de watermark FinOps com proteção contra Prototype Pollution (GF-08). */
export function loadFinOpsWatermarkState(statePath) {
  if (!fs.existsSync(statePath)) return { exists: false, state: createEmptyWatermarkState() };
  try {
    const raw = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    const recordedCommits = Array.isArray(raw?.recordedCommits)
      ? raw.recordedCommits.map(String).filter(Boolean).slice(-MAX_RECORDED_COMMITS)
      : [];
    return {
      exists: true,
      state: {
        schemaVersion: SCHEMA_VERSION,
        lastCommitHash: String(raw?.lastCommitHash ?? ''),
        lastCommitAt: String(raw?.lastCommitAt ?? ''),
        watermarks: sanitizeWatermarks(raw?.watermarks),
        recordedCommits,
      },
    };
  } catch {
    return { exists: false, state: createEmptyWatermarkState() };
  }
}

/** Persiste o estado de watermark FinOps de forma atômica (write staging + rename, GF-08). */
export function saveFinOpsWatermarkState(statePath, state) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const payload = {
    schemaVersion: SCHEMA_VERSION,
    lastCommitHash: state.lastCommitHash,
    lastCommitAt: state.lastCommitAt,
    watermarks: { ...state.watermarks },
    recordedCommits: state.recordedCommits.slice(-MAX_RECORDED_COMMITS),
  };
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;
  const stagingPath = `${statePath}.${process.pid}.staging`;
  try {
    fs.writeFileSync(stagingPath, serialized, 'utf8');
    fs.renameSync(stagingPath, statePath);
  } catch {
    fs.rmSync(stagingPath, { force: true });
    fs.writeFileSync(statePath, serialized, 'utf8');
  }
}

function runGitQuiet(repoRoot, gitArgs) {
  try {
    const stdout = execFileSync('git', gitArgs, { cwd: repoRoot, shell: false, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return { ok: true, stdout: stdout.trim() };
  } catch {
    return { ok: false, stdout: '' };
  }
}

/** Resolve hash, shortHash e título do commit HEAD. */
export function resolveHeadCommitInfo(repoRoot) {
  const result = runGitQuiet(repoRoot, ['log', '-1', '--pretty=%H%n%h%n%s']);
  if (!result.ok || !result.stdout) return { hash: '', shortHash: '', subject: 'Entrega sem rótulo' };
  const [hash = '', shortHash = '', ...subjectParts] = result.stdout.split(/\r?\n/);
  const subject = subjectParts.join(' ').trim();
  return { hash: hash.trim(), shortHash: shortHash.trim(), subject: subject ? subject : 'Entrega sem rótulo' };
}

function resolvePreviousCommitMs(repoRoot) {
  const result = runGitQuiet(repoRoot, ['log', '-1', '--format=%cI', 'HEAD~1']);
  const parsed = result.ok && result.stdout ? Date.parse(result.stdout) : NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Verifica via `git check-ignore -q` se um caminho está no `.gitignore` (CWE-78 safe). */
export function isPathGitIgnored(repoRoot, relPath) {
  return runGitQuiet(repoRoot, ['check-ignore', '-q', '--', relPath]).ok;
}

/** Descobre conversas do projeto atual no IDE ativo via `finops-ide-adapters.mjs` (GF-02, GF-03, GF-07b). */
export function discoverProjectConversations({ brainDir = DEFAULT_BRAIN_DIR, claudeDir, codexDir, opencodeDir, host, repoRoot, cutoffMs = 0, knownIds = [] }) {
  const effectiveBrainDir = host || claudeDir || codexDir || opencodeDir ? undefined : brainDir;
  const result = discoverIdeSessions({
    host, brainDir: effectiveBrainDir, claudeDir, codexDir, opencodeDir, repoRoot, cutoffMs, knownIds,
  });
  return result.supported ? result.conversations.map((item) => item.id) : [];
}

function serializeModelBuckets(modelMap) {
  return Array.from(modelMap.values()).filter((row) => row.calls > 0).map((row) => ({
    model: row.label, canonicalModel: row.canonicalModel, modality: row.modality, tierLabel: row.tierLabel,
    matched: row.matched, calls: row.calls, mediaUnits: row.mediaUnits, inputTokens: row.inputTokens,
    cacheReadTokens: row.cacheReadTokens, outputTokens: row.outputTokens,
    realUsd: Number(row.realUsd.toFixed(USD_PRECISION)), noCacheUsd: Number(row.noCacheUsd.toFixed(USD_PRECISION)),
  }));
}

/** Monta o objeto padronizado de métricas FinOps a partir do resultado de `aggregateStepsIntoBuckets`. */
export function buildFinOpsMetricsSummary({ totalBucket, modelMap, unmappedModels, subagentsCount, steps }) {
  const totalIn = totalBucket.inputTokens + totalBucket.cacheReadTokens;
  const timestamps = steps.map((s) => Date.parse(String(s?.timestamp ?? s?.created_at ?? ''))).filter(Number.isFinite);
  const wallClockSeconds = timestamps.length < 2 ? 0 : Math.max(0, Math.round((Math.max(...timestamps) - Math.min(...timestamps)) / MS_PER_SECOND));
  return {
    calls: totalBucket.calls, subagents: subagentsCount, inputTokens: totalBucket.inputTokens,
    cacheReadTokens: totalBucket.cacheReadTokens, outputTokens: totalBucket.outputTokens,
    cacheHitPct: totalIn > 0 ? Number(((totalBucket.cacheReadTokens / totalIn) * PERCENT_SCALE).toFixed(CACHE_HIT_DECIMALS)) : 0,
    realUsd: Number(totalBucket.realUsd.toFixed(USD_PRECISION)), noCacheUsd: Number(totalBucket.noCacheUsd.toFixed(USD_PRECISION)),
    wallClockSeconds, byModel: serializeModelBuckets(modelMap), unmappedModels,
  };
}

function filterDeltaSteps({ steps, prevWatermark, initialCutoffMs }) {
  if (steps.length === 0) return { deltaSteps: [], maxStepIndex: prevWatermark };
  const indexed = steps.map((step, idx) => ({ step, stepIndex: Number.isInteger(step?.step_index) ? step.step_index : idx }));
  const maxStepIndex = indexed.reduce((acc, item) => Math.max(acc, item.stepIndex), -1);
  const effectivePrev = maxStepIndex < prevWatermark ? -1 : prevWatermark;
  const applyCutoff = prevWatermark < 0 && initialCutoffMs > 0;
  const deltaSteps = indexed.filter((item) => {
    if (item.stepIndex <= effectivePrev) return false;
    if (!applyCutoff) return true;
    const stepMs = Date.parse(String(item.step?.timestamp ?? item.step?.created_at ?? ''));
    return !Number.isFinite(stepMs) || stepMs > initialCutoffMs;
  }).map((item) => item.step);
  return { deltaSteps, maxStepIndex };
}

function walkDeltaQueue({ conversationIds, brainDir, watermarks, initialCutoffMs }) {
  const visited = new Set();
  const conversationsWithDelta = new Set();
  const discoveredChildIds = new Set();
  const nextWatermarks = Object.assign(Object.create(null), watermarks);
  const allDeltaSteps = [];
  const queue = [...conversationIds];
  const nowIso = new Date().toISOString();
  while (queue.length > 0) {
    const currentId = queue.shift();
    if (!currentId || visited.has(currentId)) continue;
    visited.add(currentId);
    const fullSteps = parseTranscriptLines(resolveAntigravityTranscriptPath(brainDir, currentId));
    const prevIdx = Number.isInteger(watermarks[currentId]?.lastStepIndex) ? watermarks[currentId].lastStepIndex : -1;
    const { deltaSteps, maxStepIndex } = filterDeltaSteps({ steps: fullSteps, prevWatermark: prevIdx, initialCutoffMs });
    if (deltaSteps.length > 0) conversationsWithDelta.add(currentId);
    if (maxStepIndex >= 0) nextWatermarks[currentId] = { lastStepIndex: maxStepIndex, updatedAt: nowIso };
    allDeltaSteps.push(...deltaSteps);
    for (const childId of extractChildConversationIds(fullSteps)) {
      discoveredChildIds.add(childId);
      if (!visited.has(childId)) queue.push(childId);
    }
  }
  const trackedChildConversationIds = new Set(
    [...discoveredChildIds].filter((childId) => conversationsWithDelta.has(childId)),
  );
  return { allDeltaSteps, trackedChildConversationIds, nextWatermarks };
}

function walkAdapterSessions({ sessions, host, watermarks, initialCutoffMs }) {
  const nextWatermarks = Object.assign(Object.create(null), watermarks);
  const allDeltaSteps = [];
  const nowIso = new Date().toISOString();
  for (const session of sessions) {
    const fullSteps = parseIdeSessionSteps({ host, filePath: session.filePath });
    const prevIdx = Number.isInteger(watermarks[session.id]?.lastStepIndex) ? watermarks[session.id].lastStepIndex : -1;
    const { deltaSteps, maxStepIndex } = filterDeltaSteps({ steps: fullSteps, prevWatermark: prevIdx, initialCutoffMs });
    if (maxStepIndex >= 0) nextWatermarks[session.id] = { lastStepIndex: maxStepIndex, updatedAt: nowIso };
    allDeltaSteps.push(...deltaSteps);
  }
  return { allDeltaSteps, trackedChildConversationIds: new Set(), nextWatermarks };
}

function collectDeltaMetrics({ conversationIds = [], sessions = [], host = 'antigravity', brainDir = DEFAULT_BRAIN_DIR, watermarks, rootDir, strict = false, initialCutoffMs = 0 }) {
  const walkResult = host !== 'antigravity' && sessions.length > 0
    ? walkAdapterSessions({ sessions, host, watermarks, initialCutoffMs })
    : walkDeltaQueue({ conversationIds, brainDir, watermarks, initialCutoffMs });
  const { totalBucket, modelMap, unmappedModels } = aggregateStepsIntoBuckets(walkResult.allDeltaSteps, {
    rootDir, strict, trackedChildConversationIds: walkResult.trackedChildConversationIds,
  });
  const metrics = buildFinOpsMetricsSummary({
    totalBucket, modelMap, unmappedModels, subagentsCount: walkResult.trackedChildConversationIds.size, steps: walkResult.allDeltaSteps,
  });
  return { metrics, nextWatermarks: walkResult.nextWatermarks, deltaStepCount: walkResult.allDeltaSteps.length };
}

function computeDiscoveryCutoffs({ exists, state, repoRoot, preCommit = false, skipInitialCutoff = false }) {
  const defaultLookbackMs = Date.now() - DEFAULT_LOOKBACK_HOURS * MS_PER_HOUR;
  if (exists && state.lastCommitAt) {
    const lastMs = Date.parse(state.lastCommitAt);
    return { discoveryCutoffMs: Number.isFinite(lastMs) ? lastMs : defaultLookbackMs, initialStepCutoffMs: 0 };
  }
  if (preCommit || skipInitialCutoff) return { discoveryCutoffMs: defaultLookbackMs, initialStepCutoffMs: 0 };
  const prevCommitMs = resolvePreviousCommitMs(repoRoot);
  const cutoffMs = prevCommitMs > 0 ? Math.max(defaultLookbackMs, prevCommitMs) : defaultLookbackMs;
  return { discoveryCutoffMs: cutoffMs, initialStepCutoffMs: prevCommitMs > 0 ? cutoffMs : 0 };
}

function discoverActiveSessions({ options, repoRoot, cutoffMs, knownIds }) {
  if (options.conversationIds?.length > 0) {
    return { supported: true, host: options.host ?? 'antigravity', conversationIds: options.conversationIds, sessions: [] };
  }
  const discovered = discoverIdeSessions({
    host: options.host, brainDir: options.brainDir, claudeDir: options.claudeDir,
    codexDir: options.codexDir, opencodeDir: options.opencodeDir, repoRoot, cutoffMs, knownIds,
  });
  return {
    supported: discovered.supported,
    reason: discovered.reason,
    host: discovered.host,
    conversationIds: discovered.conversations.map((item) => item.id),
    sessions: discovered.conversations,
  };
}

/** Sanitiza texto para célula de tabela Markdown (evita injeção de `|`, quebras de linha e HTML). */
export function sanitizeMarkdownCell(rawValue) {
  return String(rawValue ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\|/g, '\\|')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .trim();
}

function formatDeltaRatio(baselineValue, aegisValue) {
  if (baselineValue <= 0) return 'N/A';
  const delta = ((aegisValue - baselineValue) / baselineValue) * PERCENT_SCALE;
  const sign = delta > 0 ? '+' : '';
  return `${sign}${delta.toFixed(CACHE_HIT_DECIMALS)}%`;
}

function detectTableColumnsForMarker(content, marker) {
  const markerIndex = content.indexOf(marker);
  if (markerIndex < 0) return 0;
  const afterLines = content.slice(markerIndex + marker.length).replace(/^\r?\n/, '').split(/\r?\n/);
  const belowSep = afterLines[0]?.trim().startsWith('|') && afterLines[1]?.includes('---') ? afterLines[1] : '';
  const headerLines = content.slice(0, markerIndex).trimEnd().split(/\r?\n/);
  const separatorLine = belowSep ? belowSep : (headerLines[headerLines.length - 1] ?? '');
  return separatorLine.split('|').map((cell) => cell.trim()).filter(Boolean).length;
}

function formatOptionalCell(numericValue, suffix = '') {
  if (numericValue === null || numericValue === undefined) return '-';
  return `\`${numericValue}${suffix}\``;
}

function formatUsdCell(metrics) {
  const warn = (metrics?.unmappedModels?.length ?? 0) > 0 ? ' ⚠️' : '';
  return `US$ ${Number(metrics?.realUsd ?? 0).toFixed(COST_DECIMALS)}${warn}`;
}

function buildAbHistoryRow({ dateStr, record, columnsCount }) {
  const safeScenario = sanitizeMarkdownCell(record.scenario);
  const safeLabel = sanitizeMarkdownCell(record.label);
  const deltaUsd = formatDeltaRatio(record.baseline.realUsd, record.aegis.realUsd);
  const baseUsd = formatUsdCell(record.baseline);
  const aegisUsd = formatUsdCell(record.aegis);
  if (columnsCount < ENRICHED_AB_MIN_COLS) {
    return `| ${dateStr} | \`${safeScenario}\` | ${safeLabel} | \`${baseUsd}\` | \`${aegisUsd}\` | **\`${deltaUsd}\`** | \`${record.defects ?? 0}\` |`;
  }
  const deltaTime = formatDeltaRatio(record.baseline.wallClockSeconds, record.aegis.wallClockSeconds);
  return `| ${dateStr} | \`${safeScenario}\` | ${safeLabel} | \`${baseUsd}\` | \`${aegisUsd}\` | **\`${deltaUsd}\`** | \`${deltaTime}\` | ${formatOptionalCell(record.deviationsPct, '%')} | ${formatOptionalCell(record.testsCount)} | ${formatOptionalCell(record.specDriftPct, '%')} |`;
}

function buildPassiveHistoryRow({ dateStr, record, columnsCount }) {
  const metrics = record.aegis;
  const safeScenario = sanitizeMarkdownCell(record.scenario);
  const safeLabel = sanitizeMarkdownCell(record.label);
  const base = `| ${dateStr} | \`${safeScenario}\` | ${safeLabel} | \`${metrics.calls}\` | \`${metrics.subagents}\` | \`${formatTokensCompact(metrics.inputTokens)}\` | \`${metrics.cacheHitPct}%\` | \`${formatTokensCompact(metrics.outputTokens)}\` | **\`${formatUsdCell(metrics)}\`** | \`${record.defects ?? 0}\``;
  if (columnsCount > 0 && columnsCount < ENRICHED_PASSIVE_MIN_COLS) return `${base} |`;
  return `${base} | \`${metrics.wallClockSeconds}s\` | ${formatOptionalCell(record.deviationsPct, '%')} | ${formatOptionalCell(record.testsCount)} |`;
}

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
    ? markerIdx + HEADER_SEPARATOR_OFFSET
    : markerIdx + 1;
  lines.splice(insertIdx, 0, row);
  fs.writeFileSync(filePath, lines.join('\n'), 'utf8');
}

function normalizeHistoryArgs(firstArg, options = {}) {
  const isLegacyBag = Boolean(firstArg && typeof firstArg === 'object' && 'record' in firstArg && firstArg.record);
  if (isLegacyBag) {
    return {
      record: firstArg.record,
      historyDocPath: firstArg.historyDocPath,
      jsonlPath: firstArg.jsonlPath,
      writeDoc: firstArg.writeDoc ?? true,
    };
  }
  return {
    record: firstArg,
    historyDocPath: options.historyDocPath,
    jsonlPath: options.jsonlPath,
    writeDoc: options.writeDoc ?? true,
  };
}

/**
 * Persiste o registro de telemetria em `scratch/finops_history.jsonl` e opcionalmente em `docs/FINOPS_HISTORY.md` (BDD-03, GF-04).
 * Suporta `(record, options)` e `{ record, historyDocPath, jsonlPath, writeDoc }`.
 */
export function recordFinOpsHistory(recordOrOptions, options = {}) {
  const { record, historyDocPath, jsonlPath, writeDoc } = normalizeHistoryArgs(recordOrOptions, options);
  const targetDoc = historyDocPath ?? path.join(REPO_ROOT, 'docs', 'FINOPS_HISTORY.md');
  const targetJsonl = jsonlPath ?? path.join(REPO_ROOT, 'scratch', 'finops_history.jsonl');
  fs.mkdirSync(path.dirname(targetJsonl), { recursive: true });
  fs.appendFileSync(targetJsonl, `${JSON.stringify(record)}\n`, 'utf8');
  if (!writeDoc) return;

  const dateStr = String(record.date ?? new Date().toISOString().slice(0, ISO_DATE_LENGTH));
  const existingDoc = fs.existsSync(targetDoc) ? fs.readFileSync(targetDoc, 'utf8') : '';
  const isAb = record.mode === 'ab' && Boolean(record.baseline && record.aegis);
  const marker = isAb ? AB_MARKER : HISTORY_MARKER;
  const detectedCols = detectTableColumnsForMarker(existingDoc, marker);
  const fallbackCols = isAb ? 0 : ENRICHED_PASSIVE_MIN_COLS;
  const columnsCount = detectedCols > 0 ? detectedCols : fallbackCols;
  const row = isAb
    ? buildAbHistoryRow({ dateStr, record, columnsCount })
    : buildPassiveHistoryRow({ dateStr, record, columnsCount });
  insertRowBelowMarker({ filePath: targetDoc, marker, row });
}

function normalizePassiveTupleKey(record) {
  const dateStr = String(record.date ?? '').slice(0, ISO_DATE_LENGTH).trim();
  const scenario = String(record.scenario ?? 'issue').trim().toLowerCase();
  const label = String(record.label ?? '').replace(/\s+/g, ' ').trim();
  return `${dateStr}|${scenario}|${label}`;
}

function mergePassiveRecord(group, incoming, idx) {
  const dst = group.record.aegis;
  const src = incoming.aegis;
  const inputTokens = dst.inputTokens + Number(src.inputTokens ?? 0);
  const cacheReadTokens = dst.cacheReadTokens + Number(src.cacheReadTokens ?? 0);
  const totalIn = inputTokens + cacheReadTokens;
  const cacheHitPct = totalIn > 0 ? Number(((cacheReadTokens / totalIn) * PERCENT_SCALE).toFixed(CACHE_HIT_DECIMALS)) : 0;
  const mergedAegis = {
    ...dst, calls: dst.calls + Number(src.calls ?? 0), subagents: dst.subagents + Number(src.subagents ?? 0),
    inputTokens, cacheReadTokens, outputTokens: dst.outputTokens + Number(src.outputTokens ?? 0), cacheHitPct,
    realUsd: Number((dst.realUsd + Number(src.realUsd ?? 0)).toFixed(USD_PRECISION)),
    noCacheUsd: Number((dst.noCacheUsd + Number(src.noCacheUsd ?? 0)).toFixed(USD_PRECISION)),
    wallClockSeconds: dst.wallClockSeconds + Number(src.wallClockSeconds ?? 0),
    unmappedModels: Array.from(new Set([...(dst.unmappedModels ?? []), ...(src.unmappedModels ?? [])])),
  };
  return {
    lastSeenIndex: idx,
    record: {
      ...group.record, defects: Number(group.record.defects ?? 0) + Number(incoming.defects ?? 0),
      deviationsPct: incoming.deviationsPct ?? group.record.deviationsPct,
      testsCount: incoming.testsCount ?? group.record.testsCount,
      specDriftPct: incoming.specDriftPct ?? group.record.specDriftPct, aegis: mergedAegis,
    },
  };
}

function findConsolidationIndex({ bySha, byTuple, sha, tupleKey, groups }) {
  if (sha && bySha.has(sha)) return bySha.get(sha);
  if (!byTuple.has(tupleKey)) return -1;
  const tupleIdx = byTuple.get(tupleKey);
  if (!sha || !groups[tupleIdx].record.commitHash) return tupleIdx;
  return -1;
}

function consolidatePassiveRows(records, columnsCount) {
  const groups = [];
  const bySha = new Map();
  const byTuple = new Map();
  records.forEach((record, idx) => {
    if (record.mode === 'ab' || !record.aegis) return;
    const sha = String(record.commitHash ?? '').trim();
    const tupleKey = normalizePassiveTupleKey(record);
    const matchIdx = findConsolidationIndex({ bySha, byTuple, sha, tupleKey, groups });
    if (matchIdx >= 0) {
      const merged = mergePassiveRecord(groups[matchIdx], record, idx);
      if (sha && !merged.record.commitHash) {
        groups[matchIdx] = { ...merged, record: { ...merged.record, commitHash: sha } };
        bySha.set(sha, matchIdx);
        byTuple.delete(tupleKey);
      } else {
        groups[matchIdx] = merged;
      }
      return;
    }
    const newIdx = groups.push({ record: { ...record, commitHash: sha, defects: Number(record.defects ?? 0), aegis: { ...record.aegis, calls: Number(record.aegis.calls ?? 0), subagents: Number(record.aegis.subagents ?? 0), inputTokens: Number(record.aegis.inputTokens ?? 0), cacheReadTokens: Number(record.aegis.cacheReadTokens ?? 0), outputTokens: Number(record.aegis.outputTokens ?? 0), realUsd: Number(Number(record.aegis.realUsd ?? 0).toFixed(USD_PRECISION)), noCacheUsd: Number(Number(record.aegis.noCacheUsd ?? 0).toFixed(USD_PRECISION)), wallClockSeconds: Number(record.aegis.wallClockSeconds ?? 0), unmappedModels: [...(record.aegis.unmappedModels ?? [])] } }, lastSeenIndex: idx }) - 1;
    if (sha) bySha.set(sha, newIdx);
    else byTuple.set(tupleKey, newIdx);
  });
  return groups.sort((a, b) => b.lastSeenIndex - a.lastSeenIndex).map(({ record }) => buildPassiveHistoryRow({ dateStr: String(record.date ?? new Date().toISOString().slice(0, ISO_DATE_LENGTH)), record, columnsCount }));
}

/** Re-renderiza a tabela `<!-- FINOPS-HISTORY:ROWS -->` em `docs/FINOPS_HISTORY.md` a partir de `scratch/finops_history.jsonl` (GF-11). */
export function renderFinOpsReport({ historyDocPath, jsonlPath } = {}) {
  const targetDoc = historyDocPath ?? path.join(REPO_ROOT, 'docs', 'FINOPS_HISTORY.md');
  const targetJsonl = jsonlPath ?? path.join(REPO_ROOT, 'scratch', 'finops_history.jsonl');
  const records = parseTranscriptLines(targetJsonl);
  fs.mkdirSync(path.dirname(targetDoc), { recursive: true });
  const existing = fs.existsSync(targetDoc) ? fs.readFileSync(targetDoc, 'utf8') : `${DEFAULT_HISTORY_TABLE_HEADER}\n`;
  const docContent = existing.includes(HISTORY_MARKER) ? existing : `${existing.trimEnd()}\n\n${DEFAULT_HISTORY_TABLE_HEADER}\n`;
  const detectedCols = detectTableColumnsForMarker(docContent, HISTORY_MARKER);
  const columnsCount = detectedCols > 0 ? detectedCols : ENRICHED_PASSIVE_MIN_COLS;
  const rows = consolidatePassiveRows(records, columnsCount);
  const lines = docContent.split(/\r?\n/);
  const markerIdx = lines.findIndex((line) => line.includes(HISTORY_MARKER));
  const dataStart = lines[markerIdx + 1]?.trim().startsWith('|') && lines[markerIdx + 2]?.includes('---') ? markerIdx + HEADER_SEPARATOR_OFFSET : markerIdx + 1;
  let dataEnd = dataStart;
  while (dataEnd < lines.length && lines[dataEnd].trim().startsWith('|')) dataEnd += 1;
  lines.splice(dataStart, dataEnd - dataStart, ...rows);
  fs.writeFileSync(targetDoc, `${lines.join('\n').replace(/\n*$/, '\n')}`, 'utf8');
  return { rendered: rows.length, historyDocPath: targetDoc, jsonlPath: targetJsonl };
}

function buildPassiveRecord({ dateIso, scenario, label, commitHash, options, metrics }) {
  return {
    date: dateIso.slice(0, ISO_DATE_LENGTH),
    mode: 'passive',
    scenario,
    label,
    commitHash,
    defects: options.defects ?? 0,
    deviationsPct: options.deviationsPct ?? null,
    testsCount: options.testsCount ?? null,
    specDriftPct: options.specDriftPct ?? null,
    baseline: null,
    aegis: metrics,
  };
}

function persistDeltaOutcome({ options, statePath, targetDoc, targetJsonl, head, state, nextWatermarks, metrics }) {
  const nowIso = new Date().toISOString();
  const recordedCommits = head.hash && !state.recordedCommits.includes(head.hash)
    ? [...state.recordedCommits, head.hash]
    : [...state.recordedCommits];
  const label = options.label ?? head.subject;
  const scenario = options.scenario ?? 'issue';
  const recordWriter = options.recordFn ?? recordFinOpsHistory;
  const record = buildPassiveRecord({ dateIso: nowIso, scenario, label, commitHash: head.hash, options, metrics });
  const writeDoc = options.writeDoc === true;
  recordWriter({ historyDocPath: targetDoc, jsonlPath: targetJsonl, writeDoc, record });
  saveFinOpsWatermarkState(statePath, {
    schemaVersion: SCHEMA_VERSION,
    lastCommitHash: head.hash ? head.hash : state.lastCommitHash,
    lastCommitAt: nowIso,
    watermarks: nextWatermarks,
    recordedCommits,
  });
  return { skipped: false, amended: false, docUpdated: false, shouldStageDoc: false, docWritten: writeDoc && fs.existsSync(targetDoc), commitHash: head.hash, label, scenario, metrics };
}

/** Resolve o caminho padrão do watermark dentro do `.git` (nunca suja `git status`, mesmo sem `.gitignore`). */
export function resolveDefaultWatermarkPath(repoRoot) {
  const commonRes = runGitQuiet(repoRoot, ['rev-parse', '--git-common-dir']);
  if (commonRes.ok && commonRes.stdout) {
    return path.resolve(repoRoot, commonRes.stdout, 'aegis-finops-pending.json');
  }
  return path.join(path.resolve(repoRoot), 'scratch', 'finops_pending.json');
}

/** Carimba o hash de commit HEAD no arquivo de watermark sem tocar no histórico Git (GF-10). */
export function stampCommitHashInWatermark({ repoRoot, statePath, commitHash }) {
  const resolvedRoot = path.resolve(repoRoot ?? process.cwd());
  const resolvedStatePath = path.resolve(statePath ?? resolveDefaultWatermarkPath(resolvedRoot));
  const { state } = loadFinOpsWatermarkState(resolvedStatePath);
  const recordedCommits = commitHash && !state.recordedCommits.includes(commitHash)
    ? [...state.recordedCommits, commitHash]
    : [...state.recordedCommits];
  saveFinOpsWatermarkState(resolvedStatePath, {
    ...state,
    lastCommitHash: commitHash ? commitHash : state.lastCommitHash,
    lastCommitAt: new Date().toISOString(),
    recordedCommits,
  });
}

function writePreCommitOutcome({ options, repoRoot, statePath, targetDoc, targetJsonl, state, nextWatermarks, metrics, host }) {
  const nowIso = new Date().toISOString();
  const label = options.label ?? 'Entrega sem rótulo';
  const scenario = options.scenario ?? 'issue';
  const relDoc = path.relative(repoRoot, targetDoc).replace(/\\/g, '/');
  const docExists = fs.existsSync(targetDoc);
  const shouldStageDoc = docExists && !isPathGitIgnored(repoRoot, relDoc);
  const recordWriter = options.recordFn ?? recordFinOpsHistory;
  const record = buildPassiveRecord({ dateIso: nowIso, scenario, label, commitHash: '', options, metrics });
  recordWriter({ historyDocPath: targetDoc, jsonlPath: targetJsonl, writeDoc: docExists, record });
  saveFinOpsWatermarkState(statePath, { ...state, lastCommitAt: nowIso, watermarks: nextWatermarks });
  return { skipped: false, amended: false, docUpdated: shouldStageDoc, shouldStageDoc, docWritten: docExists, host, label, scenario, metrics, jsonlPath: targetJsonl, historyDocPath: targetDoc };
}

/**
 * Calcula delta FinOps pré-commit usando o adaptador de IDE ativo, grava em `scratch/finops_history.jsonl`,
 * atualiza `docs/FINOPS_HISTORY.md` (se existir e não estiver no `.gitignore`), avança o watermark e NUNCA faz `--amend` (BDD-04).
 */
export async function recordPreCommitFinOpsDelta(options = {}) {
  const repoRoot = path.resolve(options.repoRoot ?? process.cwd());
  const statePath = path.resolve(options.statePath ?? resolveDefaultWatermarkPath(repoRoot));
  const targetDoc = path.resolve(options.historyDocPath ?? path.join(repoRoot, 'docs', 'FINOPS_HISTORY.md'));
  const targetJsonl = path.resolve(options.jsonlPath ?? path.join(repoRoot, 'scratch', 'finops_history.jsonl'));
  const { exists, state } = loadFinOpsWatermarkState(statePath);
  const { discoveryCutoffMs, initialStepCutoffMs } = computeDiscoveryCutoffs({ exists, state, repoRoot, preCommit: true });
  const discovered = discoverActiveSessions({ options, repoRoot, cutoffMs: discoveryCutoffMs, knownIds: Object.keys(state.watermarks) });
  if (!discovered.supported) return { skipped: true, reason: discovered.reason ?? 'host-unsupported', host: discovered.host, docUpdated: false };
  await ensurePricingSyncedAsync({ rootDir: repoRoot, noAutoSync: Boolean(options.noAutoSync) });
  const { metrics, nextWatermarks, deltaStepCount } = collectDeltaMetrics({
    conversationIds: discovered.conversationIds, sessions: discovered.sessions, host: discovered.host,
    brainDir: options.brainDir, watermarks: state.watermarks, rootDir: repoRoot, strict: Boolean(options.strictPricing), initialCutoffMs: initialStepCutoffMs,
  });
  if (deltaStepCount === 0 || metrics.calls === 0) {
    saveFinOpsWatermarkState(statePath, { ...state, watermarks: nextWatermarks });
    return { skipped: true, reason: 'no-delta-steps', host: discovered.host, docUpdated: false };
  }
  return writePreCommitOutcome({ options, repoRoot, statePath, targetDoc, targetJsonl, state, nextWatermarks, metrics, host: discovered.host });
}

function recordEmptyPostCommit({ statePath, state, head, nextWatermarks }) {
  const recordedCommits = head.hash && !state.recordedCommits.includes(head.hash)
    ? [...state.recordedCommits, head.hash]
    : [...state.recordedCommits];
  saveFinOpsWatermarkState(statePath, {
    ...state,
    lastCommitHash: head.hash ? head.hash : state.lastCommitHash,
    lastCommitAt: new Date().toISOString(),
    watermarks: nextWatermarks,
    recordedCommits,
  });
  return { skipped: true, reason: 'no-delta-steps', commitHash: head.hash };
}

/** Orquestra o registro FinOps determinístico pós-commit JSONL-only (watermark delta + anti-loop, zero `--amend`, BDD-04). */
export async function runPostCommitFinOpsRecorder(options) {
  if (process.env.AEGIS_POST_COMMIT_ACTIVE === '1' && options?.bypassReentrantGuard !== true) return { skipped: true, reason: 'reentrant-guard' };
  const repoRoot = path.resolve(options.repoRoot);
  const statePath = path.resolve(options.statePath ?? resolveDefaultWatermarkPath(repoRoot));
  const head = resolveHeadCommitInfo(repoRoot);
  const { exists, state } = loadFinOpsWatermarkState(statePath);
  if (head.hash && state.recordedCommits.includes(head.hash)) return { skipped: true, reason: 'already-recorded' };
  const { discoveryCutoffMs, initialStepCutoffMs } = computeDiscoveryCutoffs({ exists, state, repoRoot, skipInitialCutoff: options?.skipInitialCutoff === true });
  const discovered = discoverActiveSessions({ options, repoRoot, cutoffMs: discoveryCutoffMs, knownIds: Object.keys(state.watermarks) });
  if (!discovered.supported) return { skipped: true, reason: discovered.reason ?? 'host-unsupported', host: discovered.host, commitHash: head.hash };
  await ensurePricingSyncedAsync({ rootDir: repoRoot, noAutoSync: Boolean(options.noAutoSync) });
  const { metrics, nextWatermarks, deltaStepCount } = collectDeltaMetrics({
    conversationIds: discovered.conversationIds, sessions: discovered.sessions, host: discovered.host,
    brainDir: options.brainDir, watermarks: state.watermarks, rootDir: repoRoot, strict: Boolean(options.strictPricing), initialCutoffMs: initialStepCutoffMs,
  });
  if (deltaStepCount === 0 || metrics.calls === 0) return recordEmptyPostCommit({ statePath, state, head, nextWatermarks });
  return persistDeltaOutcome({
    options, statePath, head, state, nextWatermarks, metrics,
    targetDoc: path.resolve(options.historyDocPath ?? path.join(repoRoot, 'docs', 'FINOPS_HISTORY.md')),
    targetJsonl: path.resolve(options.jsonlPath ?? path.join(repoRoot, 'scratch', 'finops_history.jsonl')),
  });
}
