#!/usr/bin/env node
// @ts-check
/**
 * templates/scripts/aegis-test-cache.mjs — Cache Granular Determinístico de Testes via Code Map
 *
 * Persiste `<gitDir>/aegis-test-cache.json` com `globalFingerprint` fail-closed (arquivos globais
 * + arquivos dirty não-indexados fora de `scratch/`), `combinedSha256` por suíte usando o fecho
 * transitivo de `syncCodeMapIndex`, proteção anti-dangling-symlink (`lstatSync`), proteção
 * `alwaysRun` para testes opacos/templates e bypass 100% em `--full` ou `CI=true`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  listPorcelainEntries,
  readJsonSafe,
  resolveGitDir,
  writeJsonAtomic,
} from './aegis-runtime-core.mjs';
import { syncCodeMapIndex } from './aegis-code-map.mjs';

export const TEST_CACHE_SCHEMA_VERSION = 1;

const BYTES_PER_KB = 1024;
const MAX_HASHABLE_BYTES = BYTES_PER_KB * BYTES_PER_KB;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const GLOBAL_FINGERPRINT_FILES = [
  'package.json',
  'harness.config.json',
  'sources.manifest.json',
  'templates/scripts/aegis-runtime-core.mjs',
  '.agents/scripts/aegis-runtime-core.mjs',
  '.agent/scripts/aegis-runtime-core.mjs',
  'templates/scripts/aegis-test-cache.mjs',
  '.agents/scripts/aegis-test-cache.mjs',
  '.agent/scripts/aegis-test-cache.mjs',
];
const OPAQUE_SPAWN_RE = /\b(?:execFileSync|spawnSync|execFile|spawn)\s*\(/;
const SCRIPT_LITERAL_REF_RE = /['"`]((?:templates\/scripts|bin(?:\/lib)?|scripts)\/[A-Za-z0-9_.-]+\.mjs)['"`]/g;
const PATH_JOIN_SCRIPT_REF_RE = /path\.join\([^)]*['"`](templates|bin|scripts)['"`]\s*,\s*(?:['"`](scripts|lib)['"`]\s*,\s*)?['"`]([A-Za-z0-9_.-]+\.mjs)['"`]/g;

function logDebug(event, details) {
  if (process.env.AEGIS_DEBUG === '1') {
    process.stderr.write(`${JSON.stringify({ event, ...details })}\n`);
  }
}

function normalizePosixRel(relPath) {
  return String(relPath ?? '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
}

function safeLstat(targetPath) {
  try {
    return { stat: fs.lstatSync(targetPath), missing: false };
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') {
      return { stat: null, missing: true };
    }
    logDebug('test_cache_lstat_error', { targetPath, error: String(err) });
    return { stat: null, missing: false };
  }
}

function hashRegularFileSafe(absPath) {
  const { stat } = safeLstat(absPath);
  if (!stat || stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_HASHABLE_BYTES) return null;
  return crypto.createHash('sha256').update(fs.readFileSync(absPath)).digest('hex');
}

function toFiniteNum(metricValue) {
  return typeof metricValue === 'number' && Number.isFinite(metricValue) ? metricValue : 0;
}

function normalizeSuiteEntry(entry) {
  if (!entry || typeof entry !== 'object' || typeof entry.combinedSha256 !== 'string') return null;
  return {
    combinedSha256: entry.combinedSha256,
    passedAt: typeof entry.passedAt === 'string' ? entry.passedAt : '',
    durationMs: toFiniteNum(entry.durationMs),
    depsCount: toFiniteNum(entry.depsCount),
  };
}

function sanitizeSuitesMap(rawSuites) {
  const clean = Object.create(null);
  if (!rawSuites || typeof rawSuites !== 'object' || Array.isArray(rawSuites)) return clean;
  for (const key of Object.keys(rawSuites)) {
    if (!Object.hasOwn(rawSuites, key) || FORBIDDEN_KEYS.has(key)) continue;
    const normalized = normalizeSuiteEntry(rawSuites[key]);
    if (normalized) clean[normalizePosixRel(key)] = normalized;
  }
  return clean;
}

/**
 * Resolve o caminho do cache granular `<gitDir>/aegis-test-cache.json` de forma CWE-22-safe.
 * @param {string} repoRoot
 * @returns {string | null}
 */
export function resolveTestCachePath(repoRoot) {
  const absRoot = path.resolve(repoRoot);
  if (safeLstat(path.join(absRoot, '.git')).missing) return null;
  try {
    return path.join(resolveGitDir(absRoot), 'aegis-test-cache.json');
  } catch (err) {
    logDebug('test_cache_gitdir_error', { repoRoot: absRoot, error: String(err) });
    return null;
  }
}

/**
 * Lê `<gitDir>/aegis-test-cache.json` rejeitando symlinks (inclusive dangling) e Prototype Pollution.
 * @param {string | null | undefined} cachePath
 */
export function readTestCacheSafe(cachePath) {
  if (!cachePath) return null;
  const { stat, missing } = safeLstat(cachePath);
  if (missing || !stat || stat.isSymbolicLink() || !stat.isFile()) return null;
  const parsed = readJsonSafe(cachePath, null);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  if (parsed.schemaVersion !== TEST_CACHE_SCHEMA_VERSION) return null;
  if (typeof parsed.globalFingerprint !== 'string' || !parsed.globalFingerprint) return null;
  return {
    schemaVersion: TEST_CACHE_SCHEMA_VERSION,
    globalFingerprint: parsed.globalFingerprint,
    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    suites: sanitizeSuitesMap(parsed.suites),
  };
}

/**
 * Grava `<gitDir>/aegis-test-cache.json` atomicamente rejeitando symlinks (inclusive dangling).
 * @param {string | null | undefined} cachePath
 * @param {{ schemaVersion: number; globalFingerprint: string; updatedAt: string; suites: Record<string, any> }} payload
 * @returns {boolean}
 */
export function writeTestCacheAtomic(cachePath, payload) {
  if (!cachePath) return false;
  const { stat, missing } = safeLstat(cachePath);
  if (!missing && (!stat || stat.isSymbolicLink() || !stat.isFile())) return false;
  const parentCheck = safeLstat(path.dirname(cachePath));
  if (!parentCheck.stat || parentCheck.stat.isSymbolicLink() || !parentCheck.stat.isDirectory()) return false;
  writeJsonAtomic(cachePath, {
    schemaVersion: TEST_CACHE_SCHEMA_VERSION,
    globalFingerprint: String(payload.globalFingerprint ?? ''),
    updatedAt: payload.updatedAt ?? new Date().toISOString(),
    suites: sanitizeSuitesMap(payload.suites),
  });
  return true;
}

function appendNonIndexedDirtyFingerprint(hasher, absRoot, codeMapIndex) {
  if (safeLstat(path.join(absRoot, '.git')).missing) return;
  const indexedFiles = codeMapIndex?.files ?? {};
  const entries = listPorcelainEntries(absRoot)
    .map((e) => ({ statusXY: e.statusXY, rel: normalizePosixRel(e.path) }))
    .filter((e) => e.rel && !e.rel.startsWith('scratch/') && !Object.hasOwn(indexedFiles, e.rel))
    .sort((a, b) => a.rel.localeCompare(b.rel));
  for (const entry of entries) {
    const abs = path.join(absRoot, entry.rel);
    const fileSha = entry.statusXY.includes('D') ? 'DELETED' : (hashRegularFileSafe(abs) ?? 'UNHASHABLE');
    hasher.update(`dirty:${entry.statusXY}:${entry.rel}\0${fileSha}\0`);
  }
}

/**
 * Calcula fingerprint global fail-closed cobrindo manifestos/core e arquivos dirty não-indexados.
 * @param {string} repoRoot
 * @param {{ files?: Record<string, any> } | null} [codeMapIndex]
 * @returns {string}
 */
export function computeGlobalFingerprint(repoRoot, codeMapIndex = null) {
  const absRoot = path.resolve(repoRoot);
  const hasher = crypto.createHash('sha256').update(`v${TEST_CACHE_SCHEMA_VERSION}\0`);
  for (const rel of GLOBAL_FINGERPRINT_FILES) {
    const sha = hashRegularFileSafe(path.join(absRoot, rel));
    if (sha) hasher.update(`global:${rel}\0${sha}\0`);
  }
  appendNonIndexedDirtyFingerprint(hasher, absRoot, codeMapIndex);
  return hasher.digest('hex');
}

function readRegularUtf8Safe(absPath) {
  const { stat } = safeLstat(absPath);
  if (!stat || stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_HASHABLE_BYTES) return '';
  return fs.readFileSync(absPath, 'utf8');
}

function extractReferencedScriptPaths(content, indexedFiles) {
  const refs = [];
  SCRIPT_LITERAL_REF_RE.lastIndex = 0;
  let match;
  while ((match = SCRIPT_LITERAL_REF_RE.exec(content)) !== null) {
    const rel = normalizePosixRel(match[1]);
    if (Object.hasOwn(indexedFiles, rel)) refs.push(rel);
  }
  PATH_JOIN_SCRIPT_REF_RE.lastIndex = 0;
  while ((match = PATH_JOIN_SCRIPT_REF_RE.exec(content)) !== null) {
    const rel = normalizePosixRel([match[1], match[2], match[3]].filter(Boolean).join('/'));
    if (Object.hasOwn(indexedFiles, rel)) refs.push(rel);
  }
  return refs;
}

function filterUnvisitedRefs(refs, visited) {
  const unseen = [];
  for (const ref of refs) {
    const norm = normalizePosixRel(ref);
    if (norm && !visited.has(norm)) {
      visited.add(norm);
      unseen.push(norm);
    }
  }
  return unseen;
}

/**
 * Coleta o fecho transitivo de dependências (ordenado, livre de ciclos) de uma suíte de teste.
 * @param {string} testRelPath
 * @param {{ files?: Record<string, { imports?: string[]; sha256?: string }> }} codeMapIndex
 * @param {string} [repoRoot]
 * @returns {string[]}
 */
export function collectTransitiveClosure(testRelPath, codeMapIndex, repoRoot = '') {
  const start = normalizePosixRel(testRelPath);
  const indexedFiles = codeMapIndex?.files ?? {};
  const visited = new Set([start]);
  const queue = [start];
  if (repoRoot) {
    const content = readRegularUtf8Safe(path.join(path.resolve(repoRoot), start));
    queue.push(...filterUnvisitedRefs(extractReferencedScriptPaths(content, indexedFiles), visited));
  }
  while (queue.length > 0) {
    const current = queue.shift();
    const entry = current && Object.hasOwn(indexedFiles, current) ? indexedFiles[current] : null;
    if (entry?.imports) queue.push(...filterUnvisitedRefs(entry.imports, visited));
  }
  return Array.from(visited).sort();
}

/**
 * Computa `combinedSha256` determinístico do arquivo de teste + todo seu fecho transitivo.
 * @param {string} repoRoot
 * @param {string} testRelPath
 * @param {{ files?: Record<string, { imports?: string[]; sha256?: string }> }} codeMapIndex
 */
export function computeSuiteCombinedSha256(repoRoot, testRelPath, codeMapIndex) {
  const absRoot = path.resolve(repoRoot);
  const closure = collectTransitiveClosure(testRelPath, codeMapIndex, absRoot);
  const indexedFiles = codeMapIndex?.files ?? {};
  const hasher = crypto.createHash('sha256');
  for (const rel of closure) {
    const indexedSha = Object.hasOwn(indexedFiles, rel) ? indexedFiles[rel]?.sha256 : null;
    const sha = typeof indexedSha === 'string' && indexedSha ? indexedSha : (hashRegularFileSafe(path.join(absRoot, rel)) ?? 'MISSING');
    hasher.update(`${rel}\0${sha}\0`);
  }
  return {
    combinedSha256: hasher.digest('hex'),
    depsCount: closure.length,
    closure,
  };
}

function matchesConfiguredAlwaysRun(normTest, config) {
  const list = Array.isArray(config?.testCache?.alwaysRun) ? config.testCache.alwaysRun : [];
  const base = path.posix.basename(normTest);
  return list.some((item) => {
    const normItem = normalizePosixRel(item);
    return normItem === normTest || normItem === base;
  });
}

/**
 * Identifica testes opacos (`alwaysRun`) por config ou spawn CLI sem grafo completo.
 * @param {{ repoRoot: string; testRelPath: string; config?: Record<string, any>; depsCount?: number }} params
 * @returns {boolean}
 */
export function isOpaqueAlwaysRunTest({ repoRoot, testRelPath, config = {}, depsCount = 1 }) {
  const normTest = normalizePosixRel(testRelPath);
  if (matchesConfiguredAlwaysRun(normTest, config)) return true;
  const content = readRegularUtf8Safe(path.join(path.resolve(repoRoot), normTest));
  if (!content) return true;
  if (!OPAQUE_SPAWN_RE.test(content)) return false;
  return depsCount <= 1;
}

function buildFingerprintsMap(absRoot, normFiles, index) {
  /** @type {Record<string, { combinedSha256: string; depsCount: number; closure: string[] }>} */
  const fingerprints = Object.create(null);
  for (const rel of normFiles) {
    if (FORBIDDEN_KEYS.has(rel)) continue;
    fingerprints[rel] = computeSuiteCombinedSha256(absRoot, rel, index);
  }
  return fingerprints;
}

/**
 * Planeja quais suítes devem rodar vs ser puladas (`cached`) no modo `--affected` ou `--full`.
 * @param {{ repoRoot: string; testFiles: string[]; mode?: 'affected' | 'full'; config?: Record<string, any>; codeMapIndex?: any; env?: NodeJS.ProcessEnv }} params
 */
export function planAffectedTestSuites({
  repoRoot,
  testFiles,
  mode = 'affected',
  config = {},
  codeMapIndex = null,
  env = process.env,
}) {
  const absRoot = path.resolve(repoRoot);
  const normFiles = testFiles.map(normalizePosixRel);
  const cachePath = resolveTestCachePath(absRoot);
  const index = codeMapIndex ?? syncCodeMapIndex(absRoot);
  const globalFingerprint = computeGlobalFingerprint(absRoot, index);
  const fingerprints = buildFingerprintsMap(absRoot, normFiles, index);
  const forceFull = mode === 'full' || env.CI === 'true' || env.AEGIS_TEST_FULL === '1' || !cachePath;

  if (forceFull) {
    return {
      mode: 'full',
      cachePath,
      globalFingerprint,
      invalidated: false,
      previousCache: readTestCacheSafe(cachePath),
      toRun: normFiles,
      cached: [],
      alwaysRun: [],
      fingerprints,
    };
  }

  const previousCache = readTestCacheSafe(cachePath);
  const invalidated = !previousCache || previousCache.globalFingerprint !== globalFingerprint;
  const toRun = [];
  const cached = [];
  const alwaysRun = [];

  for (const rel of normFiles) {
    const fp = fingerprints[rel];
    const opaque = isOpaqueAlwaysRunTest({ repoRoot: absRoot, testRelPath: rel, config, depsCount: fp?.depsCount ?? 1 });
    if (opaque) {
      alwaysRun.push(rel);
      toRun.push(rel);
    } else if (!invalidated && previousCache?.suites[rel]?.combinedSha256 === fp?.combinedSha256) {
      cached.push(rel);
    } else {
      toRun.push(rel);
    }
  }

  return {
    mode: 'affected',
    cachePath,
    globalFingerprint,
    invalidated,
    previousCache,
    toRun,
    cached,
    alwaysRun,
    fingerprints,
  };
}

/**
 * Faz merge seguro das suítes aprovadas com entradas válidas em cache e persiste atomicamente.
 * @param {{ cachePath: string | null; globalFingerprint: string; previousCache: any; passedResults: Array<{ relFile: string; durationMs: number }>; failedFiles?: string[]; validTestFiles?: string[]; fingerprints: Record<string, { combinedSha256: string; depsCount: number }> }} params
 * @returns {boolean}
 */
export function recordPassedSuites({
  cachePath,
  globalFingerprint,
  previousCache,
  passedResults,
  failedFiles = [],
  validTestFiles = [],
  fingerprints,
}) {
  if (!cachePath) return false;
  const nextSuites = Object.create(null);
  const validSet = validTestFiles.length > 0 ? new Set(validTestFiles.map(normalizePosixRel)) : null;
  const failedSet = new Set(failedFiles.map(normalizePosixRel));

  if (previousCache?.globalFingerprint === globalFingerprint && previousCache.suites) {
    for (const key of Object.keys(previousCache.suites)) {
      if (!Object.hasOwn(previousCache.suites, key) || FORBIDDEN_KEYS.has(key)) continue;
      if (failedSet.has(key)) continue;
      if (validSet && !validSet.has(key)) continue;
      nextSuites[key] = previousCache.suites[key];
    }
  }

  const nowIso = new Date().toISOString();
  for (const item of passedResults) {
    const rel = normalizePosixRel(item.relFile);
    if (!rel || FORBIDDEN_KEYS.has(rel) || failedSet.has(rel)) continue;
    const fp = fingerprints[rel];
    if (!fp) continue;
    nextSuites[rel] = {
      combinedSha256: fp.combinedSha256,
      passedAt: nowIso,
      durationMs: Math.round(item.durationMs ?? 0),
      depsCount: fp.depsCount,
    };
  }

  return writeTestCacheAtomic(cachePath, {
    schemaVersion: TEST_CACHE_SCHEMA_VERSION,
    globalFingerprint,
    updatedAt: nowIso,
    suites: nextSuites,
  });
}
