#!/usr/bin/env node
// @ts-check
/**
 * scripts/finops-watermark.mjs — Registro FinOps determinístico pós-commit via Watermark Delta (GF-01..GF-09)
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aggregateStepsIntoBuckets } from './aegis-finops-telemetry.mjs';
import { ensurePricingSyncedAsync } from './sync-finops-pricing.mjs';

const SCHEMA_VERSION = 1;
const DEFAULT_LOOKBACK_HOURS = 24;
const MS_PER_HOUR = 3600000;
const CLOCK_SKEW_MS = 2000;
const MS_PER_SECOND = 1000;
const PERCENT_SCALE = 100;
const MAX_RECORDED_COMMITS = 500;
const CONVERSATION_ID_REGEX = /^[0-9a-zA-Z_-]+$/;
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const UUID_SUBAGENT_REGEX = /\\*"conversationId\\*"\s*:\s*\\*"([0-9a-f-]{8,64})\\*"/gi;
const GIT_ACTIVE_OP_MARKERS = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'BISECT_LOG'];
const DEFAULT_BRAIN_DIR = process.env.AEGIS_FINOPS_BRAIN_DIR
  ? path.resolve(process.env.AEGIS_FINOPS_BRAIN_DIR)
  : path.join(os.homedir(), '.gemini', 'antigravity', 'brain');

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

/** Carrega `scratch/finops_pending.json` com proteção contra Prototype Pollution (GF-08). */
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

/** Persiste `scratch/finops_pending.json` de forma atômica (write tmp + rename, GF-08). */
export function saveFinOpsWatermarkState(statePath, state) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const payload = {
    schemaVersion: SCHEMA_VERSION,
    lastCommitHash: state.lastCommitHash,
    lastCommitAt: state.lastCommitAt,
    watermarks: { ...state.watermarks },
    recordedCommits: state.recordedCommits.slice(-MAX_RECORDED_COMMITS),
  };
  const tmpPath = `${statePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, statePath);
}

function runGitQuiet(repoRoot, gitArgs) {
  try {
    const stdout = execFileSync('git', gitArgs, { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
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
  return { hash: hash.trim(), shortHash: shortHash.trim(), subject: subjectParts.join(' ').trim() || 'Entrega sem rótulo' };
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

/** Verifica se o repositório está seguro para `git commit --amend` (GF-01). */
export function isSafeToAmend(repoRoot) {
  const gitDirRes = runGitQuiet(repoRoot, ['rev-parse', '--git-dir']);
  if (!gitDirRes.ok || !gitDirRes.stdout) return false;
  const resolvedGitDir = path.resolve(repoRoot, gitDirRes.stdout);
  if (GIT_ACTIVE_OP_MARKERS.some((marker) => fs.existsSync(path.join(resolvedGitDir, marker)))) return false;
  const stagedRes = runGitQuiet(repoRoot, ['diff', '--cached', '--name-only']);
  return stagedRes.ok && stagedRes.stdout.length === 0;
}

function normalizePathForMatch(rawPath) {
  const unified = rawPath.replace(/\\+/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? unified.toLowerCase() : unified;
}

function buildRepoPathPatterns(repoRoot) {
  const candidates = new Set([normalizePathForMatch(path.resolve(repoRoot))]);
  try { candidates.add(normalizePathForMatch(fs.realpathSync(repoRoot))); } catch { /* fallback */ }
  try { candidates.add(normalizePathForMatch(fs.realpathSync.native(repoRoot))); } catch { /* fallback */ }
  const flags = process.platform === 'win32' ? 'i' : '';
  return Array.from(candidates)
    .filter(Boolean)
    .map((candidate) => new RegExp(`${candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[/\\\\"'\\s,)\\]};])`, flags));
}

function transcriptMatchesRepo(transcriptFile, patterns) {
  try {
    const normalized = fs.readFileSync(transcriptFile, 'utf8').replace(/\\+/g, '/');
    return patterns.some((pattern) => pattern.test(normalized));
  } catch {
    return false;
  }
}

function resolveTranscriptFile(brainDir, convId) {
  return path.join(brainDir, path.basename(convId), '.system_generated', 'logs', 'transcript.jsonl');
}

/** Descobre conversas do projeto atual em `brainDir` em 2 estágios (mtime -> conteúdo, GF-03/GF-04/GF-06). */
export function discoverProjectConversations({ brainDir = DEFAULT_BRAIN_DIR, repoRoot, cutoffMs, knownIds = [] }) {
  if (!fs.existsSync(brainDir)) return [];
  const patterns = buildRepoPathPatterns(repoRoot);
  const knownSet = new Set(knownIds);
  const effectiveCutoff = Math.max(0, cutoffMs - CLOCK_SKEW_MS);
  const discovered = [];
  for (const entry of fs.readdirSync(brainDir)) {
    if (!CONVERSATION_ID_REGEX.test(entry)) continue;
    const transcriptFile = resolveTranscriptFile(brainDir, entry);
    try {
      if (fs.statSync(transcriptFile).mtimeMs < effectiveCutoff) continue;
    } catch { continue; }
    if (knownSet.has(entry) || transcriptMatchesRepo(transcriptFile, patterns)) discovered.push(entry);
  }
  return discovered;
}

function parseTranscriptSafe(transcriptFile) {
  if (!fs.existsSync(transcriptFile)) return [];
  try {
    return fs.readFileSync(transcriptFile, 'utf8').split(/\r?\n/).filter(Boolean)
      .map((line) => { try { return JSON.parse(line); } catch { return null; } })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function extractChildrenFromSteps(steps) {
  const discovered = new Set();
  for (const step of steps) {
    for (const match of JSON.stringify(step ?? '').matchAll(UUID_SUBAGENT_REGEX)) {
      if (match[1] && CONVERSATION_ID_REGEX.test(match[1])) discovered.add(match[1]);
    }
  }
  return Array.from(discovered);
}

/** Serializa o mapa de modelos de `aggregateStepsIntoBuckets` em array enxuto (DRY compartilhado com `compare-roi.mjs`). */
export function serializeModelBuckets(modelMap) {
  return Array.from(modelMap.values()).filter((row) => row.calls > 0).map((row) => ({
    model: row.label, canonicalModel: row.canonicalModel, modality: row.modality, tierLabel: row.tierLabel,
    matched: row.matched, calls: row.calls, mediaUnits: row.mediaUnits, inputTokens: row.inputTokens,
    cacheReadTokens: row.cacheReadTokens, outputTokens: row.outputTokens,
    realUsd: Number(row.realUsd.toFixed(4)), noCacheUsd: Number(row.noCacheUsd.toFixed(4)),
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
    cacheHitPct: totalIn > 0 ? Number(((totalBucket.cacheReadTokens / totalIn) * PERCENT_SCALE).toFixed(1)) : 0,
    realUsd: Number(totalBucket.realUsd.toFixed(4)), noCacheUsd: Number(totalBucket.noCacheUsd.toFixed(4)),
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
  const trackedChildConversationIds = new Set();
  const nextWatermarks = Object.assign(Object.create(null), watermarks);
  const allDeltaSteps = [];
  const queue = conversationIds.map((id) => ({ id, depth: 0 }));
  const nowIso = new Date().toISOString();
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || visited.has(current.id)) continue;
    visited.add(current.id);
    const fullSteps = parseTranscriptSafe(resolveTranscriptFile(brainDir, current.id));
    const prevIdx = Number.isInteger(watermarks[current.id]?.lastStepIndex) ? watermarks[current.id].lastStepIndex : -1;
    const { deltaSteps, maxStepIndex } = filterDeltaSteps({ steps: fullSteps, prevWatermark: prevIdx, initialCutoffMs });
    if (current.depth > 0 && deltaSteps.length > 0) trackedChildConversationIds.add(current.id);
    if (maxStepIndex >= 0) nextWatermarks[current.id] = { lastStepIndex: maxStepIndex, updatedAt: nowIso };
    allDeltaSteps.push(...deltaSteps);
    for (const childId of extractChildrenFromSteps(fullSteps)) {
      if (!visited.has(childId)) queue.push({ id: childId, depth: current.depth + 1 });
    }
  }
  return { allDeltaSteps, trackedChildConversationIds, nextWatermarks };
}

/** Coleta exclusivamente os passos delta (pai + subagentes) com `visited` compartilhado (GF-03/GF-05). */
export function collectDeltaMetrics({ conversationIds, brainDir = DEFAULT_BRAIN_DIR, watermarks, rootDir, strict = false, initialCutoffMs = 0 }) {
  const { allDeltaSteps, trackedChildConversationIds, nextWatermarks } = walkDeltaQueue({ conversationIds, brainDir, watermarks, initialCutoffMs });
  const { totalBucket, modelMap, unmappedModels } = aggregateStepsIntoBuckets(allDeltaSteps, { rootDir, strict, trackedChildConversationIds });
  const metrics = buildFinOpsMetricsSummary({ totalBucket, modelMap, unmappedModels, subagentsCount: trackedChildConversationIds.size, steps: allDeltaSteps });
  return { metrics, nextWatermarks, deltaStepCount: allDeltaSteps.length };
}

function computeDiscoveryCutoffs({ exists, state, repoRoot }) {
  const defaultLookbackMs = Date.now() - DEFAULT_LOOKBACK_HOURS * MS_PER_HOUR;
  if (exists && state.lastCommitAt) {
    const lastMs = Date.parse(state.lastCommitAt);
    return { discoveryCutoffMs: Number.isFinite(lastMs) ? lastMs : defaultLookbackMs, initialStepCutoffMs: 0 };
  }
  const prevCommitMs = resolvePreviousCommitMs(repoRoot);
  const cutoffMs = prevCommitMs > 0 ? Math.max(defaultLookbackMs, prevCommitMs) : defaultLookbackMs;
  return { discoveryCutoffMs: cutoffMs, initialStepCutoffMs: prevCommitMs > 0 ? cutoffMs : 0 };
}

function hasUnstagedDocDiff(repoRoot, relDoc) {
  const diffRes = runGitQuiet(repoRoot, ['diff', '--name-only', '--', relDoc]);
  return diffRes.ok && diffRes.stdout.length > 0;
}

function tryAmendHistoryDoc({ canAmend, amendFn, targetDoc, repoRoot }) {
  if (!canAmend) return { amended: false, amendError: '' };
  try {
    amendFn(targetDoc, repoRoot);
    return { amended: true, amendError: '' };
  } catch (err) {
    return { amended: false, amendError: err instanceof Error ? err.message : String(err) };
  }
}

function shouldAutoAmend({ options, repoRoot, relDoc, hasPreExistingDocDiff }) {
  if (!options.amend || !options.amendFn) return false;
  if (process.env.AEGIS_FINOPS_NO_AMEND === '1' || hasPreExistingDocDiff) return false;
  return !isPathGitIgnored(repoRoot, relDoc) && isSafeToAmend(repoRoot);
}

function persistDeltaOutcome({ options, repoRoot, statePath, targetDoc, targetJsonl, head, state, nextWatermarks, metrics }) {
  const nowIso = new Date().toISOString();
  const recordedCommits = head.hash ? [...state.recordedCommits, head.hash] : [...state.recordedCommits];
  const label = options.label ?? head.subject;
  const scenario = options.scenario ?? 'issue';
  const relDoc = path.relative(repoRoot, targetDoc).replace(/\\/g, '/');
  const hasPreExistingDocDiff = hasUnstagedDocDiff(repoRoot, relDoc);
  options.recordFn({
    historyDocPath: targetDoc, jsonlPath: targetJsonl,
    record: { date: nowIso.slice(0, 10), mode: 'passive', scenario, label, commitHash: head.hash, defects: 0, deviationsPct: null, testsCount: null, specDriftPct: null, baseline: null, aegis: metrics },
  });
  const canAmend = shouldAutoAmend({ options, repoRoot, relDoc, hasPreExistingDocDiff });
  const { amended, amendError } = tryAmendHistoryDoc({ canAmend, amendFn: options.amendFn, targetDoc, repoRoot });
  const finalHeadHash = amended ? (resolveHeadCommitInfo(repoRoot).hash || head.hash) : head.hash;
  if (finalHeadHash && !recordedCommits.includes(finalHeadHash)) recordedCommits.push(finalHeadHash);
  saveFinOpsWatermarkState(statePath, { schemaVersion: SCHEMA_VERSION, lastCommitHash: finalHeadHash, lastCommitAt: nowIso, watermarks: nextWatermarks, recordedCommits });
  return { skipped: false, amended, ...(amendError ? { amendError } : {}), commitHash: finalHeadHash, label, scenario, metrics };
}

/** Resolve o caminho padrão do watermark dentro do `.git` (nunca suja `git status`, mesmo sem `.gitignore`). */
export function resolveDefaultWatermarkPath(repoRoot) {
  const commonRes = runGitQuiet(repoRoot, ['rev-parse', '--git-common-dir']);
  if (commonRes.ok && commonRes.stdout) {
    return path.resolve(repoRoot, commonRes.stdout, 'aegis-finops-pending.json');
  }
  return path.join(path.resolve(repoRoot), 'scratch', 'finops_pending.json');
}

/** Orquestra o registro FinOps determinístico pós-commit (watermark delta + anti-loop + amend seguro). */
export async function runPostCommitFinOpsRecorder(options) {
  if (process.env.AEGIS_POST_COMMIT_ACTIVE === '1') return { skipped: true, reason: 'reentrant-guard' };
  const repoRoot = path.resolve(options.repoRoot);
  const statePath = path.resolve(options.statePath ?? resolveDefaultWatermarkPath(repoRoot));
  const head = resolveHeadCommitInfo(repoRoot);
  const { exists, state } = loadFinOpsWatermarkState(statePath);
  if (head.hash && state.recordedCommits.includes(head.hash)) return { skipped: true, reason: 'already-recorded' };
  await ensurePricingSyncedAsync({ rootDir: repoRoot, noAutoSync: Boolean(options.noAutoSync) });
  const { discoveryCutoffMs, initialStepCutoffMs } = computeDiscoveryCutoffs({ exists, state, repoRoot });
  const convIds = options.conversationIds?.length > 0
    ? options.conversationIds
    : discoverProjectConversations({ brainDir: options.brainDir, repoRoot, cutoffMs: discoveryCutoffMs, knownIds: Object.keys(state.watermarks) });
  const { metrics, nextWatermarks, deltaStepCount } = collectDeltaMetrics({
    conversationIds: convIds, brainDir: options.brainDir, watermarks: state.watermarks, rootDir: repoRoot, strict: Boolean(options.strictPricing), initialCutoffMs: initialStepCutoffMs,
  });
  if (deltaStepCount === 0 || metrics.calls === 0) {
    const recordedCommits = head.hash ? [...state.recordedCommits, head.hash] : [...state.recordedCommits];
    saveFinOpsWatermarkState(statePath, { ...state, lastCommitHash: head.hash || state.lastCommitHash, lastCommitAt: new Date().toISOString(), watermarks: nextWatermarks, recordedCommits });
    return { skipped: true, reason: 'no-delta-steps', commitHash: head.hash };
  }
  return persistDeltaOutcome({
    options, repoRoot, statePath, head, state, nextWatermarks, metrics,
    targetDoc: path.resolve(options.historyDocPath ?? path.join(repoRoot, 'docs', 'FINOPS_HISTORY.md')),
    targetJsonl: path.resolve(options.jsonlPath ?? path.join(repoRoot, 'scratch', 'finops_history.jsonl')),
  });
}
