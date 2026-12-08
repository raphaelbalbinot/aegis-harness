#!/usr/bin/env node
// @ts-check
/**
 * scripts/finops-ide-adapters.mjs — Adaptadores Multi-IDE para Telemetria FinOps (GF-07b)
 *
 * Suporta Antigravity, Claude Code, Codex CLI e OpenCode (best-effort) com degradação
 * graciosa para hosts não suportados (Cursor, Copilot, Kiro, etc.), normalizando passos
 * para o contrato consumido por `aggregateStepsIntoBuckets`.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SUPPORTED_TELEMETRY_HOSTS = Object.freeze(['antigravity', 'claude', 'codex', 'opencode']);

const CLOCK_SKEW_MS = 2000;
const CONVERSATION_ID_REGEX = /^[0-9a-zA-Z_-]+$/;
const SAFE_ID_CHARS_REGEX = /[^0-9a-zA-Z_-]+/g;
const ENV_HOST_RULES = Object.freeze([
  { keys: ['AEGIS_FINOPS_BRAIN_DIR', 'ANTIGRAVITY_AGENT'], host: 'antigravity' },
  { keys: ['CLAUDE_CODE', 'CLAUDE_CONFIG_DIR', 'CLAUDECODE'], host: 'claude' },
  { keys: ['CODEX_HOME', 'CODEX_SANDBOX'], host: 'codex' },
  { keys: ['OPENCODE', 'OPENCODE_DIR'], host: 'opencode' },
  { keys: ['CURSOR_TRACE_ID', 'CURSOR_CLI'], host: 'cursor' },
  { keys: ['GITHUB_COPILOT_CLI'], host: 'copilot' },
  { keys: ['KIRO'], host: 'kiro' },
]);

function normalizeHostName(rawHost) {
  return String(rawHost ?? '').trim().toLowerCase();
}

function resolveDefaultHostDirs(options = {}) {
  const home = os.homedir();
  return {
    brainDir: options.brainDir
      ?? (process.env.AEGIS_FINOPS_BRAIN_DIR ? path.resolve(process.env.AEGIS_FINOPS_BRAIN_DIR) : path.join(home, '.gemini', 'antigravity', 'brain')),
    claudeDir: options.claudeDir
      ?? (process.env.AEGIS_FINOPS_CLAUDE_DIR ? path.resolve(process.env.AEGIS_FINOPS_CLAUDE_DIR) : path.join(home, '.claude')),
    codexDir: options.codexDir
      ?? (process.env.AEGIS_FINOPS_CODEX_DIR ? path.resolve(process.env.AEGIS_FINOPS_CODEX_DIR) : path.join(home, '.codex')),
    opencodeDir: options.opencodeDir
      ?? (process.env.AEGIS_FINOPS_OPENCODE_DIR ? path.resolve(process.env.AEGIS_FINOPS_OPENCODE_DIR) : path.join(home, '.local', 'share', 'opencode')),
  };
}

function detectHostFromEnv() {
  for (const rule of ENV_HOST_RULES) {
    if (rule.keys.some((envKey) => Boolean(process.env[envKey]))) return rule.host;
  }
  return '';
}

function detectHostFromFilesystem(dirs) {
  if (fs.existsSync(dirs.brainDir)) return 'antigravity';
  if (fs.existsSync(path.join(dirs.claudeDir, 'projects'))) return 'claude';
  if (fs.existsSync(path.join(dirs.codexDir, 'sessions'))) return 'codex';
  if (fs.existsSync(path.join(dirs.opencodeDir, 'storage'))) return 'opencode';
  return 'antigravity';
}

/**
 * Detecta o host de IDE ativo respeitando override explícito, diretórios injetados, env e filesystem.
 * @param {{ host?: string; brainDir?: string; claudeDir?: string; codexDir?: string; opencodeDir?: string }} [options]
 * @returns {string}
 */
export function detectTelemetryHost(options = {}) {
  const explicitHost = normalizeHostName(options.host ?? process.env.AEGIS_FINOPS_HOST);
  if (explicitHost) return explicitHost;
  if (options.brainDir) return 'antigravity';
  if (options.claudeDir) return 'claude';
  if (options.codexDir) return 'codex';
  if (options.opencodeDir) return 'opencode';
  const envHost = detectHostFromEnv();
  if (envHost) return envHost;
  return detectHostFromFilesystem(resolveDefaultHostDirs(options));
}

function normalizePathForMatch(rawPath) {
  const unified = rawPath.replace(/\\+/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? unified.toLowerCase() : unified;
}

/**
 * Constrói regexes de match para `repoRoot` (incluindo realpath/native no Windows).
 * @param {string} repoRoot
 * @returns {RegExp[]}
 */
export function buildRepoPathPatterns(repoRoot) {
  if (!repoRoot) return [];
  const candidates = new Set([normalizePathForMatch(path.resolve(repoRoot))]);
  try { candidates.add(normalizePathForMatch(fs.realpathSync(repoRoot))); } catch { /* ignore unresolvable symlink */ }
  try { candidates.add(normalizePathForMatch(fs.realpathSync.native(repoRoot))); } catch { /* ignore native realpath error */ }
  const flags = process.platform === 'win32' ? 'i' : '';
  return Array.from(candidates)
    .filter(Boolean)
    .map((candidate) => new RegExp(`${candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[/\\\\"'\\s,)\\]};])`, flags));
}

function fileMatchesRepoPatterns(filePath, patterns) {
  if (patterns.length === 0) return true;
  try {
    const normalized = fs.readFileSync(filePath, 'utf8').replace(/\\+/g, '/');
    return patterns.some((pattern) => pattern.test(normalized));
  } catch {
    return false;
  }
}

function toSafeSessionId(prefix, rawSegment) {
  const cleaned = String(rawSegment ?? '').replace(SAFE_ID_CHARS_REGEX, '_').replace(/^_+|_+$/g, '');
  return `${prefix}_${cleaned || 'session'}`;
}

function collectFilesRecursively(baseDir, extensions) {
  if (!fs.existsSync(baseDir)) return [];
  const collected = [];
  const stack = [baseDir];
  while (stack.length > 0) {
    const currentDir = stack.pop();
    if (!currentDir) continue;
    let entries = [];
    try { entries = fs.readdirSync(currentDir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) { stack.push(fullPath); continue; }
      if (extensions.some((ext) => entry.name.endsWith(ext))) collected.push(fullPath);
    }
  }
  return collected;
}

function getFileMtimeMs(filePath) {
  try { return fs.statSync(filePath).mtimeMs; } catch { return -1; }
}

function discoverAntigravitySessions({ brainDir, patterns, effectiveCutoff, knownSet }) {
  if (!fs.existsSync(brainDir)) return [];
  const conversations = [];
  for (const entry of fs.readdirSync(brainDir)) {
    if (!CONVERSATION_ID_REGEX.test(entry)) continue;
    const filePath = path.join(brainDir, path.basename(entry), '.system_generated', 'logs', 'transcript.jsonl');
    const mtimeMs = getFileMtimeMs(filePath);
    if (mtimeMs < effectiveCutoff) continue;
    if (knownSet.has(entry) || fileMatchesRepoPatterns(filePath, patterns)) {
      conversations.push({ id: entry, filePath, mtimeMs, host: 'antigravity' });
    }
  }
  return conversations;
}

function buildClaudeSlugCandidates(repoRoot) {
  if (!repoRoot) return [];
  const resolved = path.resolve(repoRoot);
  const rawSlug = resolved.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
  const baseSlug = path.basename(resolved).replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase();
  return [rawSlug, baseSlug].filter(Boolean);
}

function claudeSlugMatchesRepo(slug, repoSlugs) {
  if (repoSlugs.length === 0) return false;
  const normalizedSlug = slug.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
  return repoSlugs.some((candidate) => normalizedSlug === candidate || normalizedSlug.endsWith(`-${candidate}`));
}

function discoverClaudeSessions({ claudeDir, repoRoot, patterns, effectiveCutoff, knownSet }) {
  const projectsDir = path.join(claudeDir, 'projects');
  if (!fs.existsSync(projectsDir)) return [];
  const repoSlugs = buildClaudeSlugCandidates(repoRoot);
  const conversations = [];
  for (const slugEntry of fs.readdirSync(projectsDir, { withFileTypes: true })) {
    if (!slugEntry.isDirectory()) continue;
    const slugDir = path.join(projectsDir, slugEntry.name);
    const slugMatched = claudeSlugMatchesRepo(slugEntry.name, repoSlugs);
    for (const filePath of collectFilesRecursively(slugDir, ['.jsonl'])) {
      const mtimeMs = getFileMtimeMs(filePath);
      if (mtimeMs < effectiveCutoff) continue;
      const sessionId = toSafeSessionId('claude', `${slugEntry.name}_${path.basename(filePath, '.jsonl')}`);
      if (knownSet.has(sessionId) || slugMatched || fileMatchesRepoPatterns(filePath, patterns)) {
        conversations.push({ id: sessionId, filePath, mtimeMs, host: 'claude' });
      }
    }
  }
  return conversations;
}

function discoverGenericFiles({ baseDir, host, extensions, patterns, effectiveCutoff, knownSet }) {
  const conversations = [];
  for (const filePath of collectFilesRecursively(baseDir, extensions)) {
    const mtimeMs = getFileMtimeMs(filePath);
    if (mtimeMs < effectiveCutoff) continue;
    const relNoExt = path.relative(baseDir, filePath).replace(/\.(jsonl|json)$/i, '');
    const sessionId = toSafeSessionId(host, relNoExt);
    if (knownSet.has(sessionId) || fileMatchesRepoPatterns(filePath, patterns)) {
      conversations.push({ id: sessionId, filePath, mtimeMs, host });
    }
  }
  return conversations;
}

/**
 * Descobre sessões do IDE ativo filtrando por mtime e vínculo com `repoRoot`.
 * Retorna `{ supported: false, host, reason: 'host-unsupported', conversations: [] }` para hosts não suportados.
 * @param {{ host?: string; brainDir?: string; claudeDir?: string; codexDir?: string; opencodeDir?: string; repoRoot?: string; cutoffMs?: number; knownIds?: string[] }} [options]
 */
export function discoverIdeSessions(options = {}) {
  const host = detectTelemetryHost(options);
  if (!SUPPORTED_TELEMETRY_HOSTS.includes(host)) {
    return { supported: false, host, reason: 'host-unsupported', conversations: [] };
  }
  const dirs = resolveDefaultHostDirs(options);
  const patterns = buildRepoPathPatterns(options.repoRoot ?? '');
  const cutoffMs = Number(options.cutoffMs ?? 0);
  const effectiveCutoff = cutoffMs > 0 ? Math.max(0, cutoffMs - CLOCK_SKEW_MS) : 0;
  const knownSet = new Set(options.knownIds ?? []);
  const context = { ...dirs, repoRoot: options.repoRoot ?? '', patterns, effectiveCutoff, knownSet };
  const byHost = {
    antigravity: () => discoverAntigravitySessions(context),
    claude: () => discoverClaudeSessions(context),
    codex: () => discoverGenericFiles({ baseDir: path.join(dirs.codexDir, 'sessions'), host: 'codex', extensions: ['.jsonl'], ...context }),
    opencode: () => discoverGenericFiles({ baseDir: path.join(dirs.opencodeDir, 'storage'), host: 'opencode', extensions: ['.json', '.jsonl'], ...context }),
  };
  const conversations = byHost[host]().sort((a, b) => b.mtimeMs - a.mtimeMs);
  return { supported: true, host, conversations };
}

function readJsonlRecordsSafe(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return [];
  try {
    return fs.readFileSync(filePath, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        try { return JSON.parse(line); } catch { return null; }
      })
      .filter((entry) => entry && typeof entry === 'object');
  } catch {
    return [];
  }
}

function normalizeAntigravityStep(entry) {
  return {
    ...entry,
    model: String(entry.model ?? ''),
    input_tokens: Number(entry.input_tokens ?? 0),
    cache_read_tokens: Number(entry.cache_read_tokens ?? 0),
    output_tokens: Number(entry.output_tokens ?? 0),
    timestamp: String(entry.timestamp ?? entry.created_at ?? ''),
    phase: entry.phase ?? null,
  };
}

function normalizeClaudeEntry(entry) {
  const usage = entry?.message?.usage ?? entry?.usage;
  if (!usage || typeof usage !== 'object') return null;
  const model = String(entry?.message?.model ?? entry?.model ?? '').trim();
  const inputTokens = Number(usage.input_tokens ?? 0) + Number(usage.cache_creation_input_tokens ?? 0);
  const cacheReadTokens = Number(usage.cache_read_input_tokens ?? usage.cache_read_tokens ?? 0);
  const outputTokens = Number(usage.output_tokens ?? 0);
  if (!model && inputTokens === 0 && cacheReadTokens === 0 && outputTokens === 0) return null;
  return {
    type: 'PLANNER_RESPONSE',
    model,
    input_tokens: inputTokens,
    cache_read_tokens: cacheReadTokens,
    output_tokens: outputTokens,
    timestamp: String(entry.timestamp ?? entry.created_at ?? ''),
    phase: typeof entry.phase === 'string' ? entry.phase : 'BUILD',
  };
}

function extractCodexUsageBlock(entry) {
  const payload = entry?.payload;
  const candidates = [
    payload?.info?.last_token_usage,
    payload?.info?.total_token_usage,
    payload?.usage,
    entry?.token_count,
    entry?.usage,
  ];
  return candidates.find((candidate) => candidate && typeof candidate === 'object'
    && (candidate.input_tokens !== undefined || candidate.output_tokens !== undefined || candidate.cached_input_tokens !== undefined)) ?? null;
}

function parseCodexRecords(records) {
  const steps = [];
  let activeModel = '';
  for (const entry of records) {
    const candidateModel = String(entry?.model ?? entry?.payload?.model ?? '').trim();
    if (candidateModel) activeModel = candidateModel;
    const usage = extractCodexUsageBlock(entry);
    if (!usage) continue;
    steps.push({
      type: 'PLANNER_RESPONSE',
      model: candidateModel || activeModel,
      input_tokens: Number(usage.input_tokens ?? 0),
      cache_read_tokens: Number(usage.cached_input_tokens ?? usage.cache_read_tokens ?? 0),
      output_tokens: Number(usage.output_tokens ?? 0),
      timestamp: String(entry.timestamp ?? entry.created_at ?? ''),
      phase: typeof entry.phase === 'string' ? entry.phase : 'BUILD',
    });
  }
  return steps;
}

function extractOpenCodeTimestamp(item) {
  if (item?.timestamp || item?.created_at) return String(item.timestamp ?? item.created_at);
  const created = Number(item?.time?.created ?? 0);
  return Number.isFinite(created) && created > 0 ? new Date(created).toISOString() : '';
}

function normalizeOpenCodeRecord(item) {
  if (!item || typeof item !== 'object') return null;
  const tokens = item.tokens && typeof item.tokens === 'object' ? item.tokens : null;
  const usage = item.usage && typeof item.usage === 'object' ? item.usage : null;
  if (!tokens && !usage) return null;
  const inputTokens = Number(tokens?.input ?? usage?.input_tokens ?? 0) + Number(tokens?.cache?.write ?? usage?.cache_creation_input_tokens ?? 0);
  const cacheReadTokens = Number(tokens?.cache?.read ?? usage?.cache_read_tokens ?? usage?.cache_read_input_tokens ?? 0);
  const outputTokens = Number(tokens?.output ?? usage?.output_tokens ?? 0);
  const model = String(item.modelID ?? item.model ?? item.modelName ?? '').trim();
  if (!model && inputTokens === 0 && cacheReadTokens === 0 && outputTokens === 0) return null;
  return {
    type: 'PLANNER_RESPONSE',
    model,
    input_tokens: inputTokens,
    cache_read_tokens: cacheReadTokens,
    output_tokens: outputTokens,
    timestamp: extractOpenCodeTimestamp(item),
    phase: typeof item.phase === 'string' ? item.phase : 'BUILD',
  };
}

function extractOpenCodeItems(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed?.messages)) return parsed.messages;
  if (Array.isArray(parsed?.steps)) return parsed.steps;
  return [parsed];
}

function parseOpenCodeFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return [];
  if (filePath.endsWith('.jsonl')) {
    return readJsonlRecordsSafe(filePath).map(normalizeOpenCodeRecord).filter(Boolean);
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return extractOpenCodeItems(parsed).map(normalizeOpenCodeRecord).filter(Boolean);
  } catch {
    return [];
  }
}

function resolveSessionFilePath(opts, host) {
  if (opts.filePath) return opts.filePath;
  if (host === 'antigravity' && opts.sessionId) {
    const dirs = resolveDefaultHostDirs(opts);
    return path.join(dirs.brainDir, path.basename(opts.sessionId), '.system_generated', 'logs', 'transcript.jsonl');
  }
  return '';
}

/**
 * Faz parse dos passos de uma sessão de IDE e normaliza para o contrato de `aggregateStepsIntoBuckets`.
 * Aceita `parseIdeSessionSteps({ host, filePath, sessionId, brainDir })` ou `parseIdeSessionSteps(filePath, { host })`.
 * @param {string | { host?: string; filePath?: string; sessionId?: string; brainDir?: string }} input
 * @param {{ host?: string }} [extraOptions]
 * @returns {Array<Record<string, any>>}
 */
export function parseIdeSessionSteps(input, extraOptions = {}) {
  const opts = typeof input === 'string' ? { ...extraOptions, filePath: input } : (input ?? {});
  const host = detectTelemetryHost(opts);
  if (!SUPPORTED_TELEMETRY_HOSTS.includes(host)) return [];
  const resolvedPath = resolveSessionFilePath(opts, host);
  if (!resolvedPath) return [];
  if (host === 'antigravity') return readJsonlRecordsSafe(resolvedPath).map(normalizeAntigravityStep);
  if (host === 'claude') return readJsonlRecordsSafe(resolvedPath).map(normalizeClaudeEntry).filter(Boolean);
  if (host === 'codex') return parseCodexRecords(readJsonlRecordsSafe(resolvedPath));
  if (host === 'opencode') return parseOpenCodeFile(resolvedPath);
  return [];
}
