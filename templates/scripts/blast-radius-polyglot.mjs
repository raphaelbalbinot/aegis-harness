/**
 * templates/scripts/blast-radius-polyglot.mjs — Resolvedores Zero-Deps Multi-Stack do Blast Radius
 *
 * Indexa dependências, re-exportações, símbolos públicos e suítes de teste nas 10 stacks
 * oficiais do Aegis Harness (TS/JS, Python, Go, Rust, Java, Kotlin, C#, Dart, Swift e PHP)
 * sem dependências externas e com complexidade linear por arquivo (`GF-05`).
 */

import fs from 'node:fs';
import path from 'node:path';
import { readJsonSafe } from './aegis-runtime-core.mjs';
import { classifyRepoFile } from './aegis-project-topology.mjs';

export const POLYGLOT_SCAN_EXTENSIONS = [
  '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs',
  '.py', '.php', '.go', '.rs', '.java', '.kt', '.cs', '.dart', '.swift', '.md',
];

export const POLYGLOT_IGNORED_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'coverage', '.next', 'scratch',
  '.agents', '.agent', '.claude', '.opencode', '.cursor', '.kiro', '.turbo', '.gemini', 'fallback-cache',
  'vendor', 'target', 'obj', '.dart_tool', '.build', '.gradle',
  'Pods', 'DerivedData', '.venv', 'venv', '__pycache__',
]);

const PY_SEARCH_PREFIXES = ['', 'src/', 'app/', 'lib/', 'backend/'];
const DART_RESERVED_WORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'new', 'await', 'yield']);
const POLYGLOT_TEST_FILE_PATTERNS = [
  /(?:^|\/)test_[^/]+\.py$/i,
  /_test\.(?:py|go|dart|rs)$/i,
  /(?:^|\/)tests\/[^/].*\.(?:rs|py|php)$/i,
  /(?:Test|Tests|IT)\.java$/,
  /(?:^|\/)src\/test\/.*\.(?:java|kt)$/,
  /(?:Test|Tests)\.(?:kt|cs|swift|php)$/,
  /(?:^|\/)Tests\/.*\.swift$/,
];

function computeLineAtOffset(content, offset) {
  return content.slice(0, offset).split(/\r?\n/).length;
}

function stripSlashCommentsAndStrings(content) {
  return content
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/.*$/gm, ' ')
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''");
}

function extractWordTokenSet(content) {
  const cleaned = stripSlashCommentsAndStrings(content);
  return new Set(cleaned.match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) ?? []);
}

function addPolyglotEdge(edgeSpec) {
  const { consumerNode, targetNorm, fileMap, symbols = [], line = 1 } = edgeSpec;
  if (!targetNorm || targetNorm === consumerNode.path || !fileMap.has(targetNorm)) return;
  consumerNode.imports.add(targetNorm);
  fileMap.get(targetNorm).importedBy.add(consumerNode.path);
  if (symbols.length === 0) return;
  const record = consumerNode.importedSymbolsBySource.get(targetNorm) ?? { symbols: new Set(), line };
  record.line = Math.min(record.line, line);
  for (const sym of symbols) {
    if (sym) record.symbols.add(sym);
  }
  consumerNode.importedSymbolsBySource.set(targetNorm, record);
}

const NON_TEST_PY_MARKER_RE = /(?:^|\/)(?:__init__|conftest)\.py$/;
const PLAYWRIGHT_E2E_SUITE_RE = /^frontend\/e2e\/.+\.(?:spec|mcp)\.ts$/;
const JS_UNIT_TEST_RE = /(?:\.(?:test|spec)\.|__tests__\/)/;

function detectExplicitUnitTest(normPath, topologyMeta) {
  if (JS_UNIT_TEST_RE.test(normPath)) return true;
  if (POLYGLOT_TEST_FILE_PATTERNS.some((re) => re.test(normPath))) return true;
  return topologyMeta.isTest && !topologyMeta.isE2E;
}

/**
 * Classifica se um caminho POSIX pertence a uma suíte de teste unitário/integração ou E2E nas 10 stacks.
 * Exemplo: const flags = isPolyglotTestFile('pkg/auth/auth_test.go');
 * @param {string} normPath
 * @returns {{ isUnitTest: boolean; isE2E: boolean; isTest: boolean }}
 */
export function isPolyglotTestFile(normPath) {
  if (PLAYWRIGHT_E2E_SUITE_RE.test(normPath)) return { isUnitTest: false, isE2E: true, isTest: true };
  if (NON_TEST_PY_MARKER_RE.test(normPath)) return { isUnitTest: false, isE2E: false, isTest: false };
  const topologyMeta = classifyRepoFile(normPath);
  if (normPath.endsWith('.dart') && topologyMeta.isE2E) {
    return { isUnitTest: true, isE2E: true, isTest: true };
  }
  const isUnitTest = detectExplicitUnitTest(normPath, topologyMeta);
  const isE2E = topologyMeta.isE2E && !isUnitTest;
  return { isUnitTest, isE2E, isTest: isUnitTest || isE2E };
}

const SYMBOL_LINE_MATCHERS = {
  '.py': /^(?:async\s+)?(def|class)\s+([A-Za-z][A-Za-z0-9_]*)\b/,
  '.go': /^(func|type)\s+(?:\([^)]+\)\s*)?([A-Z][A-Za-z0-9_]*)\b/,
  '.rs': /^\s*pub(?:\([^)]*\))?\s+(?:async\s+)?(fn|struct|enum|trait|type|const)\s+([A-Za-z_][A-Za-z0-9_]*)\b/,
  '.java': /\b(?:public\s+|abstract\s+|final\s+)*(class|interface|enum|record)\s+([A-Za-z_][A-Za-z0-9_]*)\b/,
  '.kt': /\b(?:public\s+|open\s+|data\s+|sealed\s+|abstract\s+)*(class|interface|object|fun)\s+([A-Za-z_][A-Za-z0-9_]*)\b/,
  '.cs': /\bpublic\s+(?:static\s+|sealed\s+|abstract\s+|partial\s+|readonly\s+)*(class|interface|record|struct|enum)\s+([A-Za-z_][A-Za-z0-9_]*)\b/,
  '.swift': /\b(?:public\s+|open\s+|internal\s+)?(struct|class|enum|protocol|actor)\s+([A-Za-z_][A-Za-z0-9_]*)\b/,
  '.php': /\b(?:abstract\s+|final\s+|readonly\s+)*(class|interface|trait|enum|function)\s+([A-Za-z_][A-Za-z0-9_]*)\b/,
};

function extractDartSymbols(lines) {
  const symbols = [];
  const seen = new Set();
  for (let idx = 0; idx < lines.length; idx += 1) {
    const typeMatch = lines[idx].match(/^\s*(?:abstract\s+|base\s+|sealed\s+)?(class|mixin|enum|extension|typedef)\s+([A-Za-z][A-Za-z0-9_]*)\b/);
    const fnMatch = typeMatch ? null : lines[idx].match(/^(?:[A-Za-z0-9_<>,?]+\s+)([a-z][A-Za-z0-9_]*)\s*\(/);
    const name = typeMatch?.[2] ?? fnMatch?.[1] ?? '';
    const kind = typeMatch?.[1] ?? 'function';
    if (name && !DART_RESERVED_WORDS.has(name) && !seen.has(name)) {
      seen.add(name);
      symbols.push({ name, kind, line: idx + 1 });
    }
  }
  return symbols;
}

/**
 * Extrai símbolos públicos declarados em arquivos das stacks políglotas não-JS/TS.
 * Exemplo: const syms = extractPolyglotSymbols('pkg/calc.go', 'package calc\nfunc Sum() {}');
 * @param {string} filePath
 * @param {string} content
 * @returns {Array<{ name: string; kind: string; line: number }>}
 */
export function extractPolyglotSymbols(filePath, content) {
  const ext = path.extname(filePath).toLowerCase();
  const lines = content.split(/\r?\n/);
  if (ext === '.dart') return extractDartSymbols(lines);
  const matcher = SYMBOL_LINE_MATCHERS[ext];
  if (!matcher) return [];
  const seen = new Set();
  const symbols = [];
  for (let idx = 0; idx < lines.length; idx += 1) {
    const match = lines[idx].match(matcher);
    if (match && !seen.has(match[2])) {
      seen.add(match[2]);
      symbols.push({ name: match[2], kind: match[1], line: idx + 1 });
    }
  }
  return symbols;
}

function climbPosixDir(startDir, levels) {
  let current = startDir === '.' ? '' : startDir;
  for (let step = 0; step < levels; step += 1) {
    const parent = path.posix.dirname(current);
    current = parent === '.' ? '' : parent;
  }
  return current;
}

function resolveRelativePythonPath(relMatch, consumerDir, fileMap) {
  const anchor = climbPosixDir(consumerDir, relMatch[1].length - 1);
  const sub = relMatch[2].replace(/\./g, '/');
  const base = [anchor, sub].filter(Boolean).join('/');
  if (base) {
    return [`${base}.py`, `${base}/__init__.py`].find((c) => fileMap.has(c)) ?? null;
  }
  const initPath = anchor ? `${anchor}/__init__.py` : '__init__.py';
  return fileMap.has(initPath) ? initPath : null;
}

function resolvePythonCandidates(modSpec, consumerDir, fileMap) {
  const relMatch = modSpec.match(/^(\.+)(.*)$/);
  if (relMatch) return resolveRelativePythonPath(relMatch, consumerDir, fileMap);
  const modRel = modSpec.replace(/\./g, '/');
  const localPrefix = consumerDir === '.' ? '' : `${consumerDir}/`;
  for (const prefix of [...PY_SEARCH_PREFIXES, localPrefix]) {
    const hit = [`${prefix}${modRel}.py`, `${prefix}${modRel}/__init__.py`].find((c) => fileMap.has(c));
    if (hit) return hit;
  }
  return null;
}

function parsePythonImportNames(rawBlock) {
  return rawBlock
    .split(',')
    .map((tok) => tok.trim().split(/\s+as\s+/)[0].trim())
    .filter((tok) => Boolean(tok) && tok !== '*');
}

function linkPythonFromClause(clauseSpec) {
  const { node, consumerDir, modSpec, names, line, isInit, fileMap } = clauseSpec;
  const modTarget = resolvePythonCandidates(modSpec, consumerDir, fileMap);
  if (modTarget) {
    addPolyglotEdge({ consumerNode: node, targetNorm: modTarget, fileMap, symbols: names, line });
    if (isInit) node.reExportTargets.add(modTarget);
  }
  for (const sym of names) {
    const subSpec = modSpec.endsWith('.') ? `${modSpec}${sym}` : `${modSpec}.${sym}`;
    const subTarget = resolvePythonCandidates(subSpec, consumerDir, fileMap);
    if (subTarget) {
      addPolyglotEdge({ consumerNode: node, targetNorm: subTarget, fileMap, symbols: [sym], line });
      if (isInit) node.reExportTargets.add(subTarget);
    }
  }
}

function indexPythonFromImports(node, consumerDir, fileMap) {
  const fromRe = /^\s*from\s+(\.*[A-Za-z0-9_.]*)\s+import\s+(?:\(([\s\S]*?)\)|([^\r\n#]+))/gm;
  const isInit = node.path === '__init__.py' || node.path.endsWith('/__init__.py');
  let match;
  while ((match = fromRe.exec(node.content)) !== null) {
    linkPythonFromClause({
      node,
      consumerDir,
      modSpec: match[1],
      names: parsePythonImportNames(match[2] ?? match[3] ?? ''),
      line: computeLineAtOffset(node.content, match.index),
      isInit,
      fileMap,
    });
  }
}

function indexPythonPlainImports(node, consumerDir, fileMap) {
  const impRe = /^\s*import\s+([^\r\n#]+)/gm;
  let match;
  while ((match = impRe.exec(node.content)) !== null) {
    const line = computeLineAtOffset(node.content, match.index);
    for (const modName of parsePythonImportNames(match[1])) {
      const target = resolvePythonCandidates(modName, consumerDir, fileMap);
      if (target) addPolyglotEdge({ consumerNode: node, targetNorm: target, fileMap, line });
    }
  }
}

function indexPythonGraph(pyNodes, fileMap) {
  for (const node of pyNodes) {
    const consumerDir = path.posix.dirname(node.path);
    indexPythonFromImports(node, consumerDir, fileMap);
    indexPythonPlainImports(node, consumerDir, fileMap);
  }
}

function readGoModulePath(graphRoot) {
  const goModPath = path.join(graphRoot, 'go.mod');
  if (!fs.existsSync(goModPath)) return '';
  const match = fs.readFileSync(goModPath, 'utf8').match(/^module\s+(\S+)/m);
  return match ? match[1].trim() : '';
}

function extractGoImports(content) {
  const results = [];
  const singleRe = /^\s*import\s+(?:[A-Za-z0-9_.]+\s+)?"([^"]+)"/gm;
  let singleMatch;
  while ((singleMatch = singleRe.exec(content)) !== null) {
    results.push({ imp: singleMatch[1], line: computeLineAtOffset(content, singleMatch.index) });
  }
  const blockRe = /\bimport\s*\(([\s\S]*?)\)/g;
  let blockMatch;
  while ((blockMatch = blockRe.exec(content)) !== null) {
    const baseLine = computeLineAtOffset(content, blockMatch.index);
    for (const qMatch of blockMatch[1].matchAll(/"([^"]+)"/g)) {
      results.push({ imp: qMatch[1], line: baseLine });
    }
  }
  return results;
}

function linkGoSamePackagePeers(node, pkgProdFiles, fileMap) {
  const wordTokens = node.isTest ? null : extractWordTokenSet(node.content);
  for (const peerPath of pkgProdFiles) {
    if (peerPath === node.path) continue;
    const peerSymbols = fileMap.get(peerPath)?.exportedSymbols.map((s) => s.name) ?? [];
    if (node.isTest) {
      addPolyglotEdge({ consumerNode: node, targetNorm: peerPath, fileMap, symbols: peerSymbols });
      continue;
    }
    const used = peerSymbols.filter((sym) => wordTokens?.has(sym));
    if (used.length > 0) addPolyglotEdge({ consumerNode: node, targetNorm: peerPath, fileMap, symbols: used });
  }
}

function indexSingleGoNode(node, goCtx) {
  const { modulePath, pkgToFiles, fileMap } = goCtx;
  const wordTokens = extractWordTokenSet(node.content);
  for (const { imp, line } of extractGoImports(node.content)) {
    if (!modulePath || (imp !== modulePath && !imp.startsWith(`${modulePath}/`))) continue;
    const relPkg = imp === modulePath ? '.' : imp.slice(modulePath.length + 1);
    for (const targetNorm of pkgToFiles.get(relPkg) ?? []) {
      const syms = (fileMap.get(targetNorm)?.exportedSymbols ?? []).map((s) => s.name).filter((n) => wordTokens.has(n));
      addPolyglotEdge({ consumerNode: node, targetNorm, fileMap, symbols: syms, line });
    }
  }
  linkGoSamePackagePeers(node, pkgToFiles.get(path.posix.dirname(node.path)) ?? [], fileMap);
}

function indexGoGraph(goNodes, fileMap, graphRoot) {
  if (goNodes.length === 0) return;
  const modulePath = readGoModulePath(graphRoot);
  const pkgToFiles = new Map();
  for (const node of goNodes) {
    if (node.isTest) continue;
    const dir = path.posix.dirname(node.path);
    const list = pkgToFiles.get(dir) ?? [];
    list.push(node.path);
    pkgToFiles.set(dir, list);
  }
  for (const node of goNodes) {
    indexSingleGoNode(node, { modulePath, pkgToFiles, fileMap });
  }
}

function buildRustCrateMap(graphRoot) {
  const crateMap = new Map();
  const rootCargo = path.join(graphRoot, 'Cargo.toml');
  if (fs.existsSync(rootCargo)) {
    const match = fs.readFileSync(rootCargo, 'utf8').match(/^\s*name\s*=\s*"([^"]+)"/m);
    if (match) crateMap.set(match[1].replace(/-/g, '_'), 'src');
  }
  const cratesDir = path.join(graphRoot, 'crates');
  if (!fs.existsSync(cratesDir) || !fs.statSync(cratesDir).isDirectory()) return crateMap;
  for (const entry of fs.readdirSync(cratesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const subCargo = path.join(cratesDir, entry.name, 'Cargo.toml');
    if (!fs.existsSync(subCargo)) continue;
    const match = fs.readFileSync(subCargo, 'utf8').match(/^\s*name\s*=\s*"([^"]+)"/m);
    if (match) crateMap.set(match[1].replace(/-/g, '_'), `crates/${entry.name}/src`);
  }
  return crateMap;
}

function expandRustUsePaths(rawUseExpr) {
  const braceMatch = rawUseExpr.match(/^([A-Za-z0-9_:]+)::\{([^}]+)\}$/);
  if (!braceMatch) return [rawUseExpr.trim().split(/\s+as\s+/)[0].trim()];
  return braceMatch[2]
    .split(',')
    .map((item) => item.trim().split(/\s+as\s+/)[0].trim())
    .filter(Boolean)
    .map((item) => (item === 'self' ? braceMatch[1] : `${braceMatch[1]}::${item}`));
}

function resolveRustModuleSegments(baseSrcDir, segments, fileMap) {
  for (let len = segments.length; len >= 1; len -= 1) {
    const sub = segments.slice(0, len).join('/');
    const base = baseSrcDir ? `${baseSrcDir}/${sub}` : sub;
    const hit = [`${base}.rs`, `${base}/mod.rs`].find((c) => fileMap.has(c));
    if (hit) {
      const trailing = segments.slice(len).filter((s) => s !== '*' && s !== 'self');
      return { targetNorm: hit, symbols: trailing.slice(0, 1) };
    }
  }
  const libFallback = baseSrcDir ? `${baseSrcDir}/lib.rs` : 'src/lib.rs';
  return fileMap.has(libFallback) ? { targetNorm: libFallback, symbols: segments.slice(0, 1) } : null;
}

function resolveRustRelativeDir(nodePath, parts) {
  const isModRoot = nodePath.endsWith('/mod.rs') || nodePath.endsWith('/lib.rs') || nodePath.endsWith('/main.rs');
  let dir = isModRoot ? path.posix.dirname(nodePath) : nodePath.replace(/\.rs$/, '');
  let idx = 0;
  while (parts[idx] === 'super') {
    dir = climbPosixDir(dir, 1);
    idx += 1;
  }
  if (parts[idx] === 'self') idx += 1;
  return { dir, rest: parts.slice(idx) };
}

function resolveRustUseTarget(useExpr, rustCtx) {
  const { node, crateMap, fileMap } = rustCtx;
  const parts = useExpr.split('::').filter(Boolean);
  if (parts.length < 2) return null;
  if (parts[0] === 'crate') {
    const cratesMatch = node.path.match(/^(crates\/[^/]+\/src)\//);
    return resolveRustModuleSegments(cratesMatch ? cratesMatch[1] : 'src', parts.slice(1), fileMap);
  }
  if (crateMap.has(parts[0])) {
    return resolveRustModuleSegments(crateMap.get(parts[0]), parts.slice(1), fileMap);
  }
  if (parts[0] === 'super' || parts[0] === 'self') {
    const rel = resolveRustRelativeDir(node.path, parts);
    return resolveRustModuleSegments(rel.dir, rel.rest, fileMap);
  }
  return null;
}

function indexRustModDeclarations(node, fileMap) {
  const isModRoot = node.path.endsWith('/mod.rs') || node.path.endsWith('/lib.rs') || node.path.endsWith('/main.rs');
  const modBase = isModRoot ? path.posix.dirname(node.path) : node.path.replace(/\.rs$/, '');
  const modRe = /^\s*(pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*;/gm;
  let match;
  while ((match = modRe.exec(node.content)) !== null) {
    const sub = modBase && modBase !== '.' ? `${modBase}/${match[2]}` : match[2];
    const hit = [`${sub}.rs`, `${sub}/mod.rs`].find((c) => fileMap.has(c));
    if (hit && match[1]) node.reExportTargets.add(hit);
  }
}

function indexSingleRustNode(node, crateMap, fileMap) {
  indexRustModDeclarations(node, fileMap);
  const useRe = /^\s*(pub(?:\([^)]*\))?\s+)?use\s+([^;]+);/gm;
  let match;
  while ((match = useRe.exec(node.content)) !== null) {
    const line = computeLineAtOffset(node.content, match.index);
    for (const expr of expandRustUsePaths(match[2])) {
      const resolved = resolveRustUseTarget(expr, { node, crateMap, fileMap });
      if (!resolved) continue;
      addPolyglotEdge({ consumerNode: node, targetNorm: resolved.targetNorm, fileMap, symbols: resolved.symbols, line });
      if (match[1]) node.reExportTargets.add(resolved.targetNorm);
    }
  }
}

function indexRustGraph(rsNodes, fileMap, graphRoot) {
  if (rsNodes.length === 0) return;
  const crateMap = buildRustCrateMap(graphRoot);
  for (const node of rsNodes) {
    indexSingleRustNode(node, crateMap, fileMap);
  }
}

function buildJvmIndex(jvmNodes) {
  const fqnMap = new Map();
  const pkgMap = new Map();
  for (const node of jvmNodes) {
    const pkg = node.content.match(/^\s*package\s+([A-Za-z0-9_.]+)/m)?.[1] ?? '';
    if (!pkg) continue;
    const symbols = node.exportedSymbols.map((s) => s.name);
    const list = pkgMap.get(pkg) ?? [];
    list.push({ path: node.path, symbols });
    pkgMap.set(pkg, list);
    for (const sym of symbols) fqnMap.set(`${pkg}.${sym}`, { path: node.path, sym });
  }
  return { fqnMap, pkgMap };
}

function resolveJvmExplicitImport(impSpec, jvmIndex, wordTokens) {
  if (impSpec.endsWith('.*')) {
    const pkg = impSpec.slice(0, -2);
    return (jvmIndex.pkgMap.get(pkg) ?? [])
      .map((entry) => ({ path: entry.path, symbols: entry.symbols.filter((s) => wordTokens.has(s)) }))
      .filter((entry) => entry.symbols.length > 0);
  }
  const exact = jvmIndex.fqnMap.get(impSpec);
  if (exact) return [{ path: exact.path, symbols: [exact.sym] }];
  const parentSpec = impSpec.slice(0, impSpec.lastIndexOf('.'));
  const parentHit = parentSpec ? jvmIndex.fqnMap.get(parentSpec) : null;
  return parentHit ? [{ path: parentHit.path, symbols: [parentHit.sym] }] : [];
}

function indexSingleJvmNode(node, jvmIndex, fileMap) {
  const wordTokens = extractWordTokenSet(node.content);
  const impRe = /^\s*import\s+(?:static\s+)?([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*(?:\.\*)?)\s*;?/gm;
  let match;
  while ((match = impRe.exec(node.content)) !== null) {
    const line = computeLineAtOffset(node.content, match.index);
    for (const hit of resolveJvmExplicitImport(match[1], jvmIndex, wordTokens)) {
      addPolyglotEdge({ consumerNode: node, targetNorm: hit.path, fileMap, symbols: hit.symbols, line });
    }
  }
  const pkg = node.content.match(/^\s*package\s+([A-Za-z0-9_.]+)/m)?.[1] ?? '';
  for (const peer of jvmIndex.pkgMap.get(pkg) ?? []) {
    const used = peer.symbols.filter((s) => wordTokens.has(s));
    if (used.length > 0) addPolyglotEdge({ consumerNode: node, targetNorm: peer.path, fileMap, symbols: used });
  }
}

function indexJvmGraph(jvmNodes, fileMap) {
  if (jvmNodes.length === 0) return;
  const jvmIndex = buildJvmIndex(jvmNodes);
  for (const node of jvmNodes) {
    indexSingleJvmNode(node, jvmIndex, fileMap);
  }
}

function buildCSharpIndex(csNodes) {
  const nsMap = new Map();
  const globalUsings = new Set();
  const globalUsingRe = /^\s*global\s+using\s+(?:static\s+)?([A-Za-z0-9_.]+)\s*;/gm;
  for (const node of csNodes) {
    let gMatch;
    while ((gMatch = globalUsingRe.exec(node.content)) !== null) globalUsings.add(gMatch[1]);
    const ns = node.content.match(/^\s*namespace\s+([A-Za-z0-9_.]+)/m)?.[1] ?? '';
    const symbols = node.exportedSymbols.map((s) => s.name);
    if (symbols.length === 0) continue;
    const list = nsMap.get(ns) ?? [];
    list.push({ path: node.path, symbols });
    nsMap.set(ns, list);
  }
  return { nsMap, globalUsings };
}

function collectCSharpNodeNamespaces(content, globalUsings) {
  const active = new Set(globalUsings);
  const usingRe = /^\s*using\s+(?:static\s+)?(?:[A-Za-z0-9_]+\s*=\s*)?([A-Za-z0-9_.]+)\s*;/gm;
  let match;
  while ((match = usingRe.exec(content)) !== null) active.add(match[1]);
  const ownNs = content.match(/^\s*namespace\s+([A-Za-z0-9_.]+)/m)?.[1] ?? '';
  const parts = ownNs ? ownNs.split('.') : [];
  for (let len = parts.length; len >= 1; len -= 1) active.add(parts.slice(0, len).join('.'));
  active.add('');
  return active;
}

function indexSingleCSharpNode(node, csIndex, fileMap) {
  const wordTokens = extractWordTokenSet(node.content);
  for (const ns of collectCSharpNodeNamespaces(node.content, csIndex.globalUsings)) {
    for (const candidate of csIndex.nsMap.get(ns) ?? []) {
      const used = candidate.symbols.filter((s) => wordTokens.has(s));
      if (used.length > 0) addPolyglotEdge({ consumerNode: node, targetNorm: candidate.path, fileMap, symbols: used });
    }
  }
}

function indexCSharpGraph(csNodes, fileMap) {
  if (csNodes.length === 0) return;
  const csIndex = buildCSharpIndex(csNodes);
  for (const node of csNodes) {
    indexSingleCSharpNode(node, csIndex, fileMap);
  }
}

function readDartPackageName(graphRoot) {
  const pubspecPath = path.join(graphRoot, 'pubspec.yaml');
  if (!fs.existsSync(pubspecPath)) return '';
  return fs.readFileSync(pubspecPath, 'utf8').match(/^name:\s*([A-Za-z0-9_]+)/m)?.[1] ?? '';
}

function resolveDartDirectiveTarget(spec, consumerPath, pkgName) {
  if (spec.startsWith('dart:')) return '';
  if (pkgName && spec.startsWith(`package:${pkgName}/`)) {
    return `lib/${spec.slice(`package:${pkgName}/`.length)}`;
  }
  return spec.includes(':') ? '' : path.posix.normalize(path.posix.join(path.posix.dirname(consumerPath), spec));
}

function indexSingleDartNode(node, pkgName, fileMap) {
  const dirRe = /^\s*(import|export|part)\s+['"]([^'"]+)['"]/gm;
  let match;
  while ((match = dirRe.exec(node.content)) !== null) {
    const target = resolveDartDirectiveTarget(match[2], node.path, pkgName);
    if (!target || !fileMap.has(target)) continue;
    addPolyglotEdge({ consumerNode: node, targetNorm: target, fileMap, line: computeLineAtOffset(node.content, match.index) });
    if (match[1] === 'export') node.reExportTargets.add(target);
  }
}

function indexDartGraph(dartNodes, fileMap, graphRoot) {
  if (dartNodes.length === 0) return;
  const pkgName = readDartPackageName(graphRoot);
  for (const node of dartNodes) {
    indexSingleDartNode(node, pkgName, fileMap);
  }
}

function buildSwiftTypeIndex(swiftNodes) {
  const typeIndex = new Map();
  for (const node of swiftNodes) {
    if (node.isTest) continue;
    for (const sym of node.exportedSymbols) {
      const owners = typeIndex.get(sym.name) ?? [];
      owners.push(node.path);
      typeIndex.set(sym.name, owners);
    }
  }
  return typeIndex;
}

function indexSingleSwiftNode(node, typeIndex, fileMap) {
  for (const tok of extractWordTokenSet(node.content)) {
    for (const ownerPath of typeIndex.get(tok) ?? []) {
      addPolyglotEdge({ consumerNode: node, targetNorm: ownerPath, fileMap, symbols: [tok] });
    }
  }
}

function indexSwiftGraph(swiftNodes, fileMap) {
  if (swiftNodes.length === 0) return;
  const typeIndex = buildSwiftTypeIndex(swiftNodes);
  for (const node of swiftNodes) {
    indexSingleSwiftNode(node, typeIndex, fileMap);
  }
}

function loadPhpPsr4Prefixes(graphRoot) {
  const composer = readJsonSafe(path.join(graphRoot, 'composer.json'), null);
  const merged = { ...(composer?.autoload?.['psr-4'] ?? {}), ...(composer?.['autoload-dev']?.['psr-4'] ?? {}) };
  const pairs = [];
  for (const [nsPrefix, rawDirs] of Object.entries(merged)) {
    const dirs = Array.isArray(rawDirs) ? rawDirs : [rawDirs];
    for (const dir of dirs) {
      const cleanDir = String(dir).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
      pairs.push({ nsPrefix, dirPrefix: cleanDir ? `${cleanDir}/` : '' });
    }
  }
  return pairs;
}

function buildPhpNamespaceIndex(phpNodes) {
  const fqcnMap = new Map();
  const nsMap = new Map();
  for (const node of phpNodes) {
    const ns = node.content.match(/^\s*namespace\s+([A-Za-z0-9_\\]+)\s*;/m)?.[1] ?? '';
    if (!ns) continue;
    const symbols = node.exportedSymbols.map((s) => s.name);
    const list = nsMap.get(ns) ?? [];
    list.push({ path: node.path, symbols });
    nsMap.set(ns, list);
    for (const sym of symbols) fqcnMap.set(`${ns}\\${sym}`, node.path);
  }
  return { fqcnMap, nsMap };
}

function resolvePhpFqcn(fqcn, phpCtx) {
  const { psr4Pairs, fqcnMap, fileMap } = phpCtx;
  const clean = fqcn.replace(/^\\+/, '');
  if (fqcnMap.has(clean)) return fqcnMap.get(clean);
  for (const { nsPrefix, dirPrefix } of psr4Pairs) {
    if (!clean.startsWith(nsPrefix)) continue;
    const candidate = `${dirPrefix}${clean.slice(nsPrefix.length).replace(/\\/g, '/')}.php`;
    if (fileMap.has(candidate)) return candidate;
  }
  return null;
}

function expandPhpUseClause(rawClause) {
  const groupMatch = rawClause.match(/^([A-Za-z0-9_\\]+)\\\{([^}]+)\}$/);
  if (!groupMatch) return [rawClause.trim().split(/\s+as\s+/i)[0].trim()];
  return groupMatch[2]
    .split(',')
    .map((part) => `${groupMatch[1]}\\${part.trim().split(/\s+as\s+/i)[0].trim()}`);
}

function indexPhpNodeUsesAndRequires(node, phpCtx) {
  const { fileMap } = phpCtx;
  const useRe = /^\s*use\s+(?:function\s+|const\s+)?([A-Za-z0-9_\\]+(?:\{[A-Za-z0-9_\\,\s]+\})?(?:\s+as\s+[A-Za-z0-9_]+)?)\s*;/gm;
  let match;
  while ((match = useRe.exec(node.content)) !== null) {
    const line = computeLineAtOffset(node.content, match.index);
    for (const fqcn of expandPhpUseClause(match[1])) {
      const target = resolvePhpFqcn(fqcn, phpCtx);
      const shortSym = fqcn.split('\\').pop() ?? '';
      if (target) addPolyglotEdge({ consumerNode: node, targetNorm: target, fileMap, symbols: [shortSym], line });
    }
  }
  const reqRe = /\b(?:require|include)(?:_once)?\s*\(?\s*(?:__DIR__\s*\.\s*)?['"]([^'"]+)['"]/g;
  while ((match = reqRe.exec(node.content)) !== null) {
    const rel = match[1].replace(/^\/+/, '');
    const candidate = path.posix.normalize(path.posix.join(path.posix.dirname(node.path), rel));
    const hit = [candidate, rel].find((c) => fileMap.has(c));
    if (hit) addPolyglotEdge({ consumerNode: node, targetNorm: hit, fileMap, line: computeLineAtOffset(node.content, match.index) });
  }
}

function indexPhpGraph(phpNodes, fileMap, graphRoot) {
  if (phpNodes.length === 0) return;
  const psr4Pairs = loadPhpPsr4Prefixes(graphRoot);
  const { fqcnMap, nsMap } = buildPhpNamespaceIndex(phpNodes);
  const phpCtx = { psr4Pairs, fqcnMap, fileMap };
  for (const node of phpNodes) {
    indexPhpNodeUsesAndRequires(node, phpCtx);
    const wordTokens = extractWordTokenSet(node.content);
    const ns = node.content.match(/^\s*namespace\s+([A-Za-z0-9_\\]+)\s*;/m)?.[1] ?? '';
    for (const peer of nsMap.get(ns) ?? []) {
      const used = peer.symbols.filter((s) => wordTokens.has(s));
      if (used.length > 0) addPolyglotEdge({ consumerNode: node, targetNorm: peer.path, fileMap, symbols: used });
    }
  }
}

/**
 * Indexa todas as dependências políglotas (Python, Go, Rust, Java, Kotlin, C#, Dart, Swift e PHP) no `fileMap`.
 * Exemplo: indexPolyglotDependencies(fileMap, repoRoot);
 * @param {Map<string, any>} fileMap
 * @param {string} graphRoot
 */
export function indexPolyglotDependencies(fileMap, graphRoot) {
  const byExt = new Map();
  for (const node of fileMap.values()) {
    const ext = path.extname(node.path).toLowerCase();
    const bucket = byExt.get(ext) ?? [];
    bucket.push(node);
    byExt.set(ext, bucket);
  }
  indexPythonGraph(byExt.get('.py') ?? [], fileMap);
  indexGoGraph(byExt.get('.go') ?? [], fileMap, graphRoot);
  indexRustGraph(byExt.get('.rs') ?? [], fileMap, graphRoot);
  indexJvmGraph([...(byExt.get('.java') ?? []), ...(byExt.get('.kt') ?? [])], fileMap);
  indexCSharpGraph(byExt.get('.cs') ?? [], fileMap);
  indexDartGraph(byExt.get('.dart') ?? [], fileMap, graphRoot);
  indexSwiftGraph(byExt.get('.swift') ?? [], fileMap);
  indexPhpGraph(byExt.get('.php') ?? [], fileMap, graphRoot);
}

function formatJvmTestCommand(suites, graphRoot) {
  const classNames = suites.map((s) => path.posix.basename(s).replace(/\.(?:java|kt)$/, ''));
  const hasGradle =
    fs.existsSync(path.join(graphRoot, 'gradlew')) ||
    fs.existsSync(path.join(graphRoot, 'build.gradle')) ||
    fs.existsSync(path.join(graphRoot, 'build.gradle.kts'));
  return hasGradle ? `gradle test ${classNames.map((c) => `--tests ${c}`).join(' ')}` : `mvn test -Dtest=${classNames.join(',')}`;
}

function formatGoTestCommand(suites) {
  const pkgs = Array.from(new Set(suites.map((s) => (path.posix.dirname(s) === '.' ? '.' : `./${path.posix.dirname(s)}`))));
  return `go test ${pkgs.join(' ')}`;
}

function formatRustTestCommand(suites) {
  const integ = suites.length === 1 ? suites[0].match(/^tests\/([^/]+)\.rs$/) : null;
  return integ ? `cargo test --test ${integ[1]}` : 'cargo test';
}

function formatDartTestCommand(suites, graphRoot) {
  const pubspecPath = path.join(graphRoot, 'pubspec.yaml');
  const pubspec = fs.existsSync(pubspecPath) ? fs.readFileSync(pubspecPath, 'utf8') : '';
  return /\bflutter\s*:/.test(pubspec) ? `flutter test ${suites.join(' ')}` : `dart test ${suites.join(' ')}`;
}

const STACK_TEST_FORMATTERS = {
  '.py': (suites) => `pytest ${suites.join(' ')}`,
  '.go': formatGoTestCommand,
  '.rs': formatRustTestCommand,
  '.java': formatJvmTestCommand,
  '.kt': formatJvmTestCommand,
  '.cs': (suites) => `dotnet test --filter ${suites.map((s) => `FullyQualifiedName~${path.posix.basename(s, '.cs')}`).join('|')}`,
  '.dart': formatDartTestCommand,
  '.swift': (suites) => `swift test --filter ${suites.map((s) => path.posix.basename(s, '.swift')).join('|')}`,
  '.php': (suites) => `vendor/bin/phpunit ${suites.join(' ')}`,
};

/**
 * Formata o comando nativo de teste unitário/integração para a stack detectada a partir de `graphRoot`.
 * Exemplo: const cmd = formatPolyglotTestCommand(['tests/test_auth.py'], repoRoot);
 * @param {string[]} impactedTestSuites
 * @param {string} graphRoot
 * @returns {string}
 */
export function formatPolyglotTestCommand(impactedTestSuites, graphRoot) {
  if (impactedTestSuites.length === 0) return '';
  const firstExt = path.extname(impactedTestSuites[0]).toLowerCase();
  const stackFormatter = STACK_TEST_FORMATTERS[firstExt];
  if (stackFormatter) return stackFormatter(impactedTestSuites, graphRoot);
  if (impactedTestSuites.every((s) => s.endsWith('.mjs'))) {
    return `node --test ${impactedTestSuites.join(' ')}`;
  }
  const hasFrontendPkg = fs.existsSync(path.join(graphRoot, 'frontend', 'package.json'));
  const relSuites = impactedTestSuites.map((s) => (s.startsWith('frontend/') ? s.slice('frontend/'.length) : s));
  return hasFrontendPkg ? `npm test --prefix frontend -- ${relSuites.join(' ')}` : `npm test -- ${impactedTestSuites.join(' ')}`;
}
