#!/usr/bin/env node
// @ts-check
/**
 * templates/scripts/check-architecture-boundaries.mjs — Sensor Zero-Deps de Fronteiras Arquiteturais (JS/TS)
 *
 * Detecta violações de camadas (ex.: domain/core importando infra/ui) e ciclos de dependência
 * em projetos JavaScript/TypeScript sem exigir dependency-cruiser ou pacotes externos.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverWorkspaceDirs, loadTsConfigAliases, readJsoncSafe, resolveJsTsImportPath } from './aegis-project-topology.mjs';

const JS_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const JS_EXT_SET = new Set(JS_EXTENSIONS);
const IGNORED_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', '.nuxt', 'out', 'coverage', '.turbo',
  '.opencode', '.claude', '.cursor', '.kiro', '.agents', '.agent', '.gemini',
]);
const DEFAULT_SOURCE_DIRS = ['src', 'app', 'frontend/src', 'backend/src', 'packages', 'apps'];
const DEFAULT_PURE_LAYERS = ['domain', 'core', 'schemas', 'contracts', 'types'];
const DEFAULT_UPPER_LAYERS = ['infra', 'infrastructure', 'ui', 'components', 'pages', 'views', 'adapters', 'controllers', 'routes', 'presentation'];
const TEST_FILE_RE = /\.(?:test|spec|stories)\.[cm]?[jt]sx?$|\.d\.ts$/i;
const IMPORT_FROM_RE = /\b(?:import|export)\s+(type\s+)?(?!['"])[^;]*?\bfrom\s*['"]([^'"]+)['"]/g;
const SIDE_EFFECT_IMPORT_RE = /\bimport\s*['"]([^'"]+)['"]/g;
const DYNAMIC_OR_REQUIRE_RE = /\b(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

/**
 * @typedef {{ fromLayer: string; forbiddenLayers: string[] }} BoundaryRule
 * @typedef {{ sourceDirs: string[]; rules: BoundaryRule[]; checkCycles: boolean }} BoundaryConfig
 */

function readBoundaryConfig(rootDir) {
  const fallbackRules = DEFAULT_PURE_LAYERS.map((layer) => ({ fromLayer: layer, forbiddenLayers: DEFAULT_UPPER_LAYERS }));
  /** @type {BoundaryConfig} */
  const defaults = { sourceDirs: DEFAULT_SOURCE_DIRS, rules: fallbackRules, checkCycles: true };
  const cfgPath = path.join(rootDir, 'harness.config.json');
  const cfg = readJsoncSafe(cfgPath, null);
  const raw = cfg?.architectureBoundaries;
  if (!raw || typeof raw !== 'object') return defaults;
  const pureLayers = Array.isArray(raw.pureLayers) ? raw.pureLayers.map(String) : DEFAULT_PURE_LAYERS;
  const upperLayers = Array.isArray(raw.upperLayers) ? raw.upperLayers.map(String) : DEFAULT_UPPER_LAYERS;
  const rules = Array.isArray(raw.rules)
    ? raw.rules
    : pureLayers.map((layer) => ({ fromLayer: layer, forbiddenLayers: upperLayers }));
  return {
    sourceDirs: Array.isArray(raw.sourceDirs) ? raw.sourceDirs.map(String) : DEFAULT_SOURCE_DIRS,
    rules,
    checkCycles: raw.checkCycles !== false,
  };
}

function walkJsFiles(dirPath, includeTests = false) {
  if (!fs.existsSync(dirPath)) return [];
  /** @type {string[]} */
  const collected = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue;
    if (!includeTests && entry.name === '__tests__') continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      collected.push(...walkJsFiles(full, includeTests));
      continue;
    }
    if (!entry.isFile() || !JS_EXT_SET.has(path.extname(entry.name))) continue;
    if (!includeTests && TEST_FILE_RE.test(entry.name)) continue;
    collected.push(full);
  }
  return collected;
}

/**
 * Coleta arquivos JS/TS recursivamente a partir de diretórios relativos à raiz do projeto.
 * @param {string} rootDir
 * @param {string[]} sourceDirs
 * @param {boolean} [includeTests]
 */
export function collectJsFilesInDirs(rootDir, sourceDirs, includeTests = false) {
  /** @type {string[]} */
  const files = [];
  for (const rel of sourceDirs) {
    const abs = path.join(rootDir, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) files.push(...walkJsFiles(abs, includeTests));
  }
  return Array.from(new Set(files)).sort();
}

/**
 * Remove comentários de linha e bloco de código JS/TS.
 * @param {string} source
 */
export function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
}

function extractModuleImports(source) {
  const cleaned = stripJsComments(source);
  /** @type {Array<{ specifier: string; isTypeOnly: boolean }>} */
  const imports = [];
  for (const match of cleaned.matchAll(IMPORT_FROM_RE)) {
    imports.push({ specifier: match[2], isTypeOnly: Boolean(match[1]) });
  }
  for (const match of cleaned.matchAll(SIDE_EFFECT_IMPORT_RE)) {
    imports.push({ specifier: match[1], isTypeOnly: false });
  }
  for (const match of cleaned.matchAll(DYNAMIC_OR_REQUIRE_RE)) {
    imports.push({ specifier: match[1], isTypeOnly: false });
  }
  return imports;
}

/**
 * Constrói um mapa `packageName -> relativeDir` para pacotes de workspace descobertos no repositório.
 * Exemplo: const wsMap = buildWorkspacePackageMap(rootDir);
 * @param {string} rootDir
 * @returns {Map<string, string>}
 */
export function buildWorkspacePackageMap(rootDir) {
  const wsMap = new Map();
  for (const relDir of discoverWorkspaceDirs(rootDir, { includeContainers: true })) {
    const pkg = readJsoncSafe(path.join(rootDir, relDir, 'package.json'), null);
    if (typeof pkg?.name === 'string' && pkg.name.trim()) {
      wsMap.set(pkg.name.trim(), relDir);
    }
  }
  return wsMap;
}

/**
 * Resolve um especificador de import relativo JS/TS (incluindo mapeamento `.js` → `.ts`/`.tsx`).
 * @param {string} fromFile
 * @param {string} specifier
 */
export function resolveRelativeImport(fromFile, specifier) {
  if (!specifier || !specifier.startsWith('.')) return null;
  return resolveJsTsImportPath(fromFile, specifier, { repoRoot: path.dirname(fromFile) });
}

function detectFileLayer(relPath, knownLayers) {
  const segments = relPath.replace(/\\/g, '/').toLowerCase().split('/');
  segments.pop();
  for (const seg of segments) {
    if (knownLayers.has(seg)) return seg;
  }
  return '';
}

function canonicalizeCycle(cycleNodes) {
  const core = cycleNodes.slice(0, -1);
  let minIdx = 0;
  for (let i = 1; i < core.length; i++) {
    if (core[i] < core[minIdx]) minIdx = i;
  }
  const rotated = [...core.slice(minIdx), ...core.slice(0, minIdx)];
  return [...rotated, rotated[0]].join(' -> ');
}

function detectImportCycles(graph) {
  const visited = new Set();
  const stack = new Set();
  /** @type {string[]} */
  const trail = [];
  /** @type {Set<string>} */
  const cycles = new Set();

  function dfs(node) {
    visited.add(node);
    stack.add(node);
    trail.push(node);
    for (const neighbor of graph.get(node) ?? []) {
      if (stack.has(neighbor)) {
        const startIdx = trail.indexOf(neighbor);
        cycles.add(canonicalizeCycle([...trail.slice(startIdx), neighbor]));
      } else if (!visited.has(neighbor)) {
        dfs(neighbor);
      }
    }
    trail.pop();
    stack.delete(node);
  }

  for (const node of graph.keys()) {
    if (!visited.has(node)) dfs(node);
  }
  return Array.from(cycles).sort();
}

function buildKnownLayerSet(rules) {
  const layers = new Set();
  for (const rule of rules) {
    layers.add(String(rule.fromLayer).toLowerCase());
    for (const forbidden of rule.forbiddenLayers ?? []) layers.add(String(forbidden).toLowerCase());
  }
  return layers;
}

function findForbiddenLayersMap(rules) {
  /** @type {Map<string, Set<string>>} */
  const map = new Map();
  for (const rule of rules) {
    const key = String(rule.fromLayer).toLowerCase();
    const existing = map.get(key) ?? new Set();
    for (const forbidden of rule.forbiddenLayers ?? []) existing.add(String(forbidden).toLowerCase());
    map.set(key, existing);
  }
  return map;
}

function inspectFileBoundaries({ file, rootDir, knownLayers, forbiddenMap, resolveCtx }) {
  const srcRel = path.relative(rootDir, file).replace(/\\/g, '/');
  const srcLayer = detectFileLayer(srcRel, knownLayers);
  const forbidden = forbiddenMap.get(srcLayer);
  /** @type {Set<string>} */
  const deps = new Set();
  /** @type {string[]} */
  const violations = [];
  for (const imp of extractModuleImports(fs.readFileSync(file, 'utf8'))) {
    const resolved = resolveJsTsImportPath(file, imp.specifier, resolveCtx);
    if (!resolved) continue;
    const tgtRel = path.relative(rootDir, resolved).replace(/\\/g, '/');
    if (tgtRel.startsWith('..')) continue;
    if (!imp.isTypeOnly) deps.add(tgtRel);
    const tgtLayer = detectFileLayer(tgtRel, knownLayers);
    if (forbidden && tgtLayer && forbidden.has(tgtLayer)) {
      violations.push(`[BOUNDARY VIOLATION] ${srcRel} (${srcLayer}) -> ${tgtRel} (${tgtLayer})`);
    }
  }
  return { srcRel, deps, violations };
}

/**
 * Executa a verificação zero-deps de fronteiras arquiteturais e ciclos de importação em JS/TS.
 * Exemplo: const report = checkJsArchitectureBoundaries(process.cwd());
 * @param {string} [rootDir]
 */
export function checkJsArchitectureBoundaries(rootDir = process.cwd()) {
  const absRoot = path.resolve(rootDir);
  const cfg = readBoundaryConfig(absRoot);
  const files = collectJsFilesInDirs(absRoot, cfg.sourceDirs, false);
  const resolveCtx = {
    repoRoot: absRoot,
    knownFiles: new Set(files.map((f) => path.resolve(f))),
    tsAliases: loadTsConfigAliases(absRoot),
    workspaceMap: buildWorkspacePackageMap(absRoot),
  };
  const knownLayers = buildKnownLayerSet(cfg.rules);
  const forbiddenMap = findForbiddenLayersMap(cfg.rules);
  /** @type {Map<string, Set<string>>} */
  const valueGraph = new Map();
  /** @type {string[]} */
  const violations = [];

  for (const file of files) {
    const inspected = inspectFileBoundaries({ file, rootDir: absRoot, knownLayers, forbiddenMap, resolveCtx });
    valueGraph.set(inspected.srcRel, inspected.deps);
    violations.push(...inspected.violations);
  }

  const cycles = cfg.checkCycles ? detectImportCycles(valueGraph) : [];
  return { ok: violations.length === 0 && cycles.length === 0, scannedFiles: files.length, violations, cycles };
}

function runCli() {
  const report = checkJsArchitectureBoundaries(process.cwd());
  if (!report.ok) {
    for (const item of report.violations) process.stderr.write(`${item}\n`);
    for (const cycle of report.cycles) process.stderr.write(`[CIRCULAR DEPENDENCY] ${cycle}\n`);
    process.stderr.write(`❌ [Architecture Boundaries] ${report.violations.length} violação(ões) e ${report.cycles.length} ciclo(s) detectado(s).\n`);
    process.exit(1);
  }
  process.stdout.write(`✅ [Architecture Boundaries] ${report.scannedFiles} arquivo(s) JS/TS verificado(s); 0 violações de camada e 0 ciclos.\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  runCli();
}
