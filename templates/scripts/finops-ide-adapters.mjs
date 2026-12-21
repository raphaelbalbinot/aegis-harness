#!/usr/bin/env node
// @ts-check
/**
 * scripts/finops-ide-adapters.mjs — Leitor Canônico 0-Token de Sessões Multi-IDE (GF-02, GF-07b, BDD-04, BDD-04b)
 *
 * Centraliza descoberta, parsing FinOps e verificação síncrona de revisão Goldfish
 * para Antigravity, Claude Code, Codex CLI e OpenCode sem dependências externas.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SUPPORTED_TELEMETRY_HOSTS = Object.freeze(['antigravity', 'claude', 'codex', 'opencode']);

const CLOCK_SKEW_MS = 2000;
const DEFAULT_REVIEW_CLOCK_SKEW_MS = 5000;
const MAX_ACTIVE_SESSION_PROBES = 20;
const CONVERSATION_ID_REGEX = /^[0-9a-zA-Z_-]+$/;
const SAFE_SESSION_LOOKUP_REGEX = /^[A-Za-z0-9._-]+$/;
const SAFE_ID_CHARS_REGEX = /[^0-9a-zA-Z_-]+/g;
const UUID_SUBAGENT_REGEX = /\\*"conversationId\\*"\s*:\s*\\*"([0-9a-f-]{8,64})\\*"/gi;
const FAST_REVIEW_MODEL_REGEX = /(?:^|[^a-z0-9])(?:flash|helium|haiku|mini|nano|lite)(?=$|[^a-z0-9])/i;

/**
 * Identifica modelos de execução rápida/econômica (`flash`/`helium`/`haiku`/`mini`/`nano`/`lite`).
 * @param {string | null | undefined} modelName
 * @returns {boolean}
 */
export function isFastExecutionModel(modelName) {
  return FAST_REVIEW_MODEL_REGEX.test(String(modelName ?? ''));
}
const ANTIGRAVITY_MODEL_31_BUG_REGEX = /(?:^|\/)gemini-3\.1(?=$|[-._\s])/i;
const APPROVED_VERDICT_REGEX = /\b(?:APROVADO|APPROVED)\b/i;
const REJECTED_VERDICT_REGEX = /\b(?:REPROVADO|REJECTED)\b/i;
const REVIEW_PROMPT_REGEX = /review_prompt/i;
const ENV_HOST_RULES = Object.freeze([
  { keys: ['AEGIS_FINOPS_BRAIN_DIR', 'ANTIGRAVITY_AGENT'], host: 'antigravity' },
  { keys: ['CLAUDE_CODE', 'CLAUDE_CONFIG_DIR', 'CLAUDECODE'], host: 'claude' },
  { keys: ['CODEX_HOME', 'CODEX_SANDBOX'], host: 'codex' },
  { keys: ['OPENCODE', 'OPENCODE_DIR'], host: 'opencode' },
]);

function normalizeHostName(rawHost) {
  return String(rawHost ?? '').trim().toLowerCase();
}

function resolveEnvDir(envVarName, fallbackPath) {
  const rawEnv = process.env[envVarName];
  return rawEnv ? path.resolve(rawEnv) : fallbackPath;
}

function resolveDefaultHostDirs(options = {}) {
  const home = os.homedir();
  return {
    brainDir: options.brainDir ?? resolveEnvDir('AEGIS_FINOPS_BRAIN_DIR', path.join(home, '.gemini', 'antigravity', 'brain')),
    claudeDir: options.claudeDir ?? resolveEnvDir('AEGIS_FINOPS_CLAUDE_DIR', path.join(home, '.claude')),
    codexDir: options.codexDir ?? resolveEnvDir('AEGIS_FINOPS_CODEX_DIR', path.join(home, '.codex')),
    opencodeDir: options.opencodeDir ?? resolveEnvDir('AEGIS_FINOPS_OPENCODE_DIR', path.join(home, '.local', 'share', 'opencode')),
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
  return envHost ? envHost : detectHostFromFilesystem(resolveDefaultHostDirs(options));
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
  try { candidates.add(normalizePathForMatch(fs.realpathSync(repoRoot))); } catch { /* symlink ausente */ }
  try { candidates.add(normalizePathForMatch(fs.realpathSync.native(repoRoot))); } catch { /* realpath nativo indisponível */ }
  const flags = process.platform === 'win32' ? 'i' : '';
  return Array.from(candidates)
    .filter(Boolean)
    .map((candidate) => new RegExp(`${candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[/\\\\"'\\s,)\\]};])`, flags));
}

/**
 * Resolve e valida o caminho do `transcript.jsonl` (ou `transcript_full.jsonl`) de uma conversa Antigravity.
 * @param {string} brainDir
 * @param {string} conversationId
 * @param {{ preferFull?: boolean }} [options]
 * @returns {string}
 */
export function resolveAntigravityTranscriptPath(brainDir, conversationId, options = {}) {
  const rawId = String(conversationId ?? '');
  const safeId = path.basename(rawId);
  if (!safeId || safeId !== rawId || safeId.includes('..') || !SAFE_SESSION_LOOKUP_REGEX.test(safeId)) {
    throw new RangeError(`conversationId inválido: recebido ${JSON.stringify(conversationId)}, esperado [A-Za-z0-9._-]+`);
  }
  const logsDir = path.join(brainDir, safeId, '.system_generated', 'logs');
  const fullTranscript = path.join(logsDir, 'transcript_full.jsonl');
  if (options.preferFull && fs.existsSync(fullTranscript)) return fullTranscript;
  return path.join(logsDir, 'transcript.jsonl');
}

/**
 * Lê e faz parse seguro das linhas JSON de um arquivo `.jsonl` local.
 * @param {string} transcriptPath
 * @returns {Array<Record<string, any>>}
 */
export function parseTranscriptLines(transcriptPath) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return [];
  try {
    return fs.readFileSync(transcriptPath, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        try { return JSON.parse(line); } catch { return null; }
      })
      .filter((entry) => Boolean(entry) && typeof entry === 'object');
  } catch {
    return [];
  }
}

/**
 * Extrai IDs de conversas de subagentes filhos referenciados nos passos de uma sessão.
 * @param {Array<Record<string, any>>} steps
 * @returns {string[]}
 */
export function extractChildConversationIds(steps) {
  const discovered = new Set();
  for (const step of steps) {
    const serialized = JSON.stringify(step ?? '');
    for (const match of serialized.matchAll(UUID_SUBAGENT_REGEX)) {
      if (match[1] && CONVERSATION_ID_REGEX.test(match[1])) discovered.add(match[1]);
    }
  }
  return Array.from(discovered);
}

const ABS_PATH_TOKEN_RE = /(?:[A-Za-z]:\/[^\s"'`<>|*?()[\]{},;]+|\/(?:Users|home|tmp|private|root|app|code|projects|builds|workspace|workspaces|srv|opt|var|mnt|Volumes)\/[^\s"'`<>|*?()[\]{},;]+)/g;
const IGNORED_PATH_SEGMENTS_RE = /(?:\/\.gemini\/|\/node_modules\/|\/\.git(?:\/|$))/i;

/**
 * Canonicaliza um caminho físico (realpath/8.3/symlink) para comparação estável multi-OS.
 * @param {string} rawPath
 * @returns {string}
 */
function canonicalizePathForMatch(rawPath) {
  const resolved = path.resolve(rawPath);
  try {
    if (typeof fs.realpathSync.native === 'function') return normalizePathForMatch(fs.realpathSync.native(resolved));
    return normalizePathForMatch(fs.realpathSync(resolved));
  } catch {
    return normalizePathForMatch(resolved);
  }
}

/**
 * Localiza a raiz `.git` mais próxima de um caminho absoluto com memoização por diretório.
 * @param {string} rawAbsPath
 * @param {Map<string, string>} cache
 * @returns {string}
 */
function findNearestGitRoot(rawAbsPath, cache) {
  let cursor = rawAbsPath.replace(/\/+$/, '');
  if (/\.[A-Za-z0-9]{1,8}$/.test(path.basename(cursor)) && !fs.existsSync(path.join(cursor, '.git'))) {
    cursor = path.dirname(cursor);
  }
  const visited = [];
  while (cursor && cursor !== path.dirname(cursor)) {
    const key = normalizePathForMatch(cursor);
    if (cache.has(key)) {
      const found = cache.get(key) ?? '';
      for (const v of visited) cache.set(v, found);
      return found;
    }
    visited.push(key);
    if (fs.existsSync(path.join(cursor, '.git'))) {
      const canonicalRoot = canonicalizePathForMatch(cursor);
      for (const v of visited) cache.set(v, canonicalRoot);
      return canonicalRoot;
    }
    cursor = path.dirname(cursor);
  }
  for (const v of visited) cache.set(v, '');
  return '';
}

/**
 * Verifica se `repoRoot` é o repositório dominante referenciado no transcript (evita vazamento cross-repo).
 * @param {string} normalizedText
 * @param {string} repoRoot
 * @returns {boolean}
 */
function isDominantRepoInTranscript(normalizedText, repoRoot) {
  if (!repoRoot) return true;
  const targetNorm = canonicalizePathForMatch(repoRoot);
  /** @type {Map<string, string>} */
  const gitRootCache = new Map();
  /** @type {Map<string, number>} */
  const repoCounts = new Map();
  for (const match of normalizedText.matchAll(ABS_PATH_TOKEN_RE)) {
    const token = match[0];
    if (IGNORED_PATH_SEGMENTS_RE.test(token)) continue;
    const rootKey = findNearestGitRoot(token, gitRootCache);
    if (rootKey) repoCounts.set(rootKey, (repoCounts.get(rootKey) ?? 0) + 1);
  }
  if (repoCounts.size <= 1) return true;
  const targetCount = repoCounts.get(targetNorm) ?? 0;
  let topOtherCount = 0;
  for (const [rootKey, count] of repoCounts.entries()) {
    if (rootKey !== targetNorm && count > topOtherCount) topOtherCount = count;
  }
  return targetCount >= topOtherCount;
}

function fileMatchesRepoPatterns(filePath, patterns, repoRoot = '') {
  if (patterns.length === 0) return true;
  try {
    const normalized = fs.readFileSync(filePath, 'utf8').replace(/\\+/g, '/');
    if (!patterns.some((pattern) => pattern.test(normalized))) return false;
    return isDominantRepoInTranscript(normalized, repoRoot);
  } catch {
    return false;
  }
}

function toSafeSessionId(prefix, rawSegment) {
  const cleaned = String(rawSegment ?? '').replace(SAFE_ID_CHARS_REGEX, '_').replace(/^_+|_+$/g, '');
  return `${prefix}_${cleaned ? cleaned : 'session'}`;
}

function appendDirectoryEntries({ currentDir, extensions, stack, collected }) {
  let entries = [];
  try { entries = fs.readdirSync(currentDir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) stack.push(fullPath);
    else if (extensions.some((ext) => entry.name.endsWith(ext))) collected.push(fullPath);
  }
}

function collectFilesRecursively(baseDir, extensions) {
  if (!fs.existsSync(baseDir)) return [];
  const collected = [];
  const stack = [baseDir];
  while (stack.length > 0) {
    const currentDir = stack.pop();
    if (currentDir) appendDirectoryEntries({ currentDir, extensions, stack, collected });
  }
  return collected;
}

function getFileMtimeMs(filePath) {
  try { return fs.statSync(filePath).mtimeMs; } catch { return -1; }
}

function resolveExistingAntigravityLog(brainDir, entry, preferFull) {
  const preferred = resolveAntigravityTranscriptPath(brainDir, entry, { preferFull });
  if (fs.existsSync(preferred) || preferFull) return preferred;
  return resolveAntigravityTranscriptPath(brainDir, entry, { preferFull: true });
}

function collectAntigravityCandidates({ brainDir, effectiveCutoff, preferFull = false }) {
  if (!fs.existsSync(brainDir)) return [];
  const candidates = [];
  for (const entry of fs.readdirSync(brainDir)) {
    if (!CONVERSATION_ID_REGEX.test(entry)) continue;
    const filePath = resolveExistingAntigravityLog(brainDir, entry, preferFull);
    const mtimeMs = getFileMtimeMs(filePath);
    if (mtimeMs >= effectiveCutoff) {
      candidates.push({ id: entry, filePath, mtimeMs, host: 'antigravity', preMatched: false });
    }
  }
  return candidates;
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

function collectClaudeSlugCandidates({ slugEntry, projectsDir, repoSlugs, effectiveCutoff }) {
  const slugDir = path.join(projectsDir, slugEntry.name);
  const slugMatched = claudeSlugMatchesRepo(slugEntry.name, repoSlugs);
  const candidates = [];
  for (const filePath of collectFilesRecursively(slugDir, ['.jsonl'])) {
    const mtimeMs = getFileMtimeMs(filePath);
    if (mtimeMs < effectiveCutoff) continue;
    const sessionId = toSafeSessionId('claude', `${slugEntry.name}_${path.basename(filePath, '.jsonl')}`);
    candidates.push({ id: sessionId, filePath, mtimeMs, host: 'claude', preMatched: slugMatched });
  }
  return candidates;
}

function collectClaudeCandidates({ claudeDir, repoRoot, effectiveCutoff }) {
  const projectsDir = path.join(claudeDir, 'projects');
  if (!fs.existsSync(projectsDir)) return [];
  const repoSlugs = buildClaudeSlugCandidates(repoRoot);
  const candidates = [];
  for (const slugEntry of fs.readdirSync(projectsDir, { withFileTypes: true })) {
    if (!slugEntry.isDirectory()) continue;
    candidates.push(...collectClaudeSlugCandidates({ slugEntry, projectsDir, repoSlugs, effectiveCutoff }));
  }
  return candidates;
}

function collectGenericCandidates({ baseDir, host, extensions, effectiveCutoff }) {
  const candidates = [];
  for (const filePath of collectFilesRecursively(baseDir, extensions)) {
    const mtimeMs = getFileMtimeMs(filePath);
    if (mtimeMs < effectiveCutoff) continue;
    const relNoExt = path.relative(baseDir, filePath).replace(/\.(jsonl|json)$/i, '');
    candidates.push({ id: toSafeSessionId(host, relNoExt), filePath, mtimeMs, host, preMatched: false });
  }
  return candidates;
}

function filterSortedSessionCandidates(candidates, { patterns, knownSet, repoRoot, maxMatches = 0, maxCandidates = 0 }) {
  const sorted = [...candidates].sort((a, b) => b.mtimeMs - a.mtimeMs);
  const pool = maxCandidates > 0 ? sorted.slice(0, maxCandidates) : sorted;
  const matched = [];
  for (const item of pool) {
    if (knownSet.has(item.id) || item.preMatched || fileMatchesRepoPatterns(item.filePath, patterns, repoRoot)) {
      matched.push({ id: item.id, filePath: item.filePath, mtimeMs: item.mtimeMs, host: item.host });
      if (maxMatches > 0 && matched.length >= maxMatches) break;
    }
  }
  return matched;
}

/**
 * Descobre sessões do IDE ativo filtrando por mtime e vínculo com `repoRoot`.
 * @param {{ host?: string; brainDir?: string; claudeDir?: string; codexDir?: string; opencodeDir?: string; repoRoot?: string; cutoffMs?: number; knownIds?: string[]; preferFull?: boolean; maxMatches?: number; maxCandidates?: number }} [options]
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
  const context = { ...dirs, repoRoot: options.repoRoot ?? '', effectiveCutoff, preferFull: Boolean(options.preferFull) };
  const byHost = {
    antigravity: () => collectAntigravityCandidates(context),
    claude: () => collectClaudeCandidates(context),
    codex: () => collectGenericCandidates({ baseDir: path.join(dirs.codexDir, 'sessions'), host: 'codex', extensions: ['.jsonl'], effectiveCutoff }),
    opencode: () => collectGenericCandidates({ baseDir: path.join(dirs.opencodeDir, 'storage'), host: 'opencode', extensions: ['.json', '.jsonl'], effectiveCutoff }),
  };
  const conversations = filterSortedSessionCandidates(byHost[host](), {
    patterns, knownSet, repoRoot: options.repoRoot ?? '',
    maxMatches: Number(options.maxMatches ?? 0),
    maxCandidates: Number(options.maxCandidates ?? 0),
  });
  return { supported: true, host, conversations };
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
    type: 'PLANNER_RESPONSE', model, input_tokens: inputTokens, cache_read_tokens: cacheReadTokens,
    output_tokens: outputTokens, timestamp: String(entry.timestamp ?? entry.created_at ?? ''),
    phase: typeof entry.phase === 'string' ? entry.phase : 'BUILD',
  };
}

function hasCodexTokenFields(candidate) {
  if (!candidate || typeof candidate !== 'object') return false;
  return candidate.input_tokens !== undefined || candidate.output_tokens !== undefined || candidate.cached_input_tokens !== undefined;
}

function extractCodexUsageBlock(entry) {
  const payload = entry?.payload;
  const candidates = [payload?.info?.last_token_usage, payload?.info?.total_token_usage, payload?.usage, entry?.token_count, entry?.usage];
  return candidates.find(hasCodexTokenFields) ?? null;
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
      type: 'PLANNER_RESPONSE', model: candidateModel ? candidateModel : activeModel,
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

function resolveOpenCodeModelField(item) {
  const nested = typeof item?.model === 'object' ? (item.model?.modelID ?? item.model?.id) : item?.model;
  return String(item?.modelID ?? nested ?? item?.modelName ?? item?.info?.modelID ?? '').trim();
}

function normalizeOpenCodeRecord(item) {
  if (!item || typeof item !== 'object') return null;
  const tokens = item.tokens && typeof item.tokens === 'object' ? item.tokens : null;
  const usage = item.usage && typeof item.usage === 'object' ? item.usage : null;
  if (!tokens && !usage) return null;
  const inputTokens = Number(tokens?.input ?? usage?.input_tokens ?? 0) + Number(tokens?.cache?.write ?? usage?.cache_creation_input_tokens ?? 0);
  const cacheReadTokens = Number(tokens?.cache?.read ?? usage?.cache_read_tokens ?? usage?.cache_read_input_tokens ?? 0);
  const outputTokens = Number(tokens?.output ?? usage?.output_tokens ?? 0);
  const model = resolveOpenCodeModelField(item);
  if (!model && inputTokens === 0 && cacheReadTokens === 0 && outputTokens === 0) return null;
  return {
    type: 'PLANNER_RESPONSE', model, input_tokens: inputTokens, cache_read_tokens: cacheReadTokens,
    output_tokens: outputTokens, timestamp: extractOpenCodeTimestamp(item),
    phase: typeof item.phase === 'string' ? item.phase : 'BUILD',
  };
}

function resolveOpenCodeRawItems(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed.messages)) return parsed.messages;
  if (Array.isArray(parsed.steps)) return parsed.steps;
  return [parsed];
}

function extractOpenCodeItems(parsed) {
  if (!parsed || typeof parsed !== 'object') return [];
  const inheritedModel = resolveOpenCodeModelField(parsed);
  return resolveOpenCodeRawItems(parsed)
    .filter((item) => Boolean(item) && typeof item === 'object')
    .map((item) => (inheritedModel && !resolveOpenCodeModelField(item) ? { ...item, modelID: inheritedModel } : item));
}

function readOpenCodeRecords(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return [];
  if (filePath.endsWith('.jsonl')) return parseTranscriptLines(filePath);
  try {
    return extractOpenCodeItems(JSON.parse(fs.readFileSync(filePath, 'utf8')));
  } catch {
    return [];
  }
}

function scoreSessionFileMatch({ filePath, baseDir, host, sessionId }) {
  const stem = path.basename(filePath).replace(/\.(jsonl|json)$/i, '');
  if (stem === sessionId) return 3;
  const relNoExt = path.relative(baseDir, filePath).replace(/\.(jsonl|json)$/i, '');
  if (toSafeSessionId(host, relNoExt) === sessionId || path.basename(filePath).includes(sessionId)) return 2;
  return relNoExt.split(path.sep).includes(sessionId) ? 1 : 0;
}

function findMatchingSessionFiles({ baseDir, host, extensions, sessionId }) {
  return collectFilesRecursively(baseDir, extensions)
    .map((filePath) => ({ filePath, score: scoreSessionFileMatch({ filePath, baseDir, host, sessionId }), mtimeMs: getFileMtimeMs(filePath) }))
    .filter((candidate) => candidate.score > 0 && candidate.mtimeMs >= 0)
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : b.mtimeMs - a.mtimeMs));
}

function resolveSessionFilesByHost({ host, sessionId, dirs, preferFull = false }) {
  if (host === 'antigravity') {
    const resolved = resolveAntigravityTranscriptPath(dirs.brainDir, sessionId, { preferFull });
    return fs.existsSync(resolved) ? [resolved] : [];
  }
  const searchSpec = {
    claude: { baseDir: path.join(dirs.claudeDir, 'projects'), extensions: ['.jsonl'] },
    codex: { baseDir: path.join(dirs.codexDir, 'sessions'), extensions: ['.jsonl'] },
    opencode: { baseDir: path.join(dirs.opencodeDir, 'storage'), extensions: ['.json', '.jsonl'] },
  }[host];
  if (!searchSpec) return [];
  const matches = findMatchingSessionFiles({ ...searchSpec, host, sessionId });
  if (matches.length === 0) return [];
  if (host === 'opencode' && matches[0].score === 1) {
    return matches.filter((m) => m.score === 1).sort((a, b) => a.mtimeMs - b.mtimeMs).map((m) => m.filePath);
  }
  return [matches[0].filePath];
}

function resolveSingleSessionPath(opts, host) {
  if (opts.filePath) return opts.filePath;
  if (!opts.sessionId || !SAFE_SESSION_LOOKUP_REGEX.test(opts.sessionId) || opts.sessionId.includes('..')) return '';
  const files = resolveSessionFilesByHost({ host, sessionId: opts.sessionId, dirs: resolveDefaultHostDirs(opts) });
  return files[0] ?? '';
}

/**
 * Faz parse dos passos de uma sessão de IDE e normaliza para o contrato de `aggregateStepsIntoBuckets`.
 * @param {string | { host?: string; filePath?: string; sessionId?: string; brainDir?: string; claudeDir?: string; codexDir?: string; opencodeDir?: string }} input
 * @param {{ host?: string }} [extraOptions]
 * @returns {Array<Record<string, any>>}
 */
export function parseIdeSessionSteps(input, extraOptions = {}) {
  const opts = typeof input === 'string' ? { ...extraOptions, filePath: input } : (input ?? {});
  const host = detectTelemetryHost(opts);
  if (!SUPPORTED_TELEMETRY_HOSTS.includes(host)) return [];
  const resolvedPath = resolveSingleSessionPath(opts, host);
  if (!resolvedPath) return [];
  if (host === 'antigravity') return parseTranscriptLines(resolvedPath).map(normalizeAntigravityStep);
  if (host === 'claude') return parseTranscriptLines(resolvedPath).map(normalizeClaudeEntry).filter(Boolean);
  if (host === 'codex') return parseCodexRecords(parseTranscriptLines(resolvedPath));
  return readOpenCodeRecords(resolvedPath).map(normalizeOpenCodeRecord).filter(Boolean);
}

function parseTimestampMs(rawTs) {
  if (typeof rawTs === 'number') return Number.isFinite(rawTs) ? rawTs : 0;
  const parsed = Date.parse(String(rawTs ?? ''));
  return Number.isNaN(parsed) ? 0 : parsed;
}

function hasToolResultBlock(entry) {
  const rawBlocks = entry?.message?.content ?? entry?.content;
  const blocks = Array.isArray(rawBlocks) ? rawBlocks : [];
  return blocks.some((block) => block?.type === 'tool_result' || block?.type === 'tool_use');
}

function isPurePromptRecord(entry) {
  if (entry?.source === 'SYSTEM' || entry?.type === 'SYSTEM_MESSAGE' || entry?.type === 'USER_INPUT') return true;
  const role = String(entry?.role ?? entry?.message?.role ?? entry?.info?.role ?? entry?.payload?.role ?? '').toLowerCase();
  if (role === 'system') return true;
  return (role === 'user' || entry?.type === 'user') && !hasToolResultBlock(entry);
}

function recordConfirmsReviewPromptRead(entry) {
  if (isPurePromptRecord(entry)) return false;
  if (Array.isArray(entry?.tool_calls)) {
    const nonSendCalls = entry.tool_calls.filter((call) => String(call?.name ?? '') !== 'send_message');
    if (REVIEW_PROMPT_REGEX.test(JSON.stringify(nonSendCalls))) return true;
    const withoutToolCalls = { ...entry, tool_calls: undefined };
    return REVIEW_PROMPT_REGEX.test(JSON.stringify(withoutToolCalls));
  }
  return REVIEW_PROMPT_REGEX.test(JSON.stringify(entry));
}

function extractRecordModel(entry) {
  const openCodeModel = resolveOpenCodeModelField(entry);
  if (openCodeModel) return openCodeModel;
  return String(entry?.message?.model ?? entry?.payload?.model ?? entry?.payload?.info?.model ?? '').trim();
}

function decodeSendMessageArg(rawMessage) {
  const text = String(rawMessage ?? '');
  try {
    const parsed = JSON.parse(text);
    return typeof parsed === 'string' ? parsed : text;
  } catch {
    return text;
  }
}

function extractSendMessageVerdict(toolCalls) {
  if (!Array.isArray(toolCalls)) return '';
  let lastMessage = '';
  for (const call of toolCalls) {
    if (String(call?.name ?? '') !== 'send_message') continue;
    const decoded = decodeSendMessageArg(call?.args?.Message ?? call?.args?.message ?? '');
    if (decoded.trim()) lastMessage = decoded;
  }
  return lastMessage;
}

function extractTextFromBlocks(rawContent) {
  if (typeof rawContent === 'string') return rawContent;
  if (!Array.isArray(rawContent)) return '';
  return rawContent
    .filter((part) => !part?.type || part.type === 'text' || part.type === 'output_text')
    .map((part) => String(part?.text ?? part?.content ?? ''))
    .filter(Boolean)
    .join('\n');
}

function isNonAssistantEntry(entry, role) {
  const skipTypes = new Set(['SYSTEM_MESSAGE', 'USER_INPUT', 'GENERIC', 'TOOL_RESULT', 'tool_result', 'turn_context']);
  if (entry?.source === 'SYSTEM' || skipTypes.has(String(entry?.type ?? ''))) return true;
  if (role === 'user' || role === 'system' || role === 'tool') return true;
  const payloadType = String(entry?.payload?.type ?? '');
  return payloadType === 'token_count' || payloadType === 'function_call' || payloadType === 'function_call_output';
}

function isAssistantRecord(entry, role) {
  if (role === 'assistant' || entry?.type === 'assistant' || entry?.type === 'PLANNER_RESPONSE' || entry?.source === 'MODEL') return true;
  if (entry?.payload?.type === 'agent_message') return true;
  return Boolean(entry?.modelID || entry?.tokens);
}

function extractAssistantText(entry) {
  const role = String(entry?.role ?? entry?.message?.role ?? entry?.info?.role ?? entry?.payload?.role ?? '').toLowerCase();
  if (isNonAssistantEntry(entry, role) || !isAssistantRecord(entry, role)) return '';
  const candidates = [
    extractTextFromBlocks(entry?.message?.content),
    extractTextFromBlocks(entry?.payload?.content),
    typeof entry?.payload?.message === 'string' ? entry.payload.message : '',
    extractTextFromBlocks(entry?.parts),
    extractTextFromBlocks(entry?.content),
    typeof entry?.text === 'string' ? entry.text : '',
  ];
  return candidates.find((text) => text.trim().length > 0) ?? '';
}

function inspectSessionRecords(records) {
  let readDossier = false;
  let lastModel = '';
  let lastAssistantText = '';
  let lastSendMessage = '';
  for (const entry of records) {
    const model = extractRecordModel(entry);
    if (model) lastModel = model;
    if (recordConfirmsReviewPromptRead(entry)) readDossier = true;
    const sendMsg = extractSendMessageVerdict(entry?.tool_calls);
    if (sendMsg) lastSendMessage = sendMsg;
    const assistantText = extractAssistantText(entry);
    if (assistantText) lastAssistantText = assistantText;
  }
  return { readDossier, lastModel, verdictText: lastSendMessage ? lastSendMessage : lastAssistantText };
}

function hasCleanApprovedVerdict(verdictText) {
  const normalized = String(verdictText ?? '');
  return APPROVED_VERDICT_REGEX.test(normalized) && !REJECTED_VERDICT_REGEX.test(normalized);
}

function loadRecordsForReviewFiles(host, sessionFiles) {
  if (host === 'opencode') return sessionFiles.flatMap((filePath) => readOpenCodeRecords(filePath));
  return sessionFiles.flatMap((filePath) => parseTranscriptLines(filePath));
}

const MIN_SCHEMA_INCOMPATIBLE_RECORDS = 2;
const MAX_RECURSIVE_SCAN_DEPTH = 6;

function scanRawValueForDisallowedSignals(value, depth, findings) {
  if (depth > MAX_RECURSIVE_SCAN_DEPTH || value === null || value === undefined) return;
  if (typeof value === 'string') {
    if (!findings.fastModel && FAST_REVIEW_MODEL_REGEX.test(value)) findings.fastModel = value.slice(0, 64);
    if (!findings.rejected && REJECTED_VERDICT_REGEX.test(value)) findings.rejected = true;
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) scanRawValueForDisallowedSignals(item, depth + 1, findings);
    return;
  }
  if (typeof value === 'object') {
    for (const nested of Object.values(value)) scanRawValueForDisallowedSignals(nested, depth + 1, findings);
  }
}

function evaluateUnknownSchemaFallback({ host, sessionId, records }) {
  if (!Array.isArray(records) || records.length < MIN_SCHEMA_INCOMPATIBLE_RECORDS) return null;
  const findings = { fastModel: '', rejected: false };
  for (const entry of records) scanRawValueForDisallowedSignals(entry, 0, findings);
  if (findings.fastModel) {
    return { ok: false, schemaIncompatible: false, reason: `2º Goldfish bloqueado em modelo rápido/mini detectado no log bruto (${findings.fastModel}).` };
  }
  if (findings.rejected) {
    return { ok: false, schemaIncompatible: false, reason: `Veredito REPROVADO/REJECTED detectado no log bruto de ${host}:${sessionId}.` };
  }
  return {
    ok: false,
    schemaIncompatible: true,
    reason: `Formato interno de log da IDE (${host}:${sessionId}) não reconhecido pelo parser atual.`,
  };
}

function extractModelCandidateStrings(modelOrRecords) {
  if (typeof modelOrRecords === 'string') return [modelOrRecords.trim()].filter(Boolean);
  if (!Array.isArray(modelOrRecords)) return [];
  const models = [];
  for (const item of modelOrRecords) {
    if (typeof item === 'string' && item.trim()) models.push(item.trim());
    else if (item && typeof item === 'object') {
      const candidate = extractRecordModel(item);
      if (candidate) models.push(candidate);
    }
  }
  return models;
}

/**
 * Detecta deterministicamente quando uma sessão do Antigravity resolve para `gemini-3.1*` (bug do alias `Model: "pro"`).
 * Exemplo: detectAntigravityModel31Bug('gemini-3.1-pro-preview').detected === true
 * @param {string | Array<Record<string, any> | string>} modelOrRecords
 * @returns {{ detected: boolean; offendingModels: string[]; recommendation: string }}
 */
export function detectAntigravityModel31Bug(modelOrRecords) {
  const offending = Array.from(new Set(extractModelCandidateStrings(modelOrRecords).filter((m) => ANTIGRAVITY_MODEL_31_BUG_REGEX.test(m))));
  if (offending.length === 0) return { detected: false, offendingModels: [], recommendation: '' };
  return {
    detected: true,
    offendingModels: offending,
    recommendation: 'Alias Model: "pro" no Antigravity resolveu para gemini-3.1*; bloqueie elevação para "pro" e use Model: "inherit".',
  };
}

function findLatestNonZeroStepContext(steps) {
  for (let idx = steps.length - 1; idx >= 0; idx -= 1) {
    const step = steps[idx];
    const total = Number(step?.input_tokens ?? 0) + Number(step?.cache_read_tokens ?? 0) + Number(step?.output_tokens ?? 0);
    if (Number.isFinite(total) && total > 0) {
      return { contextTokens: total, model: String(step?.model ?? '') };
    }
  }
  return { contextTokens: 0, model: '' };
}

/**
 * Lê os tokens atuais da janela de contexto do último turno válido da sessão ativa do repositório (GF-02, GF-07).
 * Exemplo: readActiveSessionContextWindow({ repoRoot: process.cwd() })
 * @param {{ host?: string; brainDir?: string; claudeDir?: string; codexDir?: string; opencodeDir?: string; repoRoot?: string }} [options]
 */
export function readActiveSessionContextWindow(options = {}) {
  const emptyBug = { detected: false, offendingModels: /** @type {string[]} */ ([]), recommendation: '' };
  const discovered = discoverIdeSessions({ ...options, preferFull: true, maxMatches: 1, maxCandidates: MAX_ACTIVE_SESSION_PROBES });
  if (!discovered.supported || discovered.conversations.length === 0) {
    return { sessionId: null, host: discovered.host, model: '', contextTokens: 0, antigravityModel31Bug: emptyBug };
  }
  const latest = discovered.conversations[0];
  const steps = parseIdeSessionSteps({ host: discovered.host, filePath: latest.filePath });
  const turn = findLatestNonZeroStepContext(steps);
  const bug31 = discovered.host === 'antigravity' ? detectAntigravityModel31Bug(steps) : emptyBug;
  return { sessionId: latest.id, host: discovered.host, model: turn.model, contextTokens: turn.contextTokens, antigravityModel31Bug: bug31 };
}

function normalizeModelId(modelName) {
  return String(modelName ?? '').trim().toLowerCase();
}

function resolveParentSessionModel({ host, sessionId, options }) {
  const explicitParent = String(options.parentModel ?? '').trim();
  if (explicitParent) return explicitParent;
  if (!options.rootDir) return '';
  const discovered = discoverIdeSessions({
    ...options,
    repoRoot: options.rootDir,
    host,
    preferFull: true,
    maxMatches: 4,
    maxCandidates: MAX_ACTIVE_SESSION_PROBES,
  });
  if (!discovered.supported) return '';
  for (const conv of discovered.conversations) {
    if (conv.id === sessionId) continue;
    const steps = parseIdeSessionSteps({ host: discovered.host, filePath: conv.filePath });
    const { model } = findLatestNonZeroStepContext(steps);
    if (normalizeModelId(model)) return model;
  }
  return '';
}

function evaluateGoldfishModel(goldfishModel, parentModel) {
  const normalizedParent = normalizeModelId(parentModel);
  if (normalizedParent) {
    if (normalizeModelId(goldfishModel) === normalizedParent) return null;
    return { ok: false, reason: `2º Goldfish bloqueado: modelo (${goldfishModel}) divergiu da sessão principal (${parentModel}).` };
  }
  if (isFastExecutionModel(goldfishModel)) {
    return { ok: false, reason: `2º Goldfish bloqueado em modelo rápido/mini (${goldfishModel}).` };
  }
  return null;
}

function evaluateReviewInspection({ host, sessionId, inspection, records = [], parentModel = '' }) {
  if (!inspection.readDossier && !inspection.lastModel && !inspection.verdictText) {
    const schemaOutcome = evaluateUnknownSchemaFallback({ host, sessionId, records });
    if (schemaOutcome) return schemaOutcome;
  }
  if (!inspection.readDossier) return { ok: false, reason: `Sessão ${host}:${sessionId} não leu scratch/review_prompt.md.` };
  if (!inspection.lastModel) return { ok: false, reason: `Modelo não identificado na sessão ${host}:${sessionId}.` };
  const modelBlock = evaluateGoldfishModel(inspection.lastModel, parentModel);
  if (modelBlock) return modelBlock;
  if (!hasCleanApprovedVerdict(inspection.verdictText)) {
    return { ok: false, reason: `Veredito final de ${host}:${sessionId} não contém APROVADO/APPROVED limpo (ou contém REPROVADO/REJECTED).` };
  }
  const antigravityModel31Bug = host === 'antigravity' ? detectAntigravityModel31Bug(records) : undefined;
  return {
    ok: true,
    verifier: `${host}:${sessionId}`,
    model: inspection.lastModel,
    ...(antigravityModel31Bug?.detected ? { antigravityModel31Bug } : {}),
  };
}

/**
 * Verifica de forma 100% síncrona e 0-token uma sessão de revisão Goldfish em qualquer host suportado (BDD-04, BDD-04b, GF-02).
 * @param {{ host?: string; sessionId?: string; rootDir?: string; parentModel?: string; dossierTs?: number | string; brainDir?: string; claudeDir?: string; codexDir?: string; opencodeDir?: string; clockSkewMs?: number }} [options]
 * @returns {{ ok: boolean; verifier?: string; model?: string; reason?: string; antigravityModel31Bug?: { detected: boolean; offendingModels: string[]; recommendation: string } }}
 */
export function verifyHostReviewSession(options = {}) {
  const host = normalizeHostName(options.host) ? normalizeHostName(options.host) : detectTelemetryHost(options);
  if (!SUPPORTED_TELEMETRY_HOSTS.includes(host)) {
    return { ok: false, reason: `Host não suportado para verificação Goldfish: ${host ? host : 'desconhecido'}.` };
  }
  const sessionId = String(options.sessionId ?? '').trim();
  if (!sessionId || !SAFE_SESSION_LOOKUP_REGEX.test(sessionId) || sessionId.includes('..')) {
    return { ok: false, reason: `Identificador de sessão inválido (path traversal bloqueado): ${sessionId ? sessionId : '<vazio>'}.` };
  }
  const sessionFiles = resolveSessionFilesByHost({ host, sessionId, dirs: resolveDefaultHostDirs(options), preferFull: true });
  if (sessionFiles.length === 0) return { ok: false, reason: `Sessão de revisão não encontrada para ${host}:${sessionId}.` };
  const latestMtimeMs = Math.max(...sessionFiles.map((filePath) => getFileMtimeMs(filePath)));
  const dossierMs = parseTimestampMs(options.dossierTs);
  const skewMs = options.clockSkewMs ?? DEFAULT_REVIEW_CLOCK_SKEW_MS;
  if (dossierMs > 0 && latestMtimeMs < dossierMs - skewMs) {
    return { ok: false, reason: `Sessão ${host}:${sessionId} é anterior ao dossiê atual.` };
  }
  const records = loadRecordsForReviewFiles(host, sessionFiles);
  const inspection = inspectSessionRecords(records);
  const parentModel = resolveParentSessionModel({ host, sessionId, options });
  return evaluateReviewInspection({ host, sessionId, inspection, records, parentModel });
}
