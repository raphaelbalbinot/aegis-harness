#!/usr/bin/env node
// @ts-check
/**
 * templates/scripts/aegis-code-slices.mjs — Leitura Cirúrgica de Slices & Snapshot Ultraleve de Sessão
 *
 * Implementa leitura determinística de trechos de código (`--slices`) com proteção CWE-22
 * (`realpathSync` + denylist de segredos) e orçamento em bytes, além de snapshot de sessão
 * (`--snapshot`) 100% em memória e fail-open (zero arquivos gravados em disco).
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { POLYGLOT_IGNORED_DIRS } from './blast-radius-polyglot.mjs';

export const DEFAULT_SLICES_MAX_BYTES = 12288;
export const DEFAULT_SLICES_CONTEXT_LINES = 2;
export const DEFAULT_SNAPSHOT_MAX_BYTES = 1536;

const GIT_TIMEOUT_MS = 2000;
const TREE_MAX_DEPTH = 2;
const TREE_MAX_ENTRIES = 24;
const STATUS_MAX_SAMPLE = 5;
const SCRIPTS_MAX_COUNT = 8;

const ALLOWED_ENV_BASENAMES = new Set(['.env.example', '.env.sample', '.env.template']);
const SENSITIVE_EXTENSIONS = new Set(['.pem', '.key']);
const RANGE_SPEC_RE = /^(.+):(-?\d+)-(-?\d+)$/;
const SYMBOL_SPEC_RE = /^(.+)#([A-Za-z0-9_$]+)$/;

function isSensitiveRelPath(relPosixPath) {
  const normalized = String(relPosixPath ?? '').replace(/\\/g, '/');
  const segments = normalized.split('/').filter(Boolean);
  if (segments.some((seg) => seg.toLowerCase() === '.git')) return true;
  const base = (segments[segments.length - 1] ?? '').toLowerCase();
  if (!base) return false;
  if ((base === '.env' || base.startsWith('.env.')) && !ALLOWED_ENV_BASENAMES.has(base)) {
    return true;
  }
  const ext = path.extname(base).toLowerCase();
  return SENSITIVE_EXTENSIONS.has(ext);
}

function isStrictlyInsideRoot(realRoot, candidatePath) {
  const rel = path.relative(realRoot, candidatePath);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function resolveSafeTargetPath(realRoot, rawFile) {
  const requestedPosix = String(rawFile ?? '').replace(/\\/g, '/').trim();
  if (!requestedPosix) return { error: 'INVALID_RANGE' };
  const absCandidate = path.resolve(realRoot, requestedPosix);
  if (!isStrictlyInsideRoot(realRoot, absCandidate)) {
    return { error: 'PATH_OUTSIDE_ROOT' };
  }
  if (isSensitiveRelPath(requestedPosix)) {
    return { error: 'SENSITIVE_PATH_BLOCKED' };
  }
  if (!fs.existsSync(absCandidate)) {
    return { error: 'FILE_NOT_FOUND' };
  }
  let realTarget;
  try {
    realTarget = fs.realpathSync(absCandidate);
  } catch {
    return { error: 'FILE_NOT_FOUND' };
  }
  if (!isStrictlyInsideRoot(realRoot, realTarget)) {
    return { error: 'PATH_OUTSIDE_ROOT' };
  }
  const relPosix = path.relative(realRoot, realTarget).replace(/\\/g, '/');
  if (isSensitiveRelPath(relPosix)) {
    return { error: 'SENSITIVE_PATH_BLOCKED' };
  }
  return { realTarget, relPosix };
}

function parseSliceSpec(rawSpec) {
  const spec = String(rawSpec ?? '').trim();
  const rangeMatch = spec.match(RANGE_SPEC_RE);
  if (rangeMatch) {
    const startLine = Number.parseInt(rangeMatch[2], 10);
    const endLine = Number.parseInt(rangeMatch[3], 10);
    if (!Number.isInteger(startLine) || !Number.isInteger(endLine) || startLine < 1 || endLine < startLine) {
      return { kind: 'invalid', spec, file: rangeMatch[1], error: 'INVALID_RANGE' };
    }
    return { kind: 'range', spec, file: rangeMatch[1], startLine, endLine };
  }
  const symMatch = spec.match(SYMBOL_SPEC_RE);
  if (symMatch) {
    return { kind: 'symbol', spec, file: symMatch[1], symbol: symMatch[2] };
  }
  return { kind: 'invalid', spec, file: spec, error: 'INVALID_RANGE' };
}

function truncateUtf8Bytes(text, maxBytes) {
  if (maxBytes <= 0) return { text: '', truncated: true };
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return { text, truncated: false };
  const suffix = '\n...[truncated]';
  const suffixBytes = Buffer.byteLength(suffix, 'utf8');
  const budget = Math.max(0, maxBytes - suffixBytes);
  const sliced = Buffer.from(text, 'utf8').subarray(0, budget).toString('utf8');
  return { text: `${sliced}${suffix}`, truncated: true };
}

function formatNumberedLines(lines, startLine, endLine) {
  const clampedStart = Math.max(1, Math.min(lines.length, startLine));
  const clampedEnd = Math.max(clampedStart, Math.min(lines.length, endLine));
  /** @type {string[]} */
  const out = [];
  for (let lineNum = clampedStart; lineNum <= clampedEnd; lineNum += 1) {
    out.push(`${lineNum}: ${lines[lineNum - 1] ?? ''}`);
  }
  return { content: out.join('\n'), startLine: clampedStart, endLine: clampedEnd };
}

function resolveSymbolRange({ codeMap, relPosix, symbolName, lines, contextLines }) {
  const exportsList = codeMap?.files?.[relPosix]?.exports ?? [];
  const hit = exportsList.find((sym) => sym.name === symbolName);
  if (hit) {
    return {
      startLine: Math.max(1, hit.startLine - contextLines),
      endLine: Math.min(lines.length, hit.endLine + contextLines),
    };
  }
  const declRe = new RegExp(`\\b(?:function|class|const|let|var|def|func|type|interface|enum)\\s+${symbolName}\\b`);
  const lineIdx = lines.findIndex((line) => declRe.test(line));
  if (lineIdx < 0) return null;
  const lineNum = lineIdx + 1;
  return {
    startLine: Math.max(1, lineNum - contextLines),
    endLine: Math.min(lines.length, lineNum + contextLines),
  };
}

function makeSliceError({ spec, file, error, symbol = '' }) {
  return { spec, file, startLine: 0, endLine: 0, ...(symbol ? { symbol } : {}), content: '', error };
}

function buildValidSliceResult({ parsed, relPosix, formatted, budgeted }) {
  return {
    bytes: Buffer.byteLength(budgeted.text, 'utf8'),
    truncated: budgeted.truncated,
    slice: {
      spec: parsed.spec,
      file: relPosix,
      startLine: formatted.startLine,
      endLine: formatted.endLine,
      ...(parsed.kind === 'symbol' ? { symbol: parsed.symbol } : {}),
      content: budgeted.text,
      ...(budgeted.truncated ? { truncated: true } : {}),
    },
  };
}

function resolveSliceLineBounds({ parsed, resolved, lines, ctx }) {
  if (parsed.kind === 'range') return { startLine: parsed.startLine, endLine: parsed.endLine };
  return resolveSymbolRange({
    codeMap: ctx.getCodeMap(),
    relPosix: resolved.relPosix,
    symbolName: parsed.symbol,
    lines,
    contextLines: ctx.contextLines,
  });
}

function readSingleSlice(rawSpec, ctx) {
  const parsed = parseSliceSpec(rawSpec);
  if (parsed.kind === 'invalid') {
    return { slice: makeSliceError({ spec: parsed.spec, file: parsed.file, error: parsed.error }), bytes: 0, truncated: false };
  }
  const resolved = resolveSafeTargetPath(ctx.realRoot, parsed.file);
  if (resolved.error || !resolved.realTarget || !resolved.relPosix) {
    return { slice: makeSliceError({ spec: parsed.spec, file: parsed.file, error: resolved.error }), bytes: 0, truncated: false };
  }
  const lines = fs.readFileSync(resolved.realTarget, 'utf8').split(/\r?\n/);
  const bounds = resolveSliceLineBounds({ parsed, resolved, lines, ctx });
  if (!bounds) {
    return { slice: makeSliceError({ spec: parsed.spec, file: resolved.relPosix, error: 'SYMBOL_NOT_FOUND', symbol: parsed.symbol }), bytes: 0, truncated: false };
  }
  const formatted = formatNumberedLines(lines, bounds.startLine, bounds.endLine);
  const budgeted = truncateUtf8Bytes(formatted.content, ctx.remainingBytes);
  return buildValidSliceResult({ parsed, relPosix: resolved.relPosix, formatted, budgeted });
}

/**
 * Lê múltiplos trechos cirúrgicos de código por intervalo de linhas (`arquivo:inicio-fim`)
 * ou símbolo (`arquivo#simbolo`) com proteção CWE-22 e orçamento determinístico de bytes.
 * @param {string} repoRoot
 * @param {string[] | string} specsInput
 * @param {{ maxBytes?: number; contextLines?: number; syncCodeMapIndex?: (root: string) => { files?: Record<string, { exports?: Array<{ name: string; startLine: number; endLine: number }> }> }; codeMap?: { files?: Record<string, { exports?: Array<{ name: string; startLine: number; endLine: number }> }> } }} [options]
 */
export function readCodeSlices(repoRoot, specsInput, options = {}) {
  const maxBytes = Math.max(1, options.maxBytes ?? DEFAULT_SLICES_MAX_BYTES);
  const contextLines = Math.max(0, options.contextLines ?? DEFAULT_SLICES_CONTEXT_LINES);
  const rawList = Array.isArray(specsInput) ? specsInput : String(specsInput ?? '').split(',');
  const specs = rawList.map((s) => String(s ?? '').trim()).filter(Boolean);
  const realRoot = fs.realpathSync(path.resolve(repoRoot));

  let cachedIndex = options.codeMap ?? null;
  const getCodeMap = () => {
    if (!cachedIndex && typeof options.syncCodeMapIndex === 'function') {
      cachedIndex = options.syncCodeMapIndex(realRoot);
    }
    return cachedIndex;
  };

  let totalBytes = 0;
  let truncated = false;
  /** @type {Array<Record<string, unknown>>} */
  const slices = [];

  for (const rawSpec of specs) {
    const remainingBytes = Math.max(0, maxBytes - totalBytes);
    const result = readSingleSlice(rawSpec, { realRoot, contextLines, remainingBytes, getCodeMap });
    totalBytes += result.bytes;
    if (result.truncated) truncated = true;
    slices.push(result.slice);
  }

  return { ok: slices.every((item) => !item.error), totalBytes, truncated, slices };
}

function runGitSafe(repoRoot, args) {
  try {
    return execFileSync('git', args, {
      cwd: repoRoot,
      timeout: GIT_TIMEOUT_MS,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
    }).trim();
  } catch {
    return null;
  }
}

function collectShallowTree(dirPath, depth, maxEntries) {
  if (depth > TREE_MAX_DEPTH || maxEntries <= 0) return [];
  let dirents;
  try {
    dirents = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
  const sorted = [...dirents].sort((a, b) => a.name.localeCompare(b.name));
  const indent = '  '.repeat(depth - 1);
  /** @type {string[]} */
  const collected = [];
  for (const entry of sorted) {
    if (collected.length >= maxEntries) break;
    if (POLYGLOT_IGNORED_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
    const isDir = entry.isDirectory();
    collected.push(`${indent}${entry.name}${isDir ? '/' : ''}`);
    if (isDir && depth < TREE_MAX_DEPTH) {
      const children = collectShallowTree(path.join(dirPath, entry.name), depth + 1, maxEntries - collected.length);
      collected.push(...children);
    }
  }
  return collected;
}

function readPackageScriptsSafe(repoRoot) {
  const pkgPath = path.join(repoRoot, 'package.json');
  if (!fs.existsSync(pkgPath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (!parsed || typeof parsed.scripts !== 'object' || !parsed.scripts) return [];
    return Object.keys(parsed.scripts).slice(0, SCRIPTS_MAX_COUNT);
  } catch {
    return [];
  }
}

function readActivePlanSummarySafe(repoRoot) {
  const plansPath = path.join(repoRoot, '.git', 'active-plans.json');
  if (!fs.existsSync(plansPath)) return '';
  try {
    const parsed = JSON.parse(fs.readFileSync(plansPath, 'utf8'));
    const keys = parsed && typeof parsed === 'object' ? Object.keys(parsed) : [];
    return keys.length > 0 ? keys.slice(0, 3).join(', ') : '';
  } catch {
    return '';
  }
}

function formatGitStatusSummary(rawStatus) {
  if (rawStatus === null) return 'unavailable';
  if (!rawStatus) return 'clean';
  const statusLines = rawStatus.split(/\r?\n/).filter(Boolean);
  if (statusLines.length === 0) return 'clean';
  const sample = statusLines.slice(0, STATUS_MAX_SAMPLE).map((line) => line.trim()).join(', ');
  return `${statusLines.length} changed (${sample})`;
}

function formatSnapshotMarkdown({ branch, statusSummary, scripts, activePlan, treeEntries }) {
  const sections = [
    '# Session Snapshot',
    `- **Branch:** \`${branch}\``,
    `- **Status:** ${statusSummary}`,
  ];
  if (scripts.length > 0) sections.push(`- **Scripts:** ${scripts.join(', ')}`);
  if (activePlan) sections.push(`- **Active Plan:** ${activePlan}`);
  if (treeEntries.length > 0) {
    sections.push('- **Tree (depth 2):**', ...treeEntries.map((line) => `  - ${line}`));
  }
  return sections.join('\n');
}

/**
 * Gera um snapshot ultraleve da sessão em Markdown compacto (<= 1536 bytes por padrão),
 * 100% em memória e fail-open (nunca lança exceção fatal nem grava arquivos em disco).
 * @param {string} repoRoot
 * @param {{ maxBytes?: number }} [options]
 */
export function buildSessionSnapshot(repoRoot, options = {}) {
  const maxBytes = Math.max(64, options.maxBytes ?? DEFAULT_SNAPSHOT_MAX_BYTES);
  const absRoot = path.resolve(repoRoot ?? process.cwd());
  const branch = runGitSafe(absRoot, ['rev-parse', '--abbrev-ref', 'HEAD']) ?? 'no-git';
  const statusSummary = formatGitStatusSummary(runGitSafe(absRoot, ['status', '--porcelain']));
  const rawMarkdown = formatSnapshotMarkdown({
    branch,
    statusSummary,
    scripts: readPackageScriptsSafe(absRoot),
    activePlan: readActivePlanSummarySafe(absRoot),
    treeEntries: collectShallowTree(absRoot, 1, TREE_MAX_ENTRIES),
  });
  const budgeted = truncateUtf8Bytes(rawMarkdown, maxBytes);
  return {
    ok: true,
    branch,
    statusSummary,
    bytes: Buffer.byteLength(budgeted.text, 'utf8'),
    truncated: budgeted.truncated,
    markdown: budgeted.text,
  };
}

/**
 * Formata o resultado de `readCodeSlices` para saída legível em terminal.
 * @param {ReturnType<typeof readCodeSlices>} payload
 */
export function formatSlicesHumanReadable(payload) {
  /** @type {string[]} */
  const out = [];
  for (const slice of payload.slices) {
    if (slice.error) {
      out.push(`### ${slice.spec} [ERROR: ${slice.error}]`);
      continue;
    }
    const label = slice.symbol ? `${slice.file}#${slice.symbol} (L${slice.startLine}-L${slice.endLine})` : `${slice.file}:${slice.startLine}-${slice.endLine}`;
    out.push(`### ${label}${slice.truncated ? ' [TRUNCATED]' : ''}`, String(slice.content ?? ''));
  }
  return out.join('\n');
}
