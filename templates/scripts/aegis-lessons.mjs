#!/usr/bin/env node
// @ts-check
/**
 * templates/scripts/aegis-lessons.mjs — Memória Aprendida Curada (Issue #26)
 *
 * Parse de `docs/LESSONS.md`, matcher glob seguro (CWE-22 / CWE-1333),
 * friction log resiliente em `<gitDir>/aegis-friction-log.jsonl`,
 * avaliação propose-only de candidatas e auditoria de lições obsoletas.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { resolveGitDir } from './aegis-runtime-core.mjs';

const DEFAULT_MATCH_LIMIT = 6;
const MAX_FRICTION_ENTRIES = 500;
const MAX_FRICTION_BYTES = 256 * 1024;
const MIN_REPEAT_SAME_ISSUE = 2;
const MIN_DISTINCT_ISSUES = 2;
const MIN_POST_VERIFIED_FAILURES = 2;
const MIN_DISTINCT_MODULES_FOR_RULE = 3;
const MAX_RULE_FILE_BYTES = 8 * 1024;
const MAX_RULES_TOTAL_BYTES = 22 * 1024;
const MAX_GLOB_LENGTH = 256;
const MAX_DOUBLE_STARS = 4;
const MAX_WALK_DEPTH = 10;
const MAX_WALK_FILES = 10000;
const GIT_MAX_BUFFER_BYTES = 32 * 1024 * 1024;
const SPECIFICITY_LITERAL_SEG = 100;
const SPECIFICITY_DOUBLE_STAR_PENALTY = 50;
const SPECIFICITY_SINGLE_STAR_PENALTY = 10;
const ISO_DATE_LEN = 10;

const TRANSIENT_ERROR_CODES = ['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE'];
const IGNORED_WALK_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next', 'coverage', '.venv', 'vendor']);
const LESSON_LINE_RE = /^-\s+\*\*\[([^\]]+)\]\*\*\s+`scope:\s*([^`]+)`\s*\|\s*`hits:\s*(\d+)`\s*\|\s*`verified:\s*([^`]+)`\s*[—–-]\s*(.+)$/;
const DRIVE_PREFIX_RE = /^[A-Za-z]:/;

/**
 * Normaliza caminho para formato POSIX relativo.
 * @param {string} rawPath
 * @returns {string}
 */
export function normalizePosixPath(rawPath) {
  return String(rawPath ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/+/g, '/')
    .replace(/\/$/, '');
}

/**
 * Valida se um scope glob é seguro contra CWE-22 (path traversal / absoluto).
 * @param {string} scope
 * @returns {boolean}
 */
export function isSafeScope(scope) {
  const raw = String(scope ?? '').trim();
  if (!raw || raw.includes('\0') || raw.length > MAX_GLOB_LENGTH) return false;
  const norm = raw.replace(/\\/g, '/');
  if (norm.startsWith('/') || norm.startsWith('~') || DRIVE_PREFIX_RE.test(norm)) return false;
  const segments = norm.split('/');
  return !segments.some((seg) => seg === '..');
}

const GLOBSTAR_SLASH_TOKEN = '__AEGIS_GLOBSTAR_SLASH__';
const GLOBSTAR_TOKEN = '__AEGIS_GLOBSTAR__';

function globToRegExp(scope) {
  if (!isSafeScope(scope)) return null;
  const collapsed = normalizePosixPath(scope).replace(/\*{3,}/g, '**');
  const doubleStars = collapsed.match(/\*\*/g) ?? [];
  if (doubleStars.length > MAX_DOUBLE_STARS) return null;
  const escaped = collapsed.replace(/[.+^${}()|[\]\\?]/g, '\\$&');
  const pattern = escaped
    .replace(/\*\*\//g, GLOBSTAR_SLASH_TOKEN)
    .replace(/\*\*/g, GLOBSTAR_TOKEN)
    .replace(/\*/g, '[^/]*')
    .replaceAll(GLOBSTAR_SLASH_TOKEN, '(?:.+/)?')
    .replaceAll(GLOBSTAR_TOKEN, '.*');
  return new RegExp(`^${pattern}$`);
}

/**
 * Testa se `filePath` casa com `scope` glob de forma segura (CWE-22 / CWE-1333).
 * @param {string} filePath
 * @param {string} scope
 * @returns {boolean}
 */
export function matchScopeGlob(filePath, scope) {
  const normFile = normalizePosixPath(filePath);
  if (!normFile || !isSafeScope(normFile)) return false;
  const regex = globToRegExp(scope);
  return regex ? regex.test(normFile) : false;
}

/**
 * Faz parse de `docs/LESSONS.md`. Retorna `[]` se o arquivo não existir.
 * @param {string} repoRoot
 * @returns {Array<{ id: string; scope: string; hits: number; verified: string; rule: string }>}
 */
export function parseLessonsFile(repoRoot) {
  const lessonsPath = path.join(repoRoot, 'docs', 'LESSONS.md');
  if (!fs.existsSync(lessonsPath)) return [];
  const content = fs.readFileSync(lessonsPath, 'utf8');
  const lessons = [];
  for (const line of content.split(/\r?\n/)) {
    const match = line.trim().match(LESSON_LINE_RE);
    if (!match) continue;
    const scope = match[2].trim();
    if (!isSafeScope(scope)) continue;
    lessons.push({
      id: match[1].trim(),
      scope: normalizePosixPath(scope),
      hits: Number.parseInt(match[3], 10),
      verified: match[4].trim(),
      rule: match[5].trim(),
    });
  }
  return lessons;
}

function computeScopeSpecificity(scope) {
  const segments = scope.split('/');
  const literalSegments = segments.filter((seg) => !seg.includes('*')).length;
  const doubleStars = (scope.match(/\*\*/g) ?? []).length;
  const singleStars = (scope.replace(/\*\*/g, '').match(/\*/g) ?? []).length;
  const literalChars = scope.replace(/\*/g, '').length;
  return (
    literalSegments * SPECIFICITY_LITERAL_SEG -
    doubleStars * SPECIFICITY_DOUBLE_STAR_PENALTY -
    singleStars * SPECIFICITY_SINGLE_STAR_PENALTY +
    literalChars
  );
}

/**
 * Retorna as lições que casam com `files`, ordenadas por especificidade e hits.
 * @param {string} repoRoot
 * @param {string[]} files
 * @param {{ limit?: number }} [options]
 */
export function matchLessonsForFiles(repoRoot, files, options = {}) {
  const targetFiles = Array.isArray(files) ? files.map(normalizePosixPath).filter(Boolean) : [];
  if (targetFiles.length === 0) return [];
  const limit = options.limit ?? DEFAULT_MATCH_LIMIT;
  const matched = parseLessonsFile(repoRoot).filter((lesson) =>
    targetFiles.some((file) => matchScopeGlob(file, lesson.scope)),
  );
  matched.sort((a, b) => {
    const specDiff = computeScopeSpecificity(b.scope) - computeScopeSpecificity(a.scope);
    if (specDiff !== 0) return specDiff;
    const hitsDiff = b.hits - a.hits;
    return hitsDiff !== 0 ? hitsDiff : a.id.localeCompare(b.id);
  });
  return matched.slice(0, limit);
}

function isTransientFriction(event) {
  const combined = `${event.code ?? ''} ${event.signature ?? ''} ${event.message ?? ''}`;
  if (TRANSIENT_ERROR_CODES.some((code) => combined.includes(code))) return true;
  const isSyntax = event.errorType === 'SyntaxError' || event.signature === 'SyntaxError';
  return isSyntax && !event.recurring;
}

function resolveFrictionLogPath(repoRoot) {
  return path.join(resolveGitDir(repoRoot), 'aegis-friction-log.jsonl');
}

function trimFrictionLines(lines) {
  const kept = lines.slice(-MAX_FRICTION_ENTRIES);
  while (kept.length > 1 && Buffer.byteLength(`${kept.join('\n')}\n`, 'utf8') > MAX_FRICTION_BYTES) {
    kept.shift();
  }
  return kept;
}

/**
 * Registra evento de fricção em `<gitDir>/aegis-friction-log.jsonl` com filtro anti-ruído e cap.
 * @param {string} repoRoot
 * @param {Record<string, any>} event
 */
export function recordFrictionEvent(repoRoot, event) {
  if (!event || isTransientFriction(event)) {
    return { recorded: false, reason: 'transient_ignored' };
  }
  const logPath = resolveFrictionLogPath(repoRoot);
  const entry = {
    timestamp: event.timestamp ?? new Date().toISOString(),
    issueId: String(event.issueId ?? ''),
    signature: String(event.signature ?? ''),
    files: Array.isArray(event.files) ? event.files.map(normalizePosixPath).filter(Boolean) : [],
    phase: String(event.phase ?? ''),
    message: String(event.message ?? ''),
  };
  const existing = fs.existsSync(logPath)
    ? fs.readFileSync(logPath, 'utf8').split(/\r?\n/).filter((line) => line.trim().length > 0)
    : [];
  const nextLines = trimFrictionLines([...existing, JSON.stringify(entry)]);
  fs.writeFileSync(logPath, `${nextLines.join('\n')}\n`, 'utf8');
  return { recorded: true, entry, logPath };
}

/**
 * Lê eventos válidos do friction log, ignorando silenciosamente linhas JSON malformadas.
 * @param {string} repoRoot
 * @returns {Array<Record<string, any>>}
 */
export function readFrictionEvents(repoRoot) {
  const logPath = resolveFrictionLogPath(repoRoot);
  if (!fs.existsSync(logPath)) return [];
  const events = [];
  for (const line of fs.readFileSync(logPath, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object') events.push(parsed);
    } catch (err) {
      if (process.env.AEGIS_DEBUG === '1') {
        process.stderr.write(`${JSON.stringify({ event: 'friction_line_skipped', error: String(err) })}\n`);
      }
    }
  }
  return events;
}

function checkRulesBudget(repoRoot, additionalBytes) {
  const rulesDir = path.join(repoRoot, '.agents', 'rules');
  if (!fs.existsSync(rulesDir)) return additionalBytes <= MAX_RULE_FILE_BYTES && additionalBytes < MAX_RULES_TOTAL_BYTES;
  let totalBytes = 0;
  let targetFileBytes = 0;
  for (const entry of fs.readdirSync(rulesDir)) {
    if (!entry.endsWith('.md')) continue;
    const size = fs.statSync(path.join(rulesDir, entry)).size;
    totalBytes += size;
    if (entry === 'project-lessons.md') targetFileBytes = size;
  }
  return targetFileBytes + additionalBytes <= MAX_RULE_FILE_BYTES && totalBytes + additionalBytes < MAX_RULES_TOTAL_BYTES;
}

function hasPostVerifiedRecurrence(lessons, events, targetFiles) {
  for (const lesson of lessons) {
    if (!targetFiles.some((file) => matchScopeGlob(file, lesson.scope))) continue;
    const postFailures = events.filter((ev) => {
      const evDate = String(ev.timestamp ?? '').slice(0, ISO_DATE_LEN);
      const evFiles = Array.isArray(ev.files) ? ev.files : [];
      return evDate > lesson.verified && evFiles.some((f) => matchScopeGlob(f, lesson.scope));
    });
    if (postFailures.length >= MIN_POST_VERIFIED_FAILURES) return true;
  }
  return false;
}

function collectDistinctModules(events, targetFiles) {
  const modules = new Set();
  const addDir = (filePath) => {
    const dir = path.posix.dirname(normalizePosixPath(filePath));
    if (dir && dir !== '.') modules.add(dir);
  };
  targetFiles.forEach(addDir);
  for (const ev of events) {
    const evFiles = Array.isArray(ev.files) ? ev.files : [];
    evFiles.forEach(addDir);
  }
  return modules.size;
}

function buildProposedLine(lessons, context, hits) {
  const nextId = `L-${String(lessons.length + 1).padStart(2, '0')}`;
  const files = Array.isArray(context.files) ? context.files.map(normalizePosixPath).filter(Boolean) : [];
  const defaultScope = files.length > 0 ? `${path.posix.dirname(files[0])}/**` : '**';
  const scope = normalizePosixPath(context.scope ?? defaultScope).replace(/^\.\//, '');
  const verified = new Date().toISOString().slice(0, ISO_DATE_LEN);
  const rule = String(context.summary ?? context.signature ?? 'Documentar causa raiz e invariante preventiva.').trim();
  return `- **[${nextId}]** \`scope: ${scope}\` | \`hits: ${hits}\` | \`verified: ${verified}\` — ${rule}`;
}

function resolveCandidateDestination(repoRoot, relatedEvents, proposedLine) {
  const targetFiles = relatedEvents.targetFiles;
  if (hasPostVerifiedRecurrence(relatedEvents.lessons, relatedEvents.events, targetFiles)) {
    return 'deterministic-gate';
  }
  const moduleCount = collectDistinctModules(relatedEvents.matchingEvents, targetFiles);
  const extraBytes = Buffer.byteLength(`${proposedLine}\n`, 'utf8');
  if (moduleCount >= MIN_DISTINCT_MODULES_FOR_RULE && checkRulesBudget(repoRoot, extraBytes)) {
    return '.agents/rules/project-lessons.md';
  }
  return 'docs/LESSONS.md';
}

function resolveCandidateReason(sameIssueCount, distinctIssues) {
  if (sameIssueCount >= MIN_REPEAT_SAME_ISSUE) return 'repeated_same_issue';
  if (distinctIssues >= MIN_DISTINCT_ISSUES) return 'cross_issue_recurrence';
  return 'high_complexity_or_escalation';
}

/**
 * Avalia de forma propose-only se o contexto justifica propor uma lição aprendida.
 * @param {string} repoRoot
 * @param {Record<string, any>} [context]
 */
export function evaluateLessonCandidate(repoRoot, context = {}) {
  const events = readFrictionEvents(repoRoot);
  const lessons = parseLessonsFile(repoRoot);
  const targetFiles = Array.isArray(context.files) ? context.files.map(normalizePosixPath).filter(Boolean) : [];
  const sig = String(context.signature ?? '');
  const issueId = String(context.issueId ?? '');
  const matchingEvents = events.filter((ev) => (sig && ev.signature === sig) || (Array.isArray(ev.files) && ev.files.some((f) => targetFiles.includes(f))));
  const sameIssueCount = issueId ? matchingEvents.filter((ev) => ev.issueId === issueId).length : 0;
  const distinctIssues = new Set(matchingEvents.map((ev) => ev.issueId).filter(Boolean)).size;
  const isComplex = Boolean(context.highComplexity) || Boolean(context.modelEscalated);
  if (sameIssueCount < MIN_REPEAT_SAME_ISSUE && distinctIssues < MIN_DISTINCT_ISSUES && !isComplex) {
    return { lessonCandidate: false, recommendedDestination: null, reason: 'threshold_not_met', proposedLine: '', plainExplanation: 'Fricção abaixo do limiar de recorrência ou complexidade.' };
  }
  const proposedLine = buildProposedLine(lessons, context, Math.max(sameIssueCount, distinctIssues, 1));
  const recommendedDestination = resolveCandidateDestination(repoRoot, { lessons, events, matchingEvents, targetFiles }, proposedLine);
  const reason = resolveCandidateReason(sameIssueCount, distinctIssues);
  return { lessonCandidate: true, recommendedDestination, reason, proposedLine, plainExplanation: `Candidata proposta (${reason}) para ${recommendedDestination} em modo propose-only.` };
}

function walkRepoFiles(dirPath, rootPath, state) {
  if (state.depth > MAX_WALK_DEPTH || state.files.length >= MAX_WALK_FILES) return;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (state.files.length >= MAX_WALK_FILES) break;
    if (entry.isDirectory()) {
      if (IGNORED_WALK_DIRS.has(entry.name)) continue;
      walkRepoFiles(path.join(dirPath, entry.name), rootPath, { files: state.files, depth: state.depth + 1 });
    } else if (entry.isFile()) {
      state.files.push(normalizePosixPath(path.relative(rootPath, path.join(dirPath, entry.name))));
    }
  }
}

function listRepoFiles(repoRoot) {
  try {
    const out = execFileSync('git', ['ls-files'], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: GIT_MAX_BUFFER_BYTES,
    });
    return out.split(/\r?\n/).map(normalizePosixPath).filter(Boolean);
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'git_ls_files_fallback', error: String(err) })}\n`);
    }
    const state = { files: [], depth: 0 };
    walkRepoFiles(repoRoot, repoRoot, state);
    return state.files;
  }
}

/**
 * Audita `docs/LESSONS.md` e reporta lições cujo `scope` não casa com nenhum arquivo do repo.
 * @param {string} repoRoot
 */
export function auditStaleLessons(repoRoot) {
  const lessons = parseLessonsFile(repoRoot);
  if (lessons.length === 0) return { ok: true, stale: [] };
  const repoFiles = listRepoFiles(repoRoot);
  const stale = lessons
    .filter((lesson) => !repoFiles.some((file) => matchScopeGlob(file, lesson.scope)))
    .map((lesson) => ({
      id: lesson.id,
      scope: lesson.scope,
      message: `STALE_LESSON: ${lesson.id} (${lesson.scope}) não casa com nenhum arquivo do repositório.`,
    }));
  return { ok: stale.length === 0, stale };
}

/**
 * Formata lista de lições casadas em seção Markdown enxuta para dossiês.
 * @param {Array<{ id: string; scope: string; hits: number; verified: string; rule: string }>} lessons
 * @returns {string}
 */
export function formatMatchedLessonsSection(lessons) {
  if (!Array.isArray(lessons) || lessons.length === 0) return '';
  const lines = lessons.map((l) => `- **[${l.id}]** \`${l.scope}\` (hits: ${l.hits}) — ${l.rule}`);
  return `### 📚 Lições Aplicáveis (docs/LESSONS.md)\n${lines.join('\n')}`;
}
