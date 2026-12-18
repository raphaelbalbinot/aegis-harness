#!/usr/bin/env node
// @ts-check
/**
 * templates/scripts/aegis-code-map.mjs — Índice Incremental Determinístico (`Code Map`) Zero-Deps
 *
 * Implementa Sync-on-Read em 2 níveis (`HEAD` delta via `git diff --name-status -z` + working tree
 * via `listPorcelainEntries`, comparação `(mtimeMs, size)` + confirmação `SHA-256` e `dirtyPaths`),
 * derivação de `imports` resolvidos e `importedBy` em memória (zero consumidores fantasmas),
 * limiar adaptativo transparente (`< 30` arquivos em modo efêmero) e ranking `--discover`/`--skeleton`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  listPorcelainEntries,
  readHeadShaOrUnborn,
  readJsonSafe,
  resolveGitDir,
  writeJsonAtomic,
} from './aegis-runtime-core.mjs';
import * as topology from './aegis-project-topology.mjs';
import {
  POLYGLOT_IGNORED_DIRS,
  POLYGLOT_SCAN_EXTENSIONS,
  extractPolyglotSymbols,
  isPolyglotTestFile,
} from './blast-radius-polyglot.mjs';

export const CODE_MAP_SCHEMA_VERSION = 1;
export const CODE_MAP_PARSER_VERSION = '1.0.0';
export const CODE_MAP_MIN_FILES = 30;
export const CODE_MAP_DEFAULT_LIMIT = 12;
export const CODE_MAP_MAX_LIMIT = 100;

const BYTES_PER_KB = 1024;
const MAX_SOURCE_FILE_BYTES = BYTES_PER_KB * BYTES_PER_KB;
const GIT_MAX_BUFFER = 64 * BYTES_PER_KB * BYTES_PER_KB;
const MAX_SIGNATURE_LENGTH = 160;
const MAX_BLOCK_SCAN_LINES = 400;
const MAX_HEADER_LOOKAHEAD_LINES = 3;
const MIN_QUERY_TOKEN_LEN = 3;
const FALLBACK_QUERY_TOKEN_LEN = 2;
const SCORE_PATH_MATCH = 3;
const SCORE_EXACT_EXPORT_MATCH = 4;
const SCORE_PARTIAL_EXPORT_MATCH = 2;
const SCORE_GRAPH_NEIGHBOR_BONUS = 1;
const MAX_GRAPH_NEIGHBOR_BONUS = 4;
const HEX_RADIX_SHA_RE = /^[0-9a-f]{40,64}$/;

const JS_TS_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
export const CODE_MAP_SCAN_EXTENSIONS = new Set([
  ...POLYGLOT_SCAN_EXTENSIONS.filter((ext) => ext !== '.md'),
  '.mts',
  '.cts',
]);

const DIRECT_JS_EXPORT_RE = /^\s*export\s+(?:default\s+)?(?:async\s+)?(function|const|let|interface|type|class|enum)\s+([A-Za-z0-9_$]+)/;
const JS_IMPORT_SPEC_RE = /(?:import\s+(?:[\s\S]*?from\s+)?|export\s+(?:[\s\S]*?from\s+)|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g;
const PY_FROM_IMPORT_RE = /^\s*from\s+(\.*[A-Za-z0-9_.]*)\s+import\s+/gm;
const PY_PLAIN_IMPORT_RE = /^\s*import\s+([A-Za-z0-9_.,\s]+)/gm;

function logDebug(event, details) {
  if (process.env.AEGIS_DEBUG === '1') {
    process.stderr.write(`${JSON.stringify({ event, ...details })}\n`);
  }
}

function inspectEligibleFile(fullPath) {
  try {
    const stat = fs.lstatSync(fullPath);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_SOURCE_FILE_BYTES) return null;
    return { absPath: fullPath, mtimeMs: Math.trunc(stat.mtimeMs), size: stat.size };
  } catch (err) {
    logDebug('code_map_stat_skip', { fullPath, error: String(err) });
    return null;
  }
}

function isSupportedRelPath(normRel) {
  if (!normRel) return false;
  if (normRel.split('/').some((seg) => POLYGLOT_IGNORED_DIRS.has(seg))) return false;
  return CODE_MAP_SCAN_EXTENSIONS.has(path.extname(normRel).toLowerCase());
}

function listEligibleFilesViaGit(repoRoot) {
  if (!fs.existsSync(path.join(repoRoot, '.git'))) return null;
  try {
    const raw = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
      maxBuffer: GIT_MAX_BUFFER,
    });
    /** @type {Map<string, { absPath: string; mtimeMs: number; size: number }>} */
    const map = new Map();
    for (const rel of raw.split('\0')) {
      const norm = rel.replace(/\\/g, '/');
      if (!isSupportedRelPath(norm)) continue;
      const meta = inspectEligibleFile(path.join(repoRoot, norm));
      if (meta) map.set(norm, meta);
    }
    return map;
  } catch (err) {
    logDebug('code_map_git_ls_fallback', { repoRoot, error: String(err) });
    return null;
  }
}

function walkEligibleFiles(dirPath, repoRoot, outMap) {
  if (!fs.existsSync(dirPath)) return;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (POLYGLOT_IGNORED_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      walkEligibleFiles(fullPath, repoRoot, outMap);
    } else if (entry.isFile()) {
      const norm = path.relative(repoRoot, fullPath).replace(/\\/g, '/');
      if (!isSupportedRelPath(norm)) continue;
      const meta = inspectEligibleFile(fullPath);
      if (meta) outMap.set(norm, meta);
    }
  }
}

function collectEligibleFileMap(repoRoot) {
  const viaGit = listEligibleFilesViaGit(repoRoot);
  if (viaGit) return viaGit;
  /** @type {Map<string, { absPath: string; mtimeMs: number; size: number }>} */
  const walked = new Map();
  walkEligibleFiles(repoRoot, repoRoot, walked);
  return walked;
}

function readCodeMapCacheSafe(cachePath) {
  if (!cachePath || !fs.existsSync(cachePath)) return null;
  try {
    const stat = fs.lstatSync(cachePath);
    if (stat.isSymbolicLink() || !stat.isFile()) return null;
  } catch (err) {
    logDebug('code_map_cache_stat_skip', { cachePath, error: String(err) });
    return null;
  }
  const parsed = readJsonSafe(cachePath, null);
  if (!parsed || typeof parsed !== 'object') return null;
  if (parsed.schemaVersion !== CODE_MAP_SCHEMA_VERSION) return null;
  if (parsed.parserVersion !== CODE_MAP_PARSER_VERSION) return null;
  if (!parsed.files || typeof parsed.files !== 'object' || Array.isArray(parsed.files)) return null;
  return parsed;
}

function parseNameStatusZ(rawOutput) {
  const parts = rawOutput.split('\0');
  const deleted = new Set();
  const changed = new Set();
  for (let idx = 0; idx < parts.length; idx += 1) {
    const status = parts[idx];
    if (!status) continue;
    const code = status[0];
    if (code === 'R' || code === 'C') {
      const oldPath = (parts[idx + 1] ?? '').replace(/\\/g, '/');
      const newPath = (parts[idx + 2] ?? '').replace(/\\/g, '/');
      idx += 2;
      if (code === 'R' && oldPath) deleted.add(oldPath);
      if (newPath) changed.add(newPath);
      continue;
    }
    const targetPath = (parts[idx + 1] ?? '').replace(/\\/g, '/');
    idx += 1;
    if (!targetPath) continue;
    if (code === 'D') deleted.add(targetPath);
    else if (code === 'T') {
      deleted.add(targetPath);
      changed.add(targetPath);
    } else {
      changed.add(targetPath);
    }
  }
  return { deleted, changed };
}

function computeHeadDelta(repoRoot, cachedHeadSha, currentHeadSha) {
  if (cachedHeadSha === currentHeadSha) {
    return { ok: true, deleted: new Set(), changed: new Set() };
  }
  if (!HEX_RADIX_SHA_RE.test(String(cachedHeadSha ?? '')) || !HEX_RADIX_SHA_RE.test(String(currentHeadSha ?? ''))) {
    return { ok: false, deleted: new Set(), changed: new Set() };
  }
  try {
    const raw = execFileSync('git', ['diff', '--name-status', '-z', `${cachedHeadSha}..${currentHeadSha}`], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
      maxBuffer: GIT_MAX_BUFFER,
    });
    return { ok: true, ...parseNameStatusZ(raw) };
  } catch (err) {
    logDebug('code_map_head_diff_rebuild', { repoRoot, error: String(err) });
    return { ok: false, deleted: new Set(), changed: new Set() };
  }
}

function collectCurrentDirtySet(repoRoot) {
  const dirty = new Set();
  for (const entry of listPorcelainEntries(repoRoot)) {
    if (entry.path) dirty.add(entry.path);
    if (entry.origPath) dirty.add(entry.origPath);
  }
  return dirty;
}

function normalizeSignatureLine(rawLine) {
  const compact = String(rawLine ?? '').trim().replace(/\s+/g, ' ');
  return compact.length > MAX_SIGNATURE_LENGTH ? `${compact.slice(0, MAX_SIGNATURE_LENGTH - 3)}...` : compact;
}

function advanceBraceScannerLine(line, prevState) {
  const nextState = { ...prevState };
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    const next = line[i + 1] ?? '';
    if (nextState.inBlockComment) {
      if (ch === '*' && next === '/') {
        nextState.inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (nextState.quote) {
      if (nextState.escaped) { nextState.escaped = false; continue; }
      if (ch === '\\') { nextState.escaped = true; continue; }
      if (ch === nextState.quote) nextState.quote = '';
      continue;
    }
    if (ch === '/' && next === '/') break;
    if (ch === '/' && next === '*') { nextState.inBlockComment = true; i += 1; continue; }
    if (ch === '\'' || ch === '"' || ch === '`') { nextState.quote = ch; continue; }
    if (ch === '{') { nextState.depth += 1; nextState.opened = true; }
    else if (ch === '}' && nextState.depth > 0) { nextState.depth -= 1; }
    else if (ch === ';' && !nextState.opened && nextState.depth === 0) { nextState.terminated = true; }
  }
  return nextState;
}

function scanBraceBlockEndLine(lines, startIdx) {
  let state = { inBlockComment: false, quote: '', escaped: false, depth: 0, opened: false, terminated: false };
  const maxIdx = Math.min(lines.length - 1, startIdx + MAX_BLOCK_SCAN_LINES);
  for (let idx = startIdx; idx <= maxIdx; idx += 1) {
    state = advanceBraceScannerLine(lines[idx], state);
    if (state.opened && state.depth === 0) return idx + 1;
    if (!state.opened && state.terminated) return idx + 1;
    if (!state.opened && idx - startIdx >= MAX_HEADER_LOOKAHEAD_LINES) return startIdx + 1;
  }
  return startIdx + 1;
}

function scanPythonBlockEndLine(lines, startIdx) {
  const baseIndent = (lines[startIdx]?.match(/^(\s*)/)?.[1] ?? '').length;
  const maxIdx = Math.min(lines.length - 1, startIdx + MAX_BLOCK_SCAN_LINES);
  let lastEffectiveIdx = startIdx;
  for (let idx = startIdx + 1; idx <= maxIdx; idx += 1) {
    const trimmed = lines[idx].trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = (lines[idx].match(/^(\s*)/)?.[1] ?? '').length;
    if (indent <= baseIndent) break;
    lastEffectiveIdx = idx;
  }
  return lastEffectiveIdx + 1;
}

function extractJsRawSymbols(lines) {
  /** @type {Array<{ name: string; kind: string; line: number }>} */
  const symbols = [];
  const seen = new Set();
  for (let idx = 0; idx < lines.length; idx += 1) {
    const match = lines[idx].match(DIRECT_JS_EXPORT_RE);
    if (match && !seen.has(match[2])) {
      seen.add(match[2]);
      symbols.push({ name: match[2], kind: match[1], line: idx + 1 });
    }
  }
  return symbols;
}

function extractFileExportsWithRanges(normPath, content) {
  const ext = path.extname(normPath).toLowerCase();
  const lines = content.split(/\r?\n/);
  const rawSymbols = JS_TS_EXTENSIONS.has(ext) ? extractJsRawSymbols(lines) : extractPolyglotSymbols(normPath, content);
  return rawSymbols.map((sym) => {
    const startIdx = Math.max(0, Math.min(lines.length - 1, (sym.line ?? 1) - 1));
    const endLine = ext === '.py' ? scanPythonBlockEndLine(lines, startIdx) : scanBraceBlockEndLine(lines, startIdx);
    const startLine = startIdx + 1;
    return {
      name: sym.name,
      kind: sym.kind,
      signature: normalizeSignatureLine(lines[startIdx] ?? ''),
      startLine,
      endLine: Math.max(startLine, Math.min(lines.length, endLine)),
    };
  });
}

function extractRawImports(normPath, content) {
  const ext = path.extname(normPath).toLowerCase();
  const specs = new Set();
  if (JS_TS_EXTENSIONS.has(ext)) {
    JS_IMPORT_SPEC_RE.lastIndex = 0;
    let match;
    while ((match = JS_IMPORT_SPEC_RE.exec(content)) !== null) {
      if (match[1] && !match[1].startsWith('node:')) specs.add(match[1]);
    }
  } else if (ext === '.py') {
    PY_FROM_IMPORT_RE.lastIndex = 0;
    let match;
    while ((match = PY_FROM_IMPORT_RE.exec(content)) !== null) {
      if (match[1]) specs.add(`py:${match[1]}`);
    }
    PY_PLAIN_IMPORT_RE.lastIndex = 0;
    while ((match = PY_PLAIN_IMPORT_RE.exec(content)) !== null) {
      for (const token of match[1].split(',')) {
        const mod = token.trim().split(/\s+as\s+/)[0]?.trim();
        if (mod) specs.add(`py:${mod}`);
      }
    }
  }
  return Array.from(specs).sort();
}

function parseSingleFileEntry(normPath, meta) {
  const buf = fs.readFileSync(meta.absPath);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const content = buf.toString('utf8');
  const polyFlags = isPolyglotTestFile(normPath);
  const topoFlags = topology.classifyRepoFile(normPath);
  return {
    sha256,
    mtimeMs: meta.mtimeMs,
    size: meta.size,
    isTest: Boolean(polyFlags.isTest || topoFlags.isTest),
    exports: extractFileExportsWithRanges(normPath, content),
    rawImports: extractRawImports(normPath, content),
  };
}

function computeFileSha256(absPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(absPath)).digest('hex');
}

function buildWorkspaceMap(repoRoot) {
  const wsMap = new Map();
  for (const relDir of topology.discoverWorkspaceDirs(repoRoot, { includeContainers: true })) {
    const pkg = topology.readJsoncSafe(path.join(repoRoot, relDir, 'package.json'), null);
    if (typeof pkg?.name === 'string' && pkg.name.trim()) wsMap.set(pkg.name.trim(), relDir);
  }
  return wsMap;
}

function resolvePythonSpec(rawSpec, sourceNorm, eligibleMap) {
  const modSpec = rawSpec.slice(3);
  const consumerDir = path.posix.dirname(sourceNorm);
  const relMatch = modSpec.match(/^(\.+)(.*)$/);
  if (relMatch) {
    let anchor = consumerDir === '.' ? '' : consumerDir;
    for (let step = 0; step < relMatch[1].length - 1; step += 1) {
      const parent = path.posix.dirname(anchor);
      anchor = parent === '.' ? '' : parent;
    }
    const sub = relMatch[2].replace(/\./g, '/');
    const base = [anchor, sub].filter(Boolean).join('/');
    return [`${base}.py`, `${base}/__init__.py`].find((c) => eligibleMap.has(c)) ?? null;
  }
  const modRel = modSpec.replace(/\./g, '/');
  for (const prefix of ['', 'src/', 'app/', 'lib/', 'backend/', consumerDir === '.' ? '' : `${consumerDir}/`]) {
    const hit = [`${prefix}${modRel}.py`, `${prefix}${modRel}/__init__.py`].find((c) => eligibleMap.has(c));
    if (hit) return hit;
  }
  return null;
}

function resolveImportsAndReverseGraph(repoRoot, rawFiles, eligibleMap) {
  const knownFiles = new Set(Array.from(eligibleMap.values(), (m) => path.resolve(m.absPath)));
  const resolveCtx = {
    repoRoot,
    knownFiles,
    tsAliases: topology.loadTsConfigAliases(repoRoot),
    workspaceMap: buildWorkspaceMap(repoRoot),
  };
  /** @type {Record<string, any>} */
  const enrichedFiles = {};
  /** @type {Map<string, Set<string>>} */
  const reverseSets = new Map();
  const sortedPaths = Object.keys(rawFiles).sort();
  for (const normPath of sortedPaths) reverseSets.set(normPath, new Set());

  for (const normPath of sortedPaths) {
    const entry = rawFiles[normPath];
    const absSource = eligibleMap.get(normPath)?.absPath ?? path.join(repoRoot, normPath);
    const resolvedSet = new Set();
    for (const rawSpec of entry.rawImports ?? []) {
      let targetNorm = null;
      if (rawSpec.startsWith('py:')) {
        targetNorm = resolvePythonSpec(rawSpec, normPath, eligibleMap);
      } else {
        const resolvedAbs = topology.resolveJsTsImportPath(absSource, rawSpec, resolveCtx);
        if (resolvedAbs) {
          const candidate = path.relative(repoRoot, resolvedAbs).replace(/\\/g, '/');
          if (eligibleMap.has(candidate)) targetNorm = candidate;
        }
      }
      if (targetNorm && targetNorm !== normPath) {
        resolvedSet.add(targetNorm);
        reverseSets.get(targetNorm)?.add(normPath);
      }
    }
    enrichedFiles[normPath] = { ...entry, imports: Array.from(resolvedSet).sort() };
  }

  /** @type {Record<string, string[]>} */
  const importedBy = {};
  for (const normPath of sortedPaths) {
    importedBy[normPath] = Array.from(reverseSets.get(normPath) ?? []).sort();
  }
  return { files: enrichedFiles, importedBy };
}

function rebuildAllFiles(eligibleMap) {
  /** @type {Record<string, any>} */
  const files = {};
  for (const normPath of Array.from(eligibleMap.keys()).sort()) {
    files[normPath] = parseSingleFileEntry(normPath, eligibleMap.get(normPath));
  }
  return files;
}

function reconcileIncrementalFiles({ eligibleMap, cachedFiles, headDelta, currentDirty, previousDirty }) {
  /** @type {Record<string, any>} */
  const nextFiles = {};
  let deltaCount = 0;

  for (const oldPath of Object.keys(cachedFiles)) {
    if (!eligibleMap.has(oldPath) || headDelta.deleted.has(oldPath)) deltaCount += 1;
    else nextFiles[oldPath] = cachedFiles[oldPath];
  }

  const forceCheck = new Set([...headDelta.changed, ...currentDirty, ...previousDirty]);
  for (const [normPath, meta] of eligibleMap.entries()) {
    const prev = nextFiles[normPath];
    const needsCheck = !prev || forceCheck.has(normPath) || prev.mtimeMs !== meta.mtimeMs || prev.size !== meta.size;
    if (!needsCheck) continue;
    if (prev && computeFileSha256(meta.absPath) === prev.sha256) {
      nextFiles[normPath] = { ...prev, mtimeMs: meta.mtimeMs, size: meta.size };
      continue;
    }
    nextFiles[normPath] = parseSingleFileEntry(normPath, meta);
    deltaCount += 1;
  }
  return { nextFiles, deltaCount };
}

function arraysEqual(left, right) {
  if (left.length !== right.length) return false;
  return left.every((val, idx) => val === right[idx]);
}

function resolveCachePathSafe(repoRoot) {
  if (!fs.existsSync(path.join(repoRoot, '.git'))) return '';
  try {
    return path.join(resolveGitDir(repoRoot), 'aegis-code-map.json');
  } catch (err) {
    logDebug('code_map_gitdir_skip', { repoRoot, error: String(err) });
    return '';
  }
}

/**
 * Sincroniza e retorna o índice Code Map com Sync-on-Read em 2 níveis e grafo reverso derivado em memória.
 * Exemplo: const idx = syncCodeMapIndex(process.cwd());
 * @param {string} repoRoot
 * @param {{ minFiles?: number }} [options]
 */
export function syncCodeMapIndex(repoRoot, options = {}) {
  const absRoot = path.resolve(repoRoot);
  const minFiles = options.minFiles ?? CODE_MAP_MIN_FILES;
  const eligibleMap = collectEligibleFileMap(absRoot);
  const headSha = fs.existsSync(path.join(absRoot, '.git')) ? readHeadShaOrUnborn(absRoot) : 'NO_GIT';

  if (eligibleMap.size < minFiles) {
    const rawFiles = rebuildAllFiles(eligibleMap);
    const { files, importedBy } = resolveImportsAndReverseGraph(absRoot, rawFiles, eligibleMap);
    return {
      mode: 'ephemeral',
      persisted: false,
      rebuilt: true,
      deltaCount: eligibleMap.size,
      headSha,
      fileCount: eligibleMap.size,
      files,
      importedBy,
    };
  }

  const cachePath = resolveCachePathSafe(absRoot);
  const cached = readCodeMapCacheSafe(cachePath);
  const headDelta = cached ? computeHeadDelta(absRoot, cached.headSha, headSha) : { ok: false, deleted: new Set(), changed: new Set() };
  const currentDirty = cachePath ? collectCurrentDirtySet(absRoot) : new Set();
  const sortedDirty = Array.from(currentDirty).sort();

  let rebuilt = false;
  let deltaCount = 0;
  let rawFiles;

  if (!cached || !headDelta.ok) {
    rebuilt = true;
    rawFiles = rebuildAllFiles(eligibleMap);
    deltaCount = eligibleMap.size;
  } else {
    const previousDirty = Array.isArray(cached.dirtyPaths) ? cached.dirtyPaths : [];
    const reconciled = reconcileIncrementalFiles({
      eligibleMap,
      cachedFiles: cached.files,
      headDelta,
      currentDirty,
      previousDirty,
    });
    rawFiles = reconciled.nextFiles;
    deltaCount = reconciled.deltaCount;
  }

  const prevDirtySorted = Array.isArray(cached?.dirtyPaths) ? [...cached.dirtyPaths].sort() : [];
  const shouldPersist = Boolean(cachePath) && (rebuilt || deltaCount > 0 || cached?.headSha !== headSha || !arraysEqual(prevDirtySorted, sortedDirty));
  if (shouldPersist) {
    writeJsonAtomic(cachePath, {
      schemaVersion: CODE_MAP_SCHEMA_VERSION,
      parserVersion: CODE_MAP_PARSER_VERSION,
      headSha,
      updatedAt: new Date().toISOString(),
      dirtyPaths: sortedDirty,
      files: rawFiles,
    });
  }

  const { files, importedBy } = resolveImportsAndReverseGraph(absRoot, rawFiles, eligibleMap);
  return {
    mode: cachePath ? 'persistent' : 'ephemeral',
    persisted: Boolean(cachePath),
    rebuilt,
    deltaCount,
    headSha,
    fileCount: eligibleMap.size,
    files,
    importedBy,
  };
}

function tokenizeDiscoverQuery(query) {
  const rawTokens = String(query ?? '')
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter(Boolean);
  const primary = Array.from(new Set(rawTokens.filter((t) => t.length >= MIN_QUERY_TOKEN_LEN)));
  if (primary.length > 0) return primary;
  return Array.from(new Set(rawTokens.filter((t) => t.length >= FALLBACK_QUERY_TOKEN_LEN)));
}

function scoreSingleFileLexical(normPath, entry, tokens) {
  const lowerPath = normPath.toLowerCase();
  let score = 0;
  /** @type {string[]} */
  const matchedTokens = [];
  for (const tok of tokens) {
    let matched = false;
    if (lowerPath.includes(tok)) {
      score += SCORE_PATH_MATCH;
      matched = true;
    }
    let bestExport = 0;
    for (const sym of entry.exports ?? []) {
      const lowerSym = String(sym.name ?? '').toLowerCase();
      if (lowerSym === tok) bestExport = Math.max(bestExport, SCORE_EXACT_EXPORT_MATCH);
      else if (lowerSym.includes(tok)) bestExport = Math.max(bestExport, SCORE_PARTIAL_EXPORT_MATCH);
    }
    if (bestExport > 0) {
      score += bestExport;
      matched = true;
    }
    if (matched) matchedTokens.push(tok);
  }
  return { score, matchedTokens };
}

function collectRelatedTests(normPath, index) {
  const direct = (index.importedBy[normPath] ?? []).filter((p) => index.files[p]?.isTest);
  const transitive = new Set(direct);
  for (const consumer of index.importedBy[normPath] ?? []) {
    if (index.files[consumer]?.isTest) continue;
    for (const upstream of index.importedBy[consumer] ?? []) {
      if (index.files[upstream]?.isTest) transitive.add(upstream);
    }
  }
  return Array.from(transitive).sort();
}

function computeGraphBonus(normPath, entry, index, lexicalScores) {
  let bonus = 0;
  const neighbors = new Set([...(entry.imports ?? []), ...(index.importedBy[normPath] ?? [])]);
  for (const neighbor of neighbors) {
    if (index.files[neighbor]?.isTest) continue;
    if ((lexicalScores.get(neighbor) ?? 0) > 0) bonus += SCORE_GRAPH_NEIGHBOR_BONUS;
    if (bonus >= MAX_GRAPH_NEIGHBOR_BONUS) return MAX_GRAPH_NEIGHBOR_BONUS;
  }
  return bonus;
}

/**
 * Executa descoberta determinística por domínio com ranking lexical + centralidade no grafo e skeleton opcional.
 * Exemplo: const res = discoverCodeMap(process.cwd(), 'billing invoice', { skeleton: true, limit: 10 });
 * @param {string} repoRoot
 * @param {string} query
 * @param {{ skeleton?: boolean; limit?: number; minFiles?: number }} [options]
 */
export function discoverCodeMap(repoRoot, query, options = {}) {
  const skeleton = Boolean(options.skeleton);
  const limit = Math.max(1, Math.min(CODE_MAP_MAX_LIMIT, options.limit ?? CODE_MAP_DEFAULT_LIMIT));
  const tokens = tokenizeDiscoverQuery(query);
  const index = syncCodeMapIndex(repoRoot, { minFiles: options.minFiles });

  /** @type {Map<string, number>} */
  const lexicalScores = new Map();
  /** @type {Map<string, string[]>} */
  const matchedByPath = new Map();

  for (const [normPath, entry] of Object.entries(index.files)) {
    if (entry.isTest) continue;
    const { score, matchedTokens } = scoreSingleFileLexical(normPath, entry, tokens);
    lexicalScores.set(normPath, score);
    matchedByPath.set(normPath, matchedTokens);
  }

  const scored = [];
  for (const [normPath, entry] of Object.entries(index.files)) {
    if (entry.isTest) continue;
    const lexScore = lexicalScores.get(normPath) ?? 0;
    if (lexScore <= 0) continue;
    const totalScore = lexScore + computeGraphBonus(normPath, entry, index, lexicalScores);
    const nonTestImportedBy = (index.importedBy[normPath] ?? []).filter((p) => !index.files[p]?.isTest);
    scored.push({
      path: normPath,
      score: totalScore,
      matchedTokens: matchedByPath.get(normPath) ?? [],
      imports: entry.imports,
      importedBy: nonTestImportedBy,
      relatedTests: collectRelatedTests(normPath, index),
      ...(skeleton ? { exports: entry.exports } : {}),
    });
  }

  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.path.localeCompare(b.path)));
  return {
    query: String(query ?? ''),
    tokens,
    skeleton,
    mode: index.mode,
    persisted: index.persisted,
    rebuilt: index.rebuilt,
    deltaCount: index.deltaCount,
    fileCount: index.fileCount,
    matches: scored.slice(0, limit),
  };
}

/**
 * Formata o payload de `--discover` em resumo legível para terminal.
 * @param {ReturnType<typeof discoverCodeMap>} payload
 */
export function formatDiscoverHumanReadable(payload) {
  const lines = [
    `Code Map Discover ("${payload.query}") — mode=${payload.mode}, files=${payload.fileCount}, matches=${payload.matches.length}`,
  ];
  for (const match of payload.matches) {
    lines.push(`- ${match.path} [score=${match.score}] (consumers=${match.importedBy.length}, tests=${match.relatedTests.length})`);
    if (payload.skeleton && Array.isArray(match.exports)) {
      for (const sym of match.exports) {
        lines.push(`    L${sym.startLine}-L${sym.endLine} ${sym.signature}`);
      }
    }
  }
  return lines.join('\n');
}

function parseMaxBytesFlag(argv) {
  const idx = argv.indexOf('--max-bytes');
  if (idx < 0) return undefined;
  const parsed = Number.parseInt(argv[idx + 1] ?? '', 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

async function runCodeMapCli(argv) {
  const asJson = argv.includes('--json');
  const maxBytes = parseMaxBytesFlag(argv);
  const slicesIdx = argv.indexOf('--slices');
  if (slicesIdx >= 0) {
    const { readCodeSlices, formatSlicesHumanReadable } = await import('./aegis-code-slices.mjs');
    const payload = readCodeSlices(process.cwd(), argv[slicesIdx + 1] ?? '', { maxBytes, syncCodeMapIndex });
    process.stdout.write(`${asJson ? JSON.stringify(payload, null, 2) : formatSlicesHumanReadable(payload)}\n`);
    return;
  }
  if (argv.includes('--snapshot')) {
    const { buildSessionSnapshot } = await import('./aegis-code-slices.mjs');
    const payload = buildSessionSnapshot(process.cwd(), { maxBytes });
    process.stdout.write(`${asJson ? JSON.stringify(payload, null, 2) : payload.markdown}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  runCodeMapCli(process.argv.slice(2)).catch(() => {
    if (process.argv.includes('--snapshot')) {
      process.stdout.write('# Session Snapshot\n- **Branch:** `no-git`\n- **Status:** unavailable\n');
      process.exitCode = 0;
    } else {
      process.exitCode = 1;
    }
  });
}
