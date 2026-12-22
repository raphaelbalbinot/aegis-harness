import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { isDirectCliExecution } from './aegis-modules.mjs';
import {
  readHeadShaOrUnborn,
  readJsonSafe,
  resolveGitDir,
  writeJsonAtomic,
} from './aegis-runtime-core.mjs';
import {
  POLYGLOT_IGNORED_DIRS,
  POLYGLOT_SCAN_EXTENSIONS,
  extractPolyglotSymbols,
  formatPolyglotTestCommand,
  indexPolyglotDependencies,
  isPolyglotTestFile,
} from './blast-radius-polyglot.mjs';
import {
  classifyRepoFile,
  discoverWorkspaceDirs,
  loadTsConfigAliases,
  readJsoncSafe,
  resolveJsTsImportPath,
} from './aegis-project-topology.mjs';
import {
  WEB_FRONTEND_SKILLS,
  classifyTargetContext,
  computeCeremonyTier,
  computeDocsUpdateScope,
  computeRecommendedSkills,
  evaluateScopeHeterogeneity,
  formatCompactBlastPayload,
  formatGoldfishDossierMarkdown,
  isDocOrChoreFile,
  isSecuritySurfaceFile,
  normalizeRepoRelativePath,
  printHumanReadableBlastRadius,
  resolveActiveRoot,
  resolveDefaultRootDir,
  resolveTierGateFlags,
} from './blast-radius-heuristics.mjs';

import {
  CODE_MAP_DEFAULT_LIMIT,
  CODE_MAP_MAX_LIMIT,
  discoverCodeMap,
  formatDiscoverHumanReadable,
  syncCodeMapIndex,
} from './aegis-code-map.mjs';
import {
  NATIVE_AEGIS_HUB_NAMES,
  buildProjectHubIndex,
  inspectProjectSkillsAndRules,
} from './aegis-hub-index.mjs';
import { matchLessonsForFiles } from './aegis-lessons.mjs';

export {
  NATIVE_AEGIS_HUB_NAMES,
  WEB_FRONTEND_SKILLS,
  buildProjectHubIndex,
  computeCeremonyTier,
  computeRecommendedSkills,
  discoverCodeMap,
  formatCompactBlastPayload,
  formatGoldfishDossierMarkdown,
  inspectProjectSkillsAndRules,
  isDocOrChoreFile,
  isSecuritySurfaceFile,
  resolveDefaultRootDir,
  syncCodeMapIndex,
};

const BYTES_PER_KB = 1024;
const MAX_SOURCE_FILE_BYTES = BYTES_PER_KB * BYTES_PER_KB;
const GIT_LIST_MAX_BUFFER = 64 * BYTES_PER_KB * BYTES_PER_KB;
const MIN_SEARCH_TOKEN_LENGTH = 6;
const MAX_SAMPLE_FILES = 10;

const GRAPH_ROOT_MAP = new WeakMap();
const GRAPH_HEAD_INDEX_MAP = new WeakMap();
const WINDOWS_DRIVE_PREFIX_REGEX = /^[A-Za-z]:/;
const UNSAFE_CONTROL_CHARS_REGEX = /[\0\r\n]/;
const NTFS_TRAILING_DOT_OR_SPACE_REGEX = /[.\s]$/;
const RESERVED_ISSUE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const JS_TS_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);

/**
 * Registra atomicamente o resultado determinístico do Blast Radius em `<gitDir>/aegis-gate-stamp.json` preservando `headSha` (GF-01, GF-06).
 * Exemplo: recordBlastRadiusStamp(process.cwd(), { ceremonyTier: 'XS_EXPRESS', planGoldfishRequired: false });
 * @param {string} repoRoot
 * @param {Record<string, any>} evaluation
 */
export function recordBlastRadiusStamp(repoRoot, evaluation) {
  if (!fs.existsSync(path.join(repoRoot, '.git'))) return;
  let gitDir = '';
  try {
    gitDir = resolveGitDir(repoRoot);
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'blast_stamp_gitdir_skip', repoRoot, error: String(err) })}\n`);
    }
    return;
  }
  const stampPath = path.join(gitDir, 'aegis-gate-stamp.json');
  const headSha = readHeadShaOrUnborn(repoRoot);
  const current = readJsonSafe(stampPath, {});
  const keepCurrent = current && typeof current === 'object' && (!current.headSha || current.headSha === headSha);
  const updated = {
    ...(keepCurrent ? current : {}),
    headSha,
    blastRadiusEvaluation: { ...evaluation, evaluatedAt: Date.now() },
  };
  writeJsonAtomic(stampPath, updated);
}

const SCAN_EXTENSIONS = POLYGLOT_SCAN_EXTENSIONS;
const RESOLVE_EXTENSIONS = [
  '', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.md', '.php',
  '/index.ts', '/index.tsx', '/index.js', '/index.mjs', '/index.cjs', '/index.php',
];
const TARGET_SEARCH_PREFIXES = [
  '', 'src/', 'lib/', 'bin/', 'app/', 'pkg/', 'cmd/', 'internal/',
  'templates/', 'frontend/', 'frontend/src/', 'backend/', 'backend/src/', 'scripts/',
];
const IGNORED_DIRS = POLYGLOT_IGNORED_DIRS;

const IMPORT_EXPORT_REGEX = /(?:import\s+(?:[\s\S]*?from\s+)?|export\s+(?:[\s\S]*?from\s+)|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g;
const NAMED_IMPORT_REGEX = /import\s+(?:type\s+)?\{([\s\S]*?)\}\s*from\s*['"]([^'"]+)['"]/g;
const REEXPORT_FROM_REGEX = /export\s+(?:type\s+)?(\*|\{[\s\S]*?\})\s*from\s*['"]([^'"]+)['"]/g;
const LATE_EXPORT_BLOCK_REGEX = /export\s+(?:type\s+)?\{([^}]+)\}(?!\s*from)/g;
const DIRECT_EXPORT_LINE_REGEX = /^\s*export\s+(?:default\s+)?(?:async\s+)?(function|const|let|interface|type|class|enum)\s+([A-Za-z0-9_$]+)/;

function isEligibleSourceFile(fullPath) {
  try {
    const stat = fs.lstatSync(fullPath);
    return !stat.isSymbolicLink() && stat.isFile() && stat.size <= MAX_SOURCE_FILE_BYTES;
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'stat_skip', fullPath, error: String(err) })}\n`);
    }
    return false;
  }
}

function listSourceFilesViaGit(dir) {
  if (!fs.existsSync(path.join(dir, '.git'))) return null;
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
      maxBuffer: GIT_LIST_MAX_BUFFER,
    });
    if (!out) return [];
    const results = [];
    for (const rel of out.split('\0')) {
      if (!rel) continue;
      const norm = rel.replace(/\\/g, '/');
      if (norm.split('/').some((seg) => IGNORED_DIRS.has(seg))) continue;
      if (!SCAN_EXTENSIONS.includes(path.extname(norm).toLowerCase())) continue;
      const fullPath = path.join(dir, norm);
      if (isEligibleSourceFile(fullPath)) results.push(fullPath);
    }
    return results;
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'git_ls_fallback', dir, error: String(err) })}\n`);
    }
    return null;
  }
}

function walkDirectorySourceFiles(dir) {
  /** @type {string[]} */
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkDirectorySourceFiles(fullPath));
    } else if (entry.isFile() && SCAN_EXTENSIONS.includes(path.extname(entry.name).toLowerCase()) && isEligibleSourceFile(fullPath)) {
      results.push(fullPath);
    }
  }
  return results;
}

function getAllSourceFiles(dir) {
  return listSourceFilesViaGit(dir) ?? walkDirectorySourceFiles(dir);
}

function buildBlastWorkspaceMap(activeRootDir) {
  const wsMap = new Map();
  for (const relDir of discoverWorkspaceDirs(activeRootDir, { includeContainers: true })) {
    const pkg = readJsoncSafe(path.join(activeRootDir, relDir, 'package.json'), null);
    if (typeof pkg?.name === 'string' && pkg.name.trim()) {
      wsMap.set(pkg.name.trim(), relDir);
    }
  }
  return wsMap;
}

function resolveFallbackScopedSubdir(importStr, activeRootDir, knownFiles) {
  const scopedMatch = importStr.match(/^@[^/]+\/([^/]+)(?:\/(.+))?$/);
  if (!scopedMatch) return null;
  const subPath = scopedMatch[2] ?? 'index';
  const candidate = path.join(activeRootDir, scopedMatch[1], 'src', subPath);
  for (const ext of RESOLVE_EXTENSIONS) {
    const full = path.resolve(candidate + ext);
    if (knownFiles.has(full) || (fs.existsSync(full) && fs.statSync(full).isFile())) return full;
  }
  return null;
}

function resolveImportPath(importStr, sourceFilePath, resolveCtx) {
  if (!importStr || importStr.startsWith('node:')) return null;
  const resolved = resolveJsTsImportPath(sourceFilePath, importStr, resolveCtx);
  if (resolved) return resolved;
  if (importStr.startsWith('@')) return resolveFallbackScopedSubdir(importStr, resolveCtx.repoRoot, resolveCtx.knownFiles);
  return null;
}

function computeLineNumberAtOffset(content, charIndex) {
  return content.slice(0, charIndex).split(/\r?\n/).length;
}

function parseCanonicalSymbolName(rawSpecifier) {
  const cleaned = rawSpecifier.trim().replace(/^type\s+/, '').trim();
  if (!cleaned) return '';
  return (cleaned.split(/\s+as\s+/)[0] ?? '').trim();
}

function parseExportedAliasName(rawSpecifier) {
  const cleaned = rawSpecifier.trim().replace(/^type\s+/, '').trim();
  if (!cleaned) return '';
  const parts = cleaned.split(/\s+as\s+/);
  return (parts[1] ?? parts[0] ?? '').trim();
}

function addLateExportSpecifiers(symbolMap, rawSpecifiers, blockLine) {
  for (const token of rawSpecifiers.split(',')) {
    const exportedName = parseExportedAliasName(token);
    if (exportedName && !symbolMap.has(exportedName)) {
      symbolMap.set(exportedName, { name: exportedName, kind: 'reexport', line: blockLine });
    }
  }
}

function extractJsExportedSymbols(content) {
  const symbolMap = new Map();
  const lines = content.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx += 1) {
    const match = lines[idx].match(DIRECT_EXPORT_LINE_REGEX);
    if (match && !symbolMap.has(match[2])) {
      symbolMap.set(match[2], { name: match[2], kind: match[1], line: idx + 1 });
    }
  }
  LATE_EXPORT_BLOCK_REGEX.lastIndex = 0;
  let blockMatch;
  while ((blockMatch = LATE_EXPORT_BLOCK_REGEX.exec(content)) !== null) {
    addLateExportSpecifiers(symbolMap, blockMatch[1], computeLineNumberAtOffset(content, blockMatch.index));
  }
  return Array.from(symbolMap.values());
}

function extractNodeSymbolsByExtension(normPath, content) {
  const ext = path.extname(normPath).toLowerCase();
  if (ext === '.md') return [];
  if (JS_TS_EXTENSIONS.has(ext)) return extractJsExportedSymbols(content);
  return extractPolyglotSymbols(normPath, content);
}

function recordNamedImportSpecifiers(recordSpec) {
  const { node, resolvedNorm, rawSpecifiers, importLine } = recordSpec;
  const existing = node.importedSymbolsBySource.get(resolvedNorm) ?? { symbols: new Set(), line: importLine };
  existing.line = Math.min(existing.line, importLine);
  for (const token of rawSpecifiers.split(',')) {
    const symName = parseCanonicalSymbolName(token);
    if (symName) existing.symbols.add(symName);
  }
  node.importedSymbolsBySource.set(resolvedNorm, existing);
}

function indexNodeNamedSymbolsAndReExports(node, fileMap, resolveCtx) {
  NAMED_IMPORT_REGEX.lastIndex = 0;
  let namedMatch;
  while ((namedMatch = NAMED_IMPORT_REGEX.exec(node.content)) !== null) {
    const resolved = resolveImportPath(namedMatch[2], node.absolute, resolveCtx);
    if (!resolved) continue;
    const resolvedNorm = path.relative(resolveCtx.repoRoot, resolved).replace(/\\/g, '/');
    if (!fileMap.has(resolvedNorm)) continue;
    const importLine = computeLineNumberAtOffset(node.content, namedMatch.index);
    recordNamedImportSpecifiers({ node, resolvedNorm, rawSpecifiers: namedMatch[1], importLine });
  }
  REEXPORT_FROM_REGEX.lastIndex = 0;
  let reExportMatch;
  while ((reExportMatch = REEXPORT_FROM_REGEX.exec(node.content)) !== null) {
    const resolved = resolveImportPath(reExportMatch[2], node.absolute, resolveCtx);
    if (!resolved) continue;
    const resolvedNorm = path.relative(resolveCtx.repoRoot, resolved).replace(/\\/g, '/');
    if (fileMap.has(resolvedNorm)) node.reExportTargets.add(resolvedNorm);
  }
}

function ensureAssetNodeInMap({ resolvedNorm, resolvedAbs, fileMap, repoRoot }) {
  if (fileMap.has(resolvedNorm)) return fileMap.get(resolvedNorm);
  if (!resolvedNorm || resolvedNorm.startsWith('..') || path.isAbsolute(resolvedNorm)) return null;
  if (fs.existsSync(resolvedAbs) && isEligibleSourceFile(resolvedAbs)) {
    const diskNode = createGraphNode(resolvedAbs, repoRoot);
    fileMap.set(resolvedNorm, diskNode);
    return diskNode;
  }
  const assetNode = createExplicitGraphNode(resolvedNorm, repoRoot);
  assetNode.absolute = resolvedAbs;
  fileMap.set(resolvedNorm, assetNode);
  return assetNode;
}

function indexJsTsNodeImports(node, fileMap, resolveCtx) {
  if (!JS_TS_EXTENSIONS.has(path.extname(node.path).toLowerCase())) return;
  IMPORT_EXPORT_REGEX.lastIndex = 0;
  let match;
  while ((match = IMPORT_EXPORT_REGEX.exec(node.content)) !== null) {
    const resolved = resolveImportPath(match[1], node.absolute, resolveCtx);
    if (!resolved) continue;
    const resolvedNorm = path.relative(resolveCtx.repoRoot, resolved).replace(/\\/g, '/');
    const targetNode = ensureAssetNodeInMap({ resolvedNorm, resolvedAbs: resolved, fileMap, repoRoot: resolveCtx.repoRoot });
    if (targetNode && resolvedNorm !== node.path) {
      node.imports.add(resolvedNorm);
      targetNode.importedBy.add(node.path);
    }
  }
  indexNodeNamedSymbolsAndReExports(node, fileMap, resolveCtx);
}

function collectReachableReExportTargets(barrelPath, fileMap) {
  const visited = new Set([barrelPath]);
  const queue = Array.from(fileMap.get(barrelPath)?.reExportTargets ?? []);
  const targets = [];
  while (queue.length > 0) {
    const nextPath = queue.shift();
    if (!nextPath || visited.has(nextPath) || !fileMap.has(nextPath)) continue;
    visited.add(nextPath);
    targets.push(nextPath);
    for (const nested of fileMap.get(nextPath).reExportTargets) {
      if (!visited.has(nested)) queue.push(nested);
    }
  }
  return targets;
}

function attachConsumerAcrossBarrel(linkSpec) {
  const { consumerNorm, barrelNode, targetNorm, targetNode, fileMap } = linkSpec;
  const consumerNode = fileMap.get(consumerNorm);
  if (!consumerNode || consumerNorm === targetNorm) return;
  const viaBarrel = consumerNode.importedSymbolsBySource.get(barrelNode.path);
  if (viaBarrel && barrelNode.reExportTargets.size > 1 && targetNode.exportedSymbols.length > 0) {
    const matched = targetNode.exportedSymbols.map((/** @type {{ name: string }} */ s) => s.name).filter((n) => viaBarrel.symbols.has(n));
    if (matched.length === 0) return;
    targetNode.importedBy.add(consumerNorm);
    consumerNode.imports.add(targetNorm);
    consumerNode.importedSymbolsBySource.set(targetNorm, { symbols: new Set(matched), line: viaBarrel.line });
    return;
  }
  targetNode.importedBy.add(consumerNorm);
  if (viaBarrel && !consumerNode.importedSymbolsBySource.has(targetNorm)) {
    consumerNode.importedSymbolsBySource.set(targetNorm, viaBarrel);
  }
}

function propagateSingleBarrelNode(barrelNode, fileMap) {
  const reachableTargets = collectReachableReExportTargets(barrelNode.path, fileMap);
  const consumers = Array.from(barrelNode.importedBy);
  for (const targetNorm of reachableTargets) {
    const targetNode = fileMap.get(targetNorm);
    if (!targetNode) continue;
    for (const consumerNorm of consumers) {
      attachConsumerAcrossBarrel({ consumerNorm, barrelNode, targetNorm, targetNode, fileMap });
    }
  }
}

function propagateBarrelReExports(fileMap) {
  for (const barrelNode of fileMap.values()) {
    if (barrelNode.reExportTargets.size > 0) {
      propagateSingleBarrelNode(barrelNode, fileMap);
    }
  }
}

function buildInspectionSearchTokens(normPath) {
  const segments = normPath.split('/');
  const tokens = new Set([normPath]);
  if (segments.length >= 2) tokens.add(segments.slice(1).join('/'));
  if (segments.length >= 3) tokens.add(segments.slice(-3).join('/'));
  const baseName = segments[segments.length - 1] ?? '';
  if (segments.length >= 2 && !['page.tsx', 'route.ts', 'layout.tsx', 'index.ts'].includes(baseName)) {
    tokens.add(segments.slice(-2).join('/'));
  }
  return Array.from(tokens).filter((t) => t.length >= MIN_SEARCH_TOKEN_LENGTH);
}

function attachInspectingTestsToNode(targetNode, tokens, testNodes) {
  for (const testNode of testNodes) {
    if (tokens.some((tok) => testNode.content.includes(tok))) {
      targetNode.importedBy.add(testNode.path);
    }
  }
}

function indexSourceInspectingTests(fileMap) {
  const testNodes = Array.from(fileMap.values()).filter(
    (n) => n.isTest && (n.content.includes('readFileSync') || n.content.includes('readRepoFile')),
  );
  if (testNodes.length === 0) return;
  for (const [targetNorm, targetNode] of fileMap.entries()) {
    if (!targetNode.isTest) {
      attachInspectingTestsToNode(targetNode, buildInspectionSearchTokens(targetNorm), testNodes);
    }
  }
}

function readBoundedUtf8(filePath) {
  if (!isEligibleSourceFile(filePath)) return '';
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'read_node_skip', filePath, error: String(err) })}\n`);
    }
    return '';
  }
}

function resolveNodeTestClassification(norm) {
  const polyFlags = isPolyglotTestFile(norm);
  const topoFlags = classifyRepoFile(norm);
  const isE2E = polyFlags.isE2E || topoFlags.isE2E;
  const isTest = polyFlags.isTest || topoFlags.isTest;
  const isVitest = polyFlags.isUnitTest || (topoFlags.isTest && !topoFlags.isE2E);
  return { isVitest, isE2E, isTest };
}

function createGraphNode(file, activeRootDir) {
  const norm = path.relative(activeRootDir, file).replace(/\\/g, '/');
  const content = readBoundedUtf8(file);
  const testFlags = resolveNodeTestClassification(norm);
  return {
    path: norm,
    absolute: file,
    content,
    imports: new Set(),
    importedBy: new Set(),
    reExportTargets: new Set(),
    exportedSymbols: extractNodeSymbolsByExtension(norm, content),
    importedSymbolsBySource: new Map(),
    isVitest: testFlags.isVitest,
    isE2E: testFlags.isE2E,
    isTest: testFlags.isTest,
  };
}

/**
 * Constrói e retorna o mapa completo do grafo de dependências políglota nas 10 stacks do repositório.
 * Exemplo: const fileMap = buildGraph(process.cwd());
 * @param {string} [explicitRootDir]
 */
export function buildGraph(explicitRootDir = undefined) {
  const activeRootDir = resolveActiveRoot(explicitRootDir);
  const sourceFiles = getAllSourceFiles(activeRootDir);
  const fileMap = new Map();
  GRAPH_ROOT_MAP.set(fileMap, activeRootDir);
  for (const file of sourceFiles) {
    const node = createGraphNode(file, activeRootDir);
    fileMap.set(node.path, node);
  }
  const resolveCtx = {
    repoRoot: activeRootDir,
    knownFiles: new Set(sourceFiles.map((f) => path.resolve(f))),
    tsAliases: loadTsConfigAliases(activeRootDir),
    workspaceMap: buildBlastWorkspaceMap(activeRootDir),
  };
  const initialNodes = Array.from(fileMap.values());
  for (const node of initialNodes) {
    indexJsTsNodeImports(node, fileMap, resolveCtx);
  }
  indexPolyglotDependencies(fileMap, activeRootDir);
  propagateBarrelReExports(fileMap);
  indexSourceInspectingTests(fileMap);
  return fileMap;
}

function resolveTargetNormPath(rawTargetPath, fileMap) {
  const cleanTarget = normalizeRepoRelativePath(rawTargetPath);
  if (fileMap.has(cleanTarget)) return cleanTarget;
  const candidates = TARGET_SEARCH_PREFIXES.flatMap((prefix) =>
    SCAN_EXTENSIONS.concat(['']).map((ext) => `${prefix}${cleanTarget}${ext}`),
  );
  return candidates.find((candidate) => fileMap.has(candidate)) ?? null;
}

function splitDirectDependents(targetNode, fileMap) {
  const directConsumers = [];
  const directVitest = [];
  const directE2E = [];
  for (const dep of targetNode.importedBy) {
    if (dep === targetNode.path) continue;
    const depNode = fileMap.get(dep);
    if (!depNode) continue;
    if (depNode.isVitest) directVitest.push(dep);
    if (depNode.isE2E) directE2E.push(dep);
    if (!depNode.isVitest && !depNode.isE2E) directConsumers.push(dep);
  }
  return { directConsumers, directVitest, directE2E };
}

function classifyUpstreamNode(upstream, upNode, impactSets) {
  if (upNode.isVitest) impactSets.transitiveVitest.add(upstream);
  if (upNode.isE2E) impactSets.transitiveE2E.add(upstream);
  if (!upNode.isVitest && !upNode.isE2E) {
    impactSets.transitiveConsumers.add(upstream);
    impactSets.queue.push(upstream);
  }
}

function collectTransitiveImpact(foundNorm, directConsumers, fileMap) {
  const impactSets = {
    transitiveConsumers: new Set(),
    transitiveVitest: new Set(),
    transitiveE2E: new Set(),
    queue: [...directConsumers],
  };
  const visited = new Set([foundNorm, ...directConsumers]);
  while (impactSets.queue.length > 0) {
    const current = impactSets.queue.shift();
    for (const upstream of fileMap.get(current)?.importedBy ?? []) {
      if (visited.has(upstream)) continue;
      visited.add(upstream);
      const upNode = fileMap.get(upstream);
      if (upNode) classifyUpstreamNode(upstream, upNode, impactSets);
    }
  }
  return {
    transitiveConsumers: impactSets.transitiveConsumers,
    transitiveVitest: impactSets.transitiveVitest,
    transitiveE2E: impactSets.transitiveE2E,
  };
}

function buildConsumerSymbolMap(foundNorm, directConsumers, fileMap) {
  /** @type {Record<string, { symbols: string[]; line: number }>} */
  const consumerSymbolMap = {};
  for (const consumerNorm of directConsumers) {
    const importEntry = fileMap.get(consumerNorm)?.importedSymbolsBySource.get(foundNorm);
    if (importEntry) {
      consumerSymbolMap[consumerNorm] = {
        symbols: Array.from(importEntry.symbols),
        line: importEntry.line,
      };
    }
  }
  return consumerSymbolMap;
}

function formatRecommendedPlaywrightCommand(impactedE2ESuites) {
  const specSuites = impactedE2ESuites
    .filter((s) => s.endsWith('.spec.ts'))
    .map((s) => (s.startsWith('frontend/') ? s.slice('frontend/'.length) : s));
  return specSuites.length === 0 ? '' : `npx --prefix frontend playwright test ${specSuites.join(' ')}`;
}

function buildTargetMetrics(countsInput) {
  return {
    directConsumersCount: countsInput.directConsumers.length,
    transitiveConsumersCount: countsInput.transitiveConsumers.size,
    impactedTestsCount: countsInput.impactedTestSuites.length,
    impactedE2ECount: countsInput.impactedE2ESuites.length,
  };
}

function createTargetReportObject(ctx) {
  const { foundNorm, targetNode, directConsumers, transitiveConsumers, impactedTestSuites, impactedE2ESuites, fileMap, plannedNewFile } = ctx;
  const isTest = Boolean(targetNode.isTest);
  const graphRoot = GRAPH_ROOT_MAP.get(fileMap) ?? resolveActiveRoot();
  const classified = classifyTargetContext({
    foundNorm,
    isTest,
    repoRoot: graphRoot,
    directConsumers,
    transitiveCount: transitiveConsumers.size,
  });
  return {
    /** @type {string | undefined} */ error: undefined,
    /** @type {string[]} */ availableFilesSample: [],
    target: foundNorm,
    plannedNewFile: Boolean(plannedNewFile),
    isTest,
    ...classified,
    exportedSymbols: targetNode.exportedSymbols ?? [],
    consumerSymbolMap: buildConsumerSymbolMap(foundNorm, directConsumers, fileMap),
    directDependencies: Array.from(targetNode.imports),
    directConsumers,
    transitiveConsumers: Array.from(transitiveConsumers),
    impactedTestSuites,
    impactedE2ESuites,
    recommendedTestCommand: formatPolyglotTestCommand(impactedTestSuites, graphRoot),
    recommendedE2ECommand: formatRecommendedPlaywrightCommand(impactedE2ESuites),
    metrics: buildTargetMetrics({ directConsumers, transitiveConsumers, impactedTestSuites, impactedE2ESuites }),
    /** @type {'DOC_OR_CHORE' | 'XS_EXPRESS' | 'FULL_EGM_DAG'} */ ceremonyTier: 'FULL_EGM_DAG',
  };
}

function buildTargetBlastReport(foundNorm, fileMap, options = {}) {
  const targetNode = fileMap.get(foundNorm);
  const { directConsumers, directVitest, directE2E } = splitDirectDependents(targetNode, fileMap);
  const { transitiveConsumers, transitiveVitest, transitiveE2E } = collectTransitiveImpact(foundNorm, directConsumers, fileMap);
  const impactedTestSuites = Array.from(new Set([...directVitest, ...transitiveVitest]));
  const impactedE2ESuites = Array.from(new Set([...directE2E, ...transitiveE2E]));
  const report = createTargetReportObject({
    foundNorm,
    targetNode,
    directConsumers,
    transitiveConsumers,
    impactedTestSuites,
    impactedE2ESuites,
    fileMap,
    plannedNewFile: Boolean(options?.plannedNewFile),
  });
  report.ceremonyTier = computeCeremonyTier([report], { stopAndWarnTriggered: false });
  Object.assign(report, resolveTierGateFlags(report.ceremonyTier));
  report.recommendedSkills = computeRecommendedSkills([report]);
  const graphRoot = GRAPH_ROOT_MAP.get(fileMap) ?? resolveActiveRoot();
  const hubInfo = inspectProjectSkillsAndRules(graphRoot, [foundNorm]);
  report.projectCustomSkills = hubInfo.projectCustomSkills;
  report.requiredProjectRules = hubInfo.requiredProjectRules;
  return report;
}

function buildSecurityViolationReport(rawTargetPath, reason) {
  return {
    error: `Bloqueio CWE-22 (caminho inválido para --new): ${rawTargetPath} (${reason})`,
    securityViolation: 'CWE-22',
    availableFilesSample: [],
    ceremonyTier: 'FULL_EGM_DAG',
    ...resolveTierGateFlags('FULL_EGM_DAG'),
    recommendedSkills: ['egm-goldfish-review', 'clean-code-audit'],
  };
}

function hasUnsafePathSegments(normPath) {
  const segments = normPath.split('/');
  return segments.some((seg) => {
    if (!seg || seg === '.' || seg === '..') return true;
    if (seg.toLowerCase() === '.git') return true;
    return NTFS_TRAILING_DOT_OR_SPACE_REGEX.test(seg);
  });
}

function comparePlatformPath(candidate, root) {
  if (process.platform === 'win32') return { cmpCandidate: candidate.toLowerCase(), cmpRoot: root.toLowerCase() };
  return { cmpCandidate: candidate, cmpRoot: root };
}

function isWithinRealRoot(absPath, resolvedRoot) {
  const realRoot = fs.realpathSync.native(resolvedRoot);
  let cursor = absPath;
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  const realAncestor = fs.realpathSync.native(cursor);
  const { cmpCandidate, cmpRoot } = comparePlatformPath(realAncestor, realRoot);
  return cmpCandidate === cmpRoot || cmpCandidate.startsWith(`${cmpRoot}${path.sep}`);
}

function validateSafeRepoRelativePath(rawTargetPath, activeRootDir) {
  const rawStr = String(rawTargetPath ?? '');
  if (!rawStr || UNSAFE_CONTROL_CHARS_REGEX.test(rawStr)) return { ok: false, reason: 'vazio ou caractere de controle' };
  if (rawStr.startsWith('/') || rawStr.startsWith('\\\\') || WINDOWS_DRIVE_PREFIX_REGEX.test(rawStr)) {
    return { ok: false, reason: 'caminho absoluto ou drive proibido' };
  }
  if (rawStr.endsWith('/') || rawStr.endsWith('\\')) return { ok: false, reason: 'caminho termina em separador de diretório' };
  const cleaned = rawStr.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  if (!cleaned || hasUnsafePathSegments(cleaned)) return { ok: false, reason: 'segmento proibido (.. / .git / NTFS)' };
  const resolvedRoot = path.resolve(activeRootDir);
  const absPath = path.resolve(resolvedRoot, cleaned);
  const { cmpCandidate, cmpRoot } = comparePlatformPath(absPath, resolvedRoot);
  if (!cmpCandidate.startsWith(`${cmpRoot}${path.sep}`)) return { ok: false, reason: 'fora da raiz do repositório' };
  if (!isWithinRealRoot(absPath, resolvedRoot)) return { ok: false, reason: 'escape por symlink fora do repositório' };
  return { ok: true, normPath: path.relative(resolvedRoot, absPath).replace(/\\/g, '/'), absPath, resolvedRoot };
}

function findCanonicalGraphKey(normPath, fileMap) {
  if (fileMap.has(normPath)) return normPath;
  const targetLower = normPath.toLowerCase();
  for (const key of fileMap.keys()) {
    if (key.toLowerCase() === targetLower) return key;
  }
  return null;
}

function inspectExistingDiskPath(absPath, resolvedRoot) {
  try {
    const stat = fs.lstatSync(absPath);
    if (stat.isSymbolicLink()) return { state: 'FORBIDDEN_CWE22', reason: 'symlink não permitido em --new' };
    if (stat.isDirectory()) return { state: 'FORBIDDEN_CWE22', reason: 'caminho aponta para diretório existente' };
    if (!stat.isFile()) return { state: 'FORBIDDEN_CWE22', reason: 'tipo de entrada não suportado' };
    const realRoot = fs.realpathSync.native(resolvedRoot);
    const realFile = fs.realpathSync.native(absPath);
    const { cmpCandidate, cmpRoot } = comparePlatformPath(realFile, realRoot);
    if (!cmpCandidate.startsWith(`${cmpRoot}${path.sep}`)) {
      return { state: 'FORBIDDEN_CWE22', reason: 'arquivo resolve fora da raiz do repositório' };
    }
    return { state: 'FILE', canonicalNorm: path.relative(realRoot, realFile).replace(/\\/g, '/') };
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err)?.code === 'ENOENT') return { state: 'MISSING' };
    return { state: 'FORBIDDEN_CWE22', reason: String(err) };
  }
}

function getHeadLowercaseIndex(fileMap, resolvedRoot) {
  if (GRAPH_HEAD_INDEX_MAP.has(fileMap)) return GRAPH_HEAD_INDEX_MAP.get(fileMap);
  const index = new Map();
  if (!fs.existsSync(path.join(resolvedRoot, '.git')) || readHeadShaOrUnborn(resolvedRoot) === 'UNBORN') {
    GRAPH_HEAD_INDEX_MAP.set(fileMap, index);
    return index;
  }
  try {
    const raw = execFileSync('git', ['ls-tree', '-r', '-z', '--name-only', 'HEAD'], {
      cwd: resolvedRoot,
      encoding: 'utf8',
      maxBuffer: GIT_LIST_MAX_BUFFER,
      shell: false,
    });
    for (const entry of raw.split('\0')) {
      if (entry) index.set(entry.toLowerCase(), entry);
    }
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'head_index_skip', resolvedRoot, error: String(err) })}\n`);
    }
  }
  GRAPH_HEAD_INDEX_MAP.set(fileMap, index);
  return index;
}

function buildExplicitNodeReport(explicitNorm, fileMap, options) {
  const activeRootDir = options.activeRootDir;
  const extendedMap = new Map(fileMap);
  GRAPH_ROOT_MAP.set(extendedMap, activeRootDir);
  extendedMap.set(explicitNorm, createExplicitGraphNode(explicitNorm, activeRootDir));
  return buildTargetBlastReport(explicitNorm, extendedMap, { plannedNewFile: Boolean(options.plannedNewFile) });
}

function resolvePlannedNewTarget(rawTargetPath, fileMap) {
  const activeRootDir = GRAPH_ROOT_MAP.get(fileMap) ?? resolveActiveRoot();
  const validation = validateSafeRepoRelativePath(rawTargetPath, activeRootDir);
  if (!validation.ok) return buildSecurityViolationReport(rawTargetPath, validation.reason);

  const graphMatch = findCanonicalGraphKey(validation.normPath, fileMap);
  if (graphMatch) return buildTargetBlastReport(graphMatch, fileMap, { plannedNewFile: false });

  const diskState = inspectExistingDiskPath(validation.absPath, validation.resolvedRoot);
  if (diskState.state === 'FORBIDDEN_CWE22') return buildSecurityViolationReport(rawTargetPath, diskState.reason);
  if (diskState.state === 'FILE') {
    const diskGraphKey = findCanonicalGraphKey(diskState.canonicalNorm, fileMap);
    if (diskGraphKey) return buildTargetBlastReport(diskGraphKey, fileMap, { plannedNewFile: false });
    return buildExplicitNodeReport(diskState.canonicalNorm, fileMap, { activeRootDir: validation.resolvedRoot, plannedNewFile: false });
  }

  const headMatch = getHeadLowercaseIndex(fileMap, validation.resolvedRoot).get(validation.normPath.toLowerCase());
  if (headMatch) {
    if (fileMap.has(headMatch)) return buildTargetBlastReport(headMatch, fileMap, { plannedNewFile: false });
    return buildExplicitNodeReport(headMatch, fileMap, { activeRootDir: validation.resolvedRoot, plannedNewFile: false });
  }
  return buildExplicitNodeReport(validation.normPath, fileMap, { activeRootDir: validation.resolvedRoot, plannedNewFile: true });
}

function resolveExplicitRepoFile(rawTargetPath, activeRootDir) {
  const cleanNorm = String(rawTargetPath ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!cleanNorm || cleanNorm.startsWith('/') || cleanNorm.split('/').includes('..')) return null;
  const resolvedRoot = path.resolve(activeRootDir);
  const absPath = path.resolve(resolvedRoot, cleanNorm);
  if (absPath !== resolvedRoot && !absPath.startsWith(`${resolvedRoot}${path.sep}`)) return null;
  if (fs.existsSync(absPath) && isEligibleSourceFile(absPath)) return cleanNorm;
  try {
    execFileSync('git', ['cat-file', '-e', `HEAD:${cleanNorm}`], { cwd: resolvedRoot, stdio: 'ignore', shell: false });
    return cleanNorm;
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'explicit_git_miss', cleanNorm, error: String(err) })}\n`);
    }
    return null;
  }
}

function createExplicitGraphNode(explicitNorm, activeRootDir) {
  const testFlags = resolveNodeTestClassification(explicitNorm);
  return {
    path: explicitNorm,
    absolute: path.resolve(activeRootDir, explicitNorm),
    content: '',
    imports: new Set(),
    importedBy: new Set(),
    reExportTargets: new Set(),
    exportedSymbols: [],
    importedSymbolsBySource: new Map(),
    isVitest: testFlags.isVitest,
    isE2E: testFlags.isE2E,
    isTest: testFlags.isTest,
  };
}

/**
 * Calcula dependentes diretos, transitivos, símbolos exportados, eixo da Regra 1.11 e suítes de teste impactadas por um arquivo-alvo.
 * Exemplo: const report = calculateBlastRadius('src/utils/math.ts', undefined, { plannedNew: true });
 *
 * @param {string} rawTargetPath
 * @param {Map<string, any>} [existingFileMap]
 * @param {{ plannedNew?: boolean }} [options]
 * @returns {Record<string, any>}
 */
export function calculateBlastRadius(rawTargetPath, existingFileMap, options = {}) {
  const fileMap = existingFileMap ?? buildGraph();
  if (options?.plannedNew === true) return resolvePlannedNewTarget(rawTargetPath, fileMap);
  const foundNorm = resolveTargetNormPath(rawTargetPath, fileMap);
  if (foundNorm && fileMap.has(foundNorm)) return buildTargetBlastReport(foundNorm, fileMap);
  const activeRootDir = GRAPH_ROOT_MAP.get(fileMap) ?? resolveActiveRoot();
  const explicitNorm = resolveExplicitRepoFile(rawTargetPath, activeRootDir);
  if (explicitNorm) {
    return buildExplicitNodeReport(explicitNorm, fileMap, { activeRootDir, plannedNewFile: false });
  }
  return {
    error: `Arquivo não encontrado no grafo de código: ${rawTargetPath}`,
    availableFilesSample: Array.from(fileMap.keys()).slice(0, MAX_SAMPLE_FILES),
    ceremonyTier: 'FULL_EGM_DAG',
    ...resolveTierGateFlags('FULL_EGM_DAG'),
    recommendedSkills: ['egm-goldfish-review', 'clean-code-audit'],
  };
}

function createConsolidatedBlastPayload(bundle) {
  const { targets, validReports, ceremonyTier, scopeHeterogeneity, graphRoot } = bundle;
  const allVitestSuites = Array.from(new Set(validReports.flatMap((r) => r.impactedTestSuites ?? [])));
  const allE2ESuites = Array.from(new Set(validReports.flatMap((r) => r.impactedE2ESuites ?? [])));
  const evaluatedTargets = validReports.map((r) => r.target).filter(Boolean);
  const hubInfo = inspectProjectSkillsAndRules(graphRoot, evaluatedTargets);
  return {
    targets,
    plannedNewFiles: validReports.filter((r) => Boolean(r.plannedNewFile)).map((r) => r.target),
    ceremonyTier,
    ...resolveTierGateFlags(ceremonyTier),
    recommendedSkills: computeRecommendedSkills(validReports.map((r) => ({ ...r, ceremonyTier }))),
    projectCustomSkills: hubInfo.projectCustomSkills,
    requiredProjectRules: hubInfo.requiredProjectRules,
    securitySurfaceTouched: validReports.some((r) => Boolean(r.securitySurfaceTouched)),
    relatedDocs: Array.from(new Set(validReports.flatMap((r) => r.relatedDocs ?? []))),
    docsUpdateScope: computeDocsUpdateScope(validReports),
    scopeHeterogeneity,
    consolidatedTestSuites: allVitestSuites,
    consolidatedE2ESuites: allE2ESuites,
    recommendedTestCommand: formatPolyglotTestCommand(allVitestSuites, graphRoot),
    recommendedE2ECommand: formatRecommendedPlaywrightCommand(allE2ESuites),
  };
}

function buildMultiTargetSpecs(targetPaths, plannedNewPaths) {
  /** @type {Map<string, { rawPath: string; plannedNew: boolean }>} */
  const merged = new Map();
  for (const rawPath of targetPaths ?? []) {
    const key = normalizeRepoRelativePath(rawPath).toLowerCase() || String(rawPath);
    if (!merged.has(key)) merged.set(key, { rawPath, plannedNew: false });
  }
  for (const rawPath of plannedNewPaths ?? []) {
    const key = normalizeRepoRelativePath(rawPath).toLowerCase() || String(rawPath);
    merged.set(key, { rawPath, plannedNew: true });
  }
  return Array.from(merged.values());
}

/**
 * Consolida a análise de Blast Radius para múltiplos arquivos-alvo reutilizando uma única construção do grafo.
 * Exemplo: const dossier = calculateMultiTargetBlastRadius(['src/a.ts'], undefined, { plannedNewPaths: ['src/new.ts'] });
 *
 * @param {string[]} targetPaths
 * @param {Map<string, any>} [existingFileMap]
 * @param {{ plannedNewPaths?: string[] }} [options]
 */
export function calculateMultiTargetBlastRadius(targetPaths, existingFileMap, options = {}) {
  const fileMap = existingFileMap ?? buildGraph();
  const graphRoot = GRAPH_ROOT_MAP.get(fileMap) ?? resolveActiveRoot();
  const specs = buildMultiTargetSpecs(targetPaths, options?.plannedNewPaths ?? []);
  const targets = specs.map((spec) => calculateBlastRadius(spec.rawPath, fileMap, { plannedNew: spec.plannedNew }));
  const validReports = targets.filter((t) => !t.error);
  const scopeHeterogeneity = evaluateScopeHeterogeneity(validReports);
  const ceremonyTier = targets.some((t) => Boolean(t.error)) ? 'FULL_EGM_DAG' : computeCeremonyTier(validReports, scopeHeterogeneity);
  return createConsolidatedBlastPayload({ targets, validReports, ceremonyTier, scopeHeterogeneity, graphRoot });
}

function printLine(text = '') {
  process.stdout.write(`${text}\n`);
}

function normalizeSafeIssueId(rawIssue) {
  const clean = String(rawIssue ?? '').trim().replace(/^#/, '');
  if (!clean || RESERVED_ISSUE_KEYS.has(clean)) return '';
  return clean;
}

function readNextCliValue(args, idx, flagName) {
  const next = args[idx + 1];
  if (!next || next.startsWith('-')) return { ok: false, value: '', error: `Flag ${flagName} exige um valor subsequente.` };
  return { ok: true, value: next, error: '' };
}

const VALUE_CLI_FLAGS = new Set(['--new', '--issue', '--plan', '--out', '--discover', '--limit']);

function applyCliValueFlag(state, flag, flagValue) {
  if (flag === '--new') state.newTargetArgs.push(flagValue);
  else if (flag === '--issue') state.issueId = flagValue;
  else if (flag === '--plan') state.planPath = flagValue;
  else if (flag === '--out') state.outPath = flagValue;
  else if (flag === '--discover') state.discoverQuery = flagValue;
  else if (flag === '--limit') state.limitRaw = flagValue;
}

function consumeBlastCliToken(state, args, i) {
  const arg = args[i];
  if (arg === '--json') { state.isJson = true; return i; }
  if (arg === '--compact') { state.isCompact = true; return i; }
  if (arg === '--goldfish') { state.isGoldfish = true; return i; }
  if (arg === '--skeleton') { state.isSkeleton = true; return i; }
  if (arg === '--hub-index') { state.isHubIndex = true; return i; }
  if (arg === '--register') { state.registerPlan = true; return i; }
  if (arg === '--prepare-plan-review') { state.preparePlanReview = true; return i; }
  if (VALUE_CLI_FLAGS.has(arg)) {
    const res = readNextCliValue(args, i, arg);
    if (!res.ok) { state.parseError = res.error; return i; }
    applyCliValueFlag(state, arg, res.value);
    return i + 1;
  }
  const eqIdx = arg.indexOf('=');
  if (eqIdx > 0 && VALUE_CLI_FLAGS.has(arg.slice(0, eqIdx))) {
    const [flag, flagValue] = [arg.slice(0, eqIdx), arg.slice(eqIdx + 1)];
    if (!flagValue) { state.parseError = `Flag ${flag}= exige um valor não vazio.`; return i; }
    applyCliValueFlag(state, flag, flagValue);
    return i;
  }
  if (!arg.startsWith('--')) state.targetArgs.push(arg);
  return i;
}

function validateDiscoverCliOptions(state) {
  let discoverLimit = state.discoverLimit;
  if (state.limitRaw) {
    const parsedLimit = Number.parseInt(state.limitRaw, 10);
    const valid = /^\d+$/.test(state.limitRaw) && parsedLimit >= 1 && parsedLimit <= CODE_MAP_MAX_LIMIT;
    if (!valid) {
      return {
        parseError: `Flag --limit exige inteiro entre 1 e ${CODE_MAP_MAX_LIMIT} (recebido: "${state.limitRaw}").`,
        discoverLimit,
      };
    }
    discoverLimit = parsedLimit;
  }
  if ((state.discoverQuery || state.isHubIndex) && (state.registerPlan || state.preparePlanReview)) {
    const roFlag = state.isHubIndex ? '--hub-index' : '--discover';
    return {
      parseError: `Flag ${roFlag} é somente leitura e não pode ser combinada com --register ou --prepare-plan-review.`,
      discoverLimit,
    };
  }
  return { parseError: '', discoverLimit };
}

function parseCliArgs(args) {
  const state = {
    isJson: false, isCompact: false, isGoldfish: false, isSkeleton: false, isHubIndex: false,
    registerPlan: false, preparePlanReview: false,
    issueId: '', planPath: '', outPath: '', discoverQuery: '', limitRaw: '',
    discoverLimit: CODE_MAP_DEFAULT_LIMIT,
    targetArgs: /** @type {string[]} */ ([]), newTargetArgs: /** @type {string[]} */ ([]), parseError: '',
  };
  for (let i = 0; i < args.length && !state.parseError; i += 1) {
    i = consumeBlastCliToken(state, args, i);
  }
  if (!state.parseError) {
    const validated = validateDiscoverCliOptions(state);
    state.parseError = validated.parseError;
    state.discoverLimit = validated.discoverLimit;
  }
  if (!state.parseError && state.registerPlan) {
    const cleanIssue = normalizeSafeIssueId(state.issueId);
    if (!cleanIssue) state.parseError = 'Flag --register exige --issue <ID> válido (não reservado).';
    else state.issueId = cleanIssue;
  }
  if (!state.parseError && state.preparePlanReview && !state.planPath) {
    state.parseError = 'Flag --prepare-plan-review exige --plan <caminho.md>.';
  }
  return state;
}

async function maybeValidatePlanReviewInputs({ activeRoot, preparePlanReview, planPath, outPath }) {
  if (!preparePlanReview) return { ok: true, error: '' };
  const { validatePlanReviewInputs } = await import('./plan-review-dossier.mjs');
  const check = validatePlanReviewInputs({ repoRoot: activeRoot, planPath, outPath });
  return { ok: check.ok, error: check.error ?? '' };
}

async function maybeGeneratePlanReviewDossier({ activeRoot, preparePlanReview, planPath, outPath, blastReport }) {
  if (!preparePlanReview) return null;
  const { generatePlanReviewDossier } = await import('./plan-review-dossier.mjs');
  return generatePlanReviewDossier({ repoRoot: activeRoot, planPath, blastReport, outPath });
}

async function maybeRegisterPlanForCli({ activeRoot, registerPlan, issueId, evaluatedFiles }) {
  if (!registerPlan) return null;
  if (!fs.existsSync(path.join(activeRoot, '.git')) || evaluatedFiles.length === 0) {
    return { skipped: true, issue: issueId, hasCollision: false, collisions: [] };
  }
  const { registerPlanScope } = await import('./plan-collision.mjs');
  const report = registerPlanScope({ issue: issueId, files: evaluatedFiles, rootDir: activeRoot });
  return { issue: issueId, ...report };
}

function emitSingleTargetError(singleResult, isJson) {
  if (isJson) printLine(JSON.stringify(singleResult, null, 2));
  else {
    process.stderr.write(`\x1b[31m✖ ${singleResult.error}\x1b[0m\n`);
    singleResult.availableFilesSample.forEach((/** @type {string} */ f) => printLine(`  - ${f}`));
  }
  process.exit(1);
}

async function handleSingleTargetCli(cliCtx) {
  const { targetArg, plannedNew, isJson, isCompact, registerPlan, issueId, preparePlanReview, planPath, outPath, activeRoot } = cliCtx;
  const singleResult = calculateBlastRadius(targetArg, buildGraph(activeRoot), { plannedNew });
  if (singleResult.error) emitSingleTargetError(singleResult, isJson);
  const evaluatedFiles = singleResult.target ? [singleResult.target] : [];
  recordBlastRadiusStamp(activeRoot, {
    planGoldfishRequired: singleResult.planGoldfishRequired,
    codeGoldfishRequired: singleResult.codeGoldfishRequired,
    ceremonyTier: singleResult.ceremonyTier,
    evaluatedFiles,
  });
  const planRegistration = await maybeRegisterPlanForCli({ activeRoot, registerPlan, issueId, evaluatedFiles });
  const basePayload = {
    ...singleResult,
    docsUpdateScope: computeDocsUpdateScope([singleResult]),
    matchedLessons: matchLessonsForFiles(activeRoot, evaluatedFiles),
  };
  const planReviewDossier = await maybeGeneratePlanReviewDossier({
    activeRoot, preparePlanReview, planPath, outPath, blastReport: basePayload,
  });
  const outputPayload = { ...basePayload };
  if (planRegistration) outputPayload.planRegistration = planRegistration;
  if (planReviewDossier) outputPayload.planReviewDossier = planReviewDossier;
  const stdoutPayload = isCompact ? { ...formatCompactBlastPayload(outputPayload), matchedLessons: outputPayload.matchedLessons ?? [] } : outputPayload;
  if (isJson) printLine(JSON.stringify(stdoutPayload, null, 2));
  else printHumanReadableBlastRadius(outputPayload);
  if (planRegistration?.hasCollision) process.exit(1);
}

async function handleMultiTargetCli(cliCtx) {
  const { targetArgs, newTargetArgs, isJson, isCompact, registerPlan, issueId, preparePlanReview, planPath, outPath, activeRoot } = cliCtx;
  const fileMap = buildGraph(activeRoot);
  const multiReport = calculateMultiTargetBlastRadius(targetArgs, fileMap, { plannedNewPaths: newTargetArgs });
  const hasCwe22 = multiReport.targets.some((t) => t.securityViolation === 'CWE-22');
  const evaluatedFiles = Array.from(new Set(multiReport.targets.filter((t) => !t.error && t.target).map((t) => t.target)));
  if (hasCwe22) {
    if (isJson) printLine(JSON.stringify(multiReport, null, 2));
    else process.stderr.write(`\x1b[31m✖ ${multiReport.targets.find((t) => t.securityViolation === 'CWE-22')?.error}\x1b[0m\n`);
    process.exit(1);
  }
  if (evaluatedFiles.length > 0) {
    recordBlastRadiusStamp(activeRoot, {
      planGoldfishRequired: multiReport.planGoldfishRequired,
      codeGoldfishRequired: multiReport.codeGoldfishRequired,
      ceremonyTier: multiReport.ceremonyTier,
      evaluatedFiles,
    });
  }
  const planRegistration = await maybeRegisterPlanForCli({ activeRoot, registerPlan, issueId, evaluatedFiles });
  const planReviewDossier = await maybeGeneratePlanReviewDossier({
    activeRoot, preparePlanReview, planPath, outPath, blastReport: multiReport,
  });
  const outputPayload = { ...multiReport, matchedLessons: matchLessonsForFiles(activeRoot, evaluatedFiles) };
  if (planRegistration) outputPayload.planRegistration = planRegistration;
  if (planReviewDossier) outputPayload.planReviewDossier = planReviewDossier;
  const stdoutPayload = isCompact ? { ...formatCompactBlastPayload(outputPayload), matchedLessons: outputPayload.matchedLessons ?? [] } : outputPayload;
  printLine(isJson ? JSON.stringify(stdoutPayload, null, 2) : formatGoldfishDossierMarkdown(outputPayload));
  if (planRegistration?.hasCollision) process.exit(1);
}

async function dispatchBlastCli(parsed, activeRoot, totalTargets) {
  const shared = {
    isJson: parsed.isJson, isCompact: parsed.isCompact, registerPlan: parsed.registerPlan, issueId: parsed.issueId,
    preparePlanReview: parsed.preparePlanReview, planPath: parsed.planPath, outPath: parsed.outPath, activeRoot,
  };
  if (parsed.isGoldfish || totalTargets > 1) {
    return handleMultiTargetCli({ ...shared, targetArgs: parsed.targetArgs, newTargetArgs: parsed.newTargetArgs });
  }
  const isSingleNew = parsed.newTargetArgs.length === 1;
  return handleSingleTargetCli({
    ...shared, targetArg: isSingleNew ? parsed.newTargetArgs[0] : parsed.targetArgs[0], plannedNew: isSingleNew,
  });
}

function handleReadOnlyCliModes(parsed, activeRoot) {
  if (parsed.isHubIndex) {
    const filterTargets = [...parsed.targetArgs, ...parsed.newTargetArgs];
    const hubPayload = parsed.isJson
      ? JSON.stringify(inspectProjectSkillsAndRules(activeRoot, filterTargets), null, 2)
      : buildProjectHubIndex(activeRoot, filterTargets).trimEnd();
    printLine(hubPayload);
    return true;
  }
  if (!parsed.discoverQuery) return false;
  const payload = discoverCodeMap(activeRoot, parsed.discoverQuery, {
    skeleton: parsed.isSkeleton,
    limit: parsed.discoverLimit,
  });
  printLine(parsed.isJson ? JSON.stringify(payload, null, 2) : formatDiscoverHumanReadable(payload));
  return true;
}

async function runCli(args) {
  const parsed = parseCliArgs(args);
  if (parsed.parseError) {
    process.stderr.write(`\x1b[31m✖ ${parsed.parseError}\x1b[0m\n`);
    process.exit(1);
  }
  const activeRoot = resolveActiveRoot();
  if (handleReadOnlyCliModes(parsed, activeRoot)) return;
  const totalTargets = parsed.targetArgs.length + parsed.newTargetArgs.length;
  if (totalTargets === 0) {
    process.stderr.write('Uso: node .agents/scripts/blast-radius.mjs <arquivo1> [arquivo2...] [--new <arquivoNovo>...] [--hub-index] [--discover "<query>" [--skeleton] [--limit <N>]] [--register --issue <ID>] [--prepare-plan-review --plan <plano.md> [--out scratch/arq.md]] [--json] [--goldfish]\n');
    process.exit(1);
  }
  const planInputCheck = await maybeValidatePlanReviewInputs({
    activeRoot, preparePlanReview: parsed.preparePlanReview, planPath: parsed.planPath, outPath: parsed.outPath,
  });
  if (!planInputCheck.ok) {
    process.stderr.write(`\x1b[31m✖ ${planInputCheck.error}\x1b[0m\n`);
    process.exit(1);
  }
  await dispatchBlastCli(parsed, activeRoot, totalTargets);
}

if (isDirectCliExecution(import.meta.url, process.argv[1])) {
  await runCli(process.argv.slice(2));
}
