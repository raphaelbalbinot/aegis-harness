#!/usr/bin/env node
// @ts-check
/**
 * templates/scripts/aegis-project-topology.mjs — Descoberta de Topologia, JSONC, 10-Stacks & Imports JS/TS
 *
 * Centraliza parse seguro de JSONC + UTF-8 BOM, descoberta de diretórios de workspace (npm/pnpm/containers),
 * classificação políglota de arquivos de teste/E2E (incluindo Flutter `integration_test/`) e resolução
 * unificada de imports JS/TS (NodeNext `.js` -> `.ts`, `tsconfig.json` `paths` + `baseUrl` e workspaces).
 */

import fs from 'node:fs';
import path from 'node:path';

const JSONC_TOKEN_RE = /"(?:\\.|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g;
const TRAILING_COMMA_RE = /"(?:\\.|[^"\\])*"|,\s*(?=[}\]])/g;
const PNPM_PACKAGES_HEADER_RE = /^packages\s*:/;
const PNPM_TOP_KEY_RE = /^[A-Za-z0-9_-]+\s*:/;
const PNPM_LIST_ITEM_RE = /^\s*-\s*(.+?)\s*$/;
const SCOPED_PACKAGE_RE = /^(@[^/]+\/[^/]+)(?:\/(.+))?$/;
const UNSCOPED_PACKAGE_RE = /^([a-z0-9][a-z0-9._-]*)(?:\/(.+))?$/;

const MAX_RECURSIVE_GLOB_DEPTH = 4;
const AT_PREFIX_LEN = 2;

const STANDARD_SUBDIRS = ['frontend', 'backend', 'server', 'client', 'web', 'api', 'app', 'src'];
const CONTAINER_DIRS = ['packages', 'apps'];
const IGNORED_WALK_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.nuxt', 'out', 'coverage', '.turbo']);

const JS_TS_EXT_CANDIDATES = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const NODENEXT_JS_EXTS = new Set(['.js', '.mjs', '.cjs', '.jsx']);

/** @type {Record<string, string>} */
const EXT_TO_STACK = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.py': 'python',
  '.pyi': 'python',
  '.go': 'go',
  '.rs': 'rust',
  '.java': 'java',
  '.kt': 'kotlin',
  '.kts': 'kotlin',
  '.cs': 'csharp',
  '.dart': 'dart',
  '.swift': 'swift',
  '.php': 'php',
};

const E2E_DIR_SEGMENTS = new Set(['e2e', 'cypress', 'playwright', 'integration_test']);
const TEST_DIR_SEGMENTS = new Set(['test', 'tests', '__tests__', 'spec', 'specs', 'e2e', 'cypress', 'playwright', 'integration_test']);
const E2E_FILE_NAME_RE = /(?:^|[._-])(?:e2e|cy)\.[A-Za-z0-9]+$/i;
const TEST_FILE_NAME_RE =
  /(?:\.(?:test|spec)\.[A-Za-z0-9]+$|_test\.[A-Za-z0-9]+$|^test_[^/]+\.py$|Tests?\.(?:java|kt|cs|swift)$|Spec\.(?:java|kt|cs|swift)$)/;

function stripJsoncAndTrailingCommas(rawText) {
  const withoutBom = rawText.replace(/^\uFEFF/, '');
  const withoutComments = withoutBom.replace(JSONC_TOKEN_RE, (token) => (token.startsWith('"') ? token : ''));
  return withoutComments.replace(TRAILING_COMMA_RE, (token) => (token.startsWith('"') ? token : ''));
}

/**
 * Lê um arquivo JSON/JSONC removendo UTF-8 BOM, comentários fora de strings e trailing commas.
 * Exemplo: const tsconfig = readJsoncSafe('tsconfig.json', {});
 * @template T
 * @param {string} filePath
 * @param {T} [fallback]
 * @returns {T | any}
 */
export function readJsoncSafe(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    const cleaned = stripJsoncAndTrailingCommas(fs.readFileSync(filePath, 'utf8'));
    return JSON.parse(cleaned);
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'jsonc_read_warn', filePath, error: String(err) })}\n`);
    }
    return fallback;
  }
}

function sanitizeWorkspacePattern(rawEntry) {
  const trimmed = String(rawEntry ?? '').trim().replace(/^['"]|['"]$/g, '').trim();
  if (!trimmed || trimmed.startsWith('!')) return null;
  const norm = trimmed.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');
  if (!norm || path.isAbsolute(norm) || norm.split('/').includes('..')) return null;
  return norm;
}

function readPackageJsonWorkspacePatterns(repoRoot) {
  const pkg = readJsoncSafe(path.join(repoRoot, 'package.json'), null);
  const rawWs = pkg?.workspaces;
  if (Array.isArray(rawWs)) return rawWs.map(String);
  if (rawWs && typeof rawWs === 'object' && Array.isArray(rawWs.packages)) {
    return rawWs.packages.map(String);
  }
  return [];
}

function stripUnquotedYamlComment(rawVal) {
  if (rawVal.startsWith('"') || rawVal.startsWith("'")) return rawVal;
  return rawVal.split(/\s+#/)[0] ?? rawVal;
}

function readPnpmWorkspacePatterns(repoRoot) {
  const yamlPath = path.join(repoRoot, 'pnpm-workspace.yaml');
  if (!fs.existsSync(yamlPath)) return [];
  /** @type {string[]} */
  const patterns = [];
  let inPackages = false;
  for (const line of fs.readFileSync(yamlPath, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (PNPM_PACKAGES_HEADER_RE.test(trimmed)) {
      inPackages = true;
      continue;
    }
    if (!/^\s/.test(line) && PNPM_TOP_KEY_RE.test(trimmed)) {
      inPackages = false;
      continue;
    }
    const itemMatch = inPackages ? line.match(PNPM_LIST_ITEM_RE) : null;
    if (itemMatch) patterns.push(stripUnquotedYamlComment(itemMatch[1]));
  }
  return patterns;
}

function listImmediateChildDirs(absParent) {
  if (!fs.existsSync(absParent) || !fs.statSync(absParent).isDirectory()) return [];
  return fs
    .readdirSync(absParent, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && !IGNORED_WALK_DIRS.has(entry.name))
    .map((entry) => path.join(absParent, entry.name));
}

function collectRecursiveSubdirs(absParent, depthLeft) {
  if (depthLeft <= 0) return [];
  /** @type {string[]} */
  const found = [];
  for (const childAbs of listImmediateChildDirs(absParent)) {
    found.push(childAbs, ...collectRecursiveSubdirs(childAbs, depthLeft - 1));
  }
  return found;
}

function expandSingleWorkspacePattern(repoRoot, cleanPattern) {
  if (cleanPattern.endsWith('/**')) {
    const baseRel = cleanPattern.slice(0, -3);
    const absBase = path.resolve(repoRoot, baseRel);
    return collectRecursiveSubdirs(absBase, MAX_RECURSIVE_GLOB_DEPTH).map((abs) => path.relative(repoRoot, abs).replace(/\\/g, '/'));
  }
  if (cleanPattern.endsWith('/*')) {
    const baseRel = cleanPattern.slice(0, -2);
    const absBase = path.resolve(repoRoot, baseRel);
    return listImmediateChildDirs(absBase).map((abs) => path.relative(repoRoot, abs).replace(/\\/g, '/'));
  }
  if (cleanPattern.includes('*')) return [];
  const absDir = path.resolve(repoRoot, cleanPattern);
  return fs.existsSync(absDir) && fs.statSync(absDir).isDirectory() ? [cleanPattern] : [];
}

/**
 * Descobre diretórios de workspace relativos POSIX ordenados e sem duplicatas (bloqueando `!` e `..`).
 * Exemplo: const dirs = discoverWorkspaceDirs(repoRoot, { includeContainers: true });
 * @param {string} repoRoot
 * @param {{ includeStandardSubdirs?: boolean; includeContainers?: boolean; extraSubdirs?: string[] }} [options]
 * @returns {string[]}
 */
export function discoverWorkspaceDirs(repoRoot, options = {}) {
  const absRoot = path.resolve(repoRoot);
  const rawPatterns = [...readPackageJsonWorkspacePatterns(absRoot), ...readPnpmWorkspacePatterns(absRoot)];
  if (options.includeContainers === true || options.includeStandardSubdirs === true) {
    rawPatterns.push(...CONTAINER_DIRS.map((dir) => `${dir}/*`));
  }
  if (options.includeStandardSubdirs === true) {
    rawPatterns.push(...STANDARD_SUBDIRS);
  }
  if (Array.isArray(options.extraSubdirs)) {
    rawPatterns.push(...options.extraSubdirs);
  }
  const discovered = new Set();
  for (const rawItem of rawPatterns) {
    const clean = sanitizeWorkspacePattern(rawItem);
    if (!clean) continue;
    for (const rel of expandSingleWorkspacePattern(absRoot, clean)) {
      if (rel && !rel.startsWith('..')) discovered.add(rel);
    }
  }
  return Array.from(discovered).sort();
}

/**
 * Classifica um caminho de arquivo nas 10 stacks suportadas quanto a `isTest`, `isE2E` e `stack` (GF-07).
 * Exemplo: const meta = classifyRepoFile('integration_test/app_test.dart');
 * @param {string} relPath
 * @returns {{ isTest: boolean; isE2E: boolean; stack: string }}
 */
export function classifyRepoFile(relPath) {
  const norm = String(relPath ?? '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
  const segments = norm.split('/').filter(Boolean);
  const fileName = segments[segments.length - 1] ?? '';
  const dirSegments = segments.slice(0, -1).map((seg) => seg.toLowerCase());
  const ext = path.posix.extname(fileName).toLowerCase();
  const stack = EXT_TO_STACK[ext] ?? 'unknown';
  const isE2E = dirSegments.some((seg) => E2E_DIR_SEGMENTS.has(seg)) || E2E_FILE_NAME_RE.test(fileName);
  const isTest = isE2E || dirSegments.some((seg) => TEST_DIR_SEGMENTS.has(seg)) || TEST_FILE_NAME_RE.test(fileName);
  return { isTest, isE2E, stack };
}

function findProjectConfigPath(absRoot) {
  const tsPath = path.join(absRoot, 'tsconfig.json');
  if (fs.existsSync(tsPath)) return tsPath;
  const jsPath = path.join(absRoot, 'jsconfig.json');
  if (fs.existsSync(jsPath)) return jsPath;
  return '';
}

/**
 * Carrega `baseUrl` e `paths` de `tsconfig.json` ou `jsconfig.json` na raiz do repositório via JSONC seguro.
 * Exemplo: const aliases = loadTsConfigAliases(repoRoot);
 * @param {string} repoRoot
 * @returns {{ baseUrl: string; paths: Record<string, string[]> }}
 */
export function loadTsConfigAliases(repoRoot) {
  const absRoot = path.resolve(repoRoot);
  const activeCfgPath = findProjectConfigPath(absRoot);
  if (!activeCfgPath) return { baseUrl: '.', paths: {} };
  const parsed = readJsoncSafe(activeCfgPath, {});
  const compilerOptions = parsed?.compilerOptions && typeof parsed.compilerOptions === 'object' ? parsed.compilerOptions : {};
  const baseUrl = typeof compilerOptions.baseUrl === 'string' && compilerOptions.baseUrl.trim() ? compilerOptions.baseUrl.trim() : '.';
  /** @type {Record<string, string[]>} */
  const cleanPaths = {};
  const rawPaths = compilerOptions.paths && typeof compilerOptions.paths === 'object' ? compilerOptions.paths : {};
  for (const [aliasKey, targets] of Object.entries(rawPaths)) {
    if (Array.isArray(targets)) cleanPaths[aliasKey] = targets.map(String);
  }
  return { baseUrl, paths: cleanPaths };
}

function fileExistsInCtx(absCandidate, knownFiles) {
  const resolved = path.resolve(absCandidate);
  if (knownFiles instanceof Set && knownFiles.has(resolved)) return true;
  return fs.existsSync(resolved) && fs.statSync(resolved).isFile();
}

function buildJsTsResolutionCandidates(absBase) {
  const candidates = [absBase];
  const ext = path.extname(absBase).toLowerCase();
  if (NODENEXT_JS_EXTS.has(ext)) {
    const stem = absBase.slice(0, -ext.length);
    for (const candidateExt of JS_TS_EXT_CANDIDATES) {
      candidates.push(`${stem}${candidateExt}`);
    }
    return candidates;
  }
  if (!ext) {
    for (const candidateExt of JS_TS_EXT_CANDIDATES) candidates.push(`${absBase}${candidateExt}`);
    for (const candidateExt of JS_TS_EXT_CANDIDATES) candidates.push(path.join(absBase, `index${candidateExt}`));
  }
  return candidates;
}

function probeCandidateFile(absBase, knownFiles) {
  for (const candidate of buildJsTsResolutionCandidates(absBase)) {
    const resolved = path.resolve(candidate);
    if (fileExistsInCtx(resolved, knownFiles)) return resolved;
  }
  return null;
}

function resolveViaTsConfigPaths(specifier, state) {
  const baseDir = path.resolve(state.absRoot, state.tsAliases.baseUrl ?? '.');
  for (const [pattern, replacements] of Object.entries(state.tsAliases.paths ?? {})) {
    const starIdx = pattern.indexOf('*');
    if (starIdx === -1 && pattern === specifier) {
      for (const repl of replacements) {
        const hit = probeCandidateFile(path.resolve(baseDir, repl), state.knownFiles);
        if (hit) return hit;
      }
      continue;
    }
    if (starIdx === -1) continue;
    const prefix = pattern.slice(0, starIdx);
    const suffix = pattern.slice(starIdx + 1);
    if (!specifier.startsWith(prefix) || !specifier.endsWith(suffix)) continue;
    const captured = specifier.slice(prefix.length, specifier.length - suffix.length);
    for (const repl of replacements) {
      const hit = probeCandidateFile(path.resolve(baseDir, repl.replace('*', captured)), state.knownFiles);
      if (hit) return hit;
    }
  }
  return null;
}

function findEnclosingPackageSrc(fromFile, absRoot) {
  let cursor = path.dirname(path.resolve(fromFile));
  while (cursor.startsWith(absRoot) && cursor !== absRoot) {
    if (fs.existsSync(path.join(cursor, 'package.json'))) return path.join(cursor, 'src');
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return null;
}

function resolveAtSlashHeuristic(fromFile, specifier, state) {
  const subPath = specifier.slice(AT_PREFIX_LEN);
  const pkgSrc = findEnclosingPackageSrc(fromFile, state.absRoot);
  const roots = [pkgSrc, path.join(state.absRoot, 'src'), path.join(state.absRoot, 'frontend', 'src')].filter(Boolean);
  for (const srcRoot of roots) {
    const hit = probeCandidateFile(path.join(String(srcRoot), subPath), state.knownFiles);
    if (hit) return hit;
  }
  return null;
}

function probePackageDirEntry(pkgDirAbs, subPath, knownFiles) {
  const targets = subPath
    ? [path.join(pkgDirAbs, 'src', subPath), path.join(pkgDirAbs, subPath)]
    : [path.join(pkgDirAbs, 'src', 'index'), path.join(pkgDirAbs, 'index')];
  for (const target of targets) {
    const hit = probeCandidateFile(target, knownFiles);
    if (hit) return hit;
  }
  return null;
}

function resolveWorkspacePackageImport(specifier, state) {
  const match = specifier.match(SCOPED_PACKAGE_RE) ?? specifier.match(UNSCOPED_PACKAGE_RE);
  if (!match) return null;
  const pkgName = match[1];
  const subPath = match[2] ?? '';
  if (state.workspaceMap instanceof Map && state.workspaceMap.has(pkgName)) {
    const mappedHit = probePackageDirEntry(path.resolve(state.absRoot, state.workspaceMap.get(pkgName)), subPath, state.knownFiles);
    if (mappedHit) return mappedHit;
  }
  const shortName = pkgName.includes('/') ? pkgName.split('/')[1] : pkgName;
  for (const container of CONTAINER_DIRS) {
    const candidatePkgDir = path.join(state.absRoot, container, shortName);
    const hit = probePackageDirEntry(candidatePkgDir, subPath, state.knownFiles);
    if (hit) return hit;
  }
  return null;
}

/**
 * Resolve um especificador de import JS/TS (relativo NodeNext, `tsconfig.json` `paths`, `@/` ou pacote workspace).
 * Exemplo: const target = resolveJsTsImportPath(callerFile, '@/infra/db', { repoRoot });
 * @param {string} fromFile
 * @param {string} specifier
 * @param {{ repoRoot: string; knownFiles?: Set<string> | null; tsAliases?: { baseUrl: string; paths: Record<string, string[]> } | null; workspaceMap?: Map<string, string> | null }} ctx
 * @returns {string | null}
 */
export function resolveJsTsImportPath(fromFile, specifier, ctx) {
  if (!specifier || specifier.startsWith('node:')) return null;
  const absRoot = path.resolve(ctx.repoRoot);
  const knownFiles = ctx.knownFiles ?? null;
  if (specifier.startsWith('.')) {
    return probeCandidateFile(path.resolve(path.dirname(fromFile), specifier), knownFiles);
  }
  const state = {
    absRoot,
    knownFiles,
    tsAliases: ctx.tsAliases ?? loadTsConfigAliases(absRoot),
    workspaceMap: ctx.workspaceMap ?? null,
  };
  const aliasHit = resolveViaTsConfigPaths(specifier, state);
  if (aliasHit) return aliasHit;
  if (specifier.startsWith('@/')) {
    return resolveAtSlashHeuristic(fromFile, specifier, state);
  }
  return resolveWorkspacePackageImport(specifier, state);
}
