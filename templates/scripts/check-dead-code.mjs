#!/usr/bin/env node
// @ts-check
/**
 * templates/scripts/check-dead-code.mjs — Sensor Zero-Deps de Código Morto & Imports Órfãos (JS/TS)
 *
 * Detecta imports locais não utilizados e exports nomeados órfãos em projetos JavaScript/TypeScript
 * sem exigir knip ou dependências externas.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTsConfigAliases, readJsoncSafe, resolveJsTsImportPath } from './aegis-project-topology.mjs';
import { buildWorkspacePackageMap, collectJsFilesInDirs, stripJsComments } from './check-architecture-boundaries.mjs';

const DEFAULT_SOURCE_DIRS = ['src', 'app', 'frontend/src', 'backend/src', 'packages', 'apps'];
const REFERENCE_SCAN_DIRS = ['src', 'app', 'frontend', 'backend', 'packages', 'apps', 'tests', 'test', '__tests__', 'scripts', 'bin'];
const IGNORED_SEGMENT_SET = new Set(['.opencode', '.claude', '.cursor', '.kiro', '.agents', '.agent', '.gemini']);
const CONFIG_FILE_RE = /\.config\.[cm]?[jt]sx?$/i;
const ENTRYPOINT_BASENAME_RE = /^(?:index|main|app|server|cli|page|layout|route|loading|error|not-found|global-error|template|default|middleware|instrumentation|proxy)\.[cm]?[jt]sx?$/i;
const ENTRYPOINT_DIR_RE = /(?:^|\/)(?:pages|routes|api|bin|scripts|tests?|__tests__)\//i;
const IMPORT_STMT_RE = /^\s*import\s+(?:type\s+)?(?!['"])([^;]*?)\s+from\s+['"]([^'"]+)['"]\s*;?/gm;
const NAMED_EXPORT_RE = /^\s*export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm;
const BARREL_STAR_REEXPORT_RE = /\bexport\s+(?:type\s+)?\*\s+(?:as\s+[A-Za-z_$][A-Za-z0-9_$]*\s+)?from\s+['"]([^'"]+)['"]/g;
const NAMED_REEXPORT_FROM_RE = /\bexport\s+(?:type\s+)?\{([\s\S]*?)\}\s+from\s+['"]([^'"]+)['"]/g;

function readDeadCodeConfig(rootDir) {
  const defaults = { sourceDirs: DEFAULT_SOURCE_DIRS, checkUnusedImports: true, checkUnusedExports: true, ignoreFiles: /** @type {string[]} */ ([]) };
  const cfg = readJsoncSafe(path.join(rootDir, 'harness.config.json'), null);
  const raw = cfg?.deadCode;
  if (!raw || typeof raw !== 'object') return defaults;
  return {
    sourceDirs: Array.isArray(raw.sourceDirs) ? raw.sourceDirs.map(String) : DEFAULT_SOURCE_DIRS,
    checkUnusedImports: raw.checkUnusedImports !== false,
    checkUnusedExports: raw.checkUnusedExports !== false,
    ignoreFiles: Array.isArray(raw.ignoreFiles) ? raw.ignoreFiles.map(String) : [],
  };
}

function parseNamedBindings(clause) {
  const names = [];
  for (const part of clause.split(',')) {
    const cleaned = part.replace(/^\s*type\s+/, '').trim();
    if (!cleaned) continue;
    const asMatch = /\bas\s+([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(cleaned);
    names.push(asMatch ? asMatch[1] : cleaned.split(/\s+/)[0]);
  }
  return names;
}

function extractImportBindings(clause) {
  const trimmed = clause.trim();
  /** @type {string[]} */
  const bindings = [];
  const braceMatch = /\{([\s\S]*?)\}/.exec(trimmed);
  if (braceMatch) bindings.push(...parseNamedBindings(braceMatch[1]));
  const withoutBraces = trimmed.replace(/\{[\s\S]*?\}/, '').trim();
  const nsMatch = /\*\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)/.exec(withoutBraces);
  if (nsMatch) bindings.push(nsMatch[1]);
  const defaultPart = withoutBraces.replace(/\*\s+as\s+[A-Za-z_$][A-Za-z0-9_$]*/, '').replace(/,/g, '').trim();
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(defaultPart)) bindings.push(defaultPart);
  return bindings;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findUnusedImportsInFile(filePath, relPath, cleanedSource) {
  const isJsx = filePath.endsWith('.jsx') || filePath.endsWith('.tsx');
  /** @type {string[]} */
  const bindings = [];
  for (const match of cleanedSource.matchAll(IMPORT_STMT_RE)) {
    bindings.push(...extractImportBindings(match[1]));
  }
  if (bindings.length === 0) return [];
  const body = cleanedSource.replace(IMPORT_STMT_RE, '');
  /** @type {string[]} */
  const findings = [];
  for (const ident of new Set(bindings)) {
    if (ident.startsWith('_') || (isJsx && ident === 'React')) continue;
    const usageRe = new RegExp(`\\b${escapeRegExp(ident)}\\b`);
    if (!usageRe.test(body)) findings.push(`[DEAD-IMPORT] ${relPath}: unused import '${ident}'`);
  }
  return findings;
}

function readPackageEntrypoints(rootDir) {
  const entries = new Set();
  const pkg = readJsoncSafe(path.join(rootDir, 'package.json'), null);
  if (!pkg || typeof pkg !== 'object') return entries;
  const addRel = (val) => {
    if (typeof val === 'string') entries.add(path.resolve(rootDir, val));
  };
  addRel(pkg.main);
  addRel(pkg.module);
  if (typeof pkg.bin === 'string') addRel(pkg.bin);
  else if (pkg.bin && typeof pkg.bin === 'object') Object.values(pkg.bin).forEach(addRel);
  return entries;
}

function parseSourceSymbolsFromClause(clause) {
  const symbols = new Set();
  for (const part of clause.split(',')) {
    const cleaned = part.replace(/^\s*type\s+/, '').trim();
    if (!cleaned) continue;
    const orig = cleaned.split(/\s+as\s+/)[0]?.trim() ?? '';
    if (orig && orig !== 'default') symbols.add(orig);
  }
  return symbols;
}

function recordNamedImportOrReexport(importedSymbolsByTarget, resolvedPath, clause) {
  const parsed = parseSourceSymbolsFromClause(clause);
  if (parsed.size === 0) return;
  const existing = importedSymbolsByTarget.get(resolvedPath) ?? new Set();
  for (const sym of parsed) existing.add(sym);
  importedSymbolsByTarget.set(resolvedPath, existing);
}

function collectModuleReferenceIndex(allFiles, fileContents, resolveCtx) {
  const barrelTargets = new Set();
  /** @type {Map<string, Set<string>>} */
  const importedSymbolsByTarget = new Map();
  for (const file of allFiles) {
    const content = fileContents.get(file) ?? '';
    for (const match of content.matchAll(BARREL_STAR_REEXPORT_RE)) {
      const resolved = resolveJsTsImportPath(file, match[1], resolveCtx);
      if (resolved) barrelTargets.add(resolved);
    }
    for (const match of content.matchAll(NAMED_REEXPORT_FROM_RE)) {
      const resolved = resolveJsTsImportPath(file, match[2], resolveCtx);
      if (resolved) recordNamedImportOrReexport(importedSymbolsByTarget, resolved, match[1]);
    }
    for (const match of content.matchAll(IMPORT_STMT_RE)) {
      const resolved = resolveJsTsImportPath(file, match[2], resolveCtx);
      const braceMatch = /\{([\s\S]*?)\}/.exec(match[1]);
      if (resolved && braceMatch) recordNamedImportOrReexport(importedSymbolsByTarget, resolved, braceMatch[1]);
    }
  }
  return { barrelTargets, importedSymbolsByTarget };
}

function isExemptFromUnusedExport({ filePath, relPath, pkgEntries, barrelTargets }) {
  if (pkgEntries.has(filePath) || barrelTargets.has(filePath)) return true;
  if (ENTRYPOINT_BASENAME_RE.test(path.basename(filePath))) return true;
  return ENTRYPOINT_DIR_RE.test(relPath);
}

function isSymbolReferencedElsewhere({ symbol, ownerFile, allFiles, fileContents, importedSymbolsByTarget }) {
  if (importedSymbolsByTarget.get(ownerFile)?.has(symbol)) return true;
  const re = new RegExp(`\\b${escapeRegExp(symbol)}\\b`);
  for (const otherFile of allFiles) {
    if (otherFile === ownerFile) continue;
    if (re.test(fileContents.get(otherFile) ?? '')) return true;
  }
  return false;
}

function findUnusedExportsInFile(ctx) {
  const { filePath, relPath, cleanedSource, allFiles, fileContents, importedSymbolsByTarget } = ctx;
  /** @type {string[]} */
  const findings = [];
  for (const match of cleanedSource.matchAll(NAMED_EXPORT_RE)) {
    const symbol = match[1];
    if (symbol.startsWith('_')) continue;
    if (!isSymbolReferencedElsewhere({ symbol, ownerFile: filePath, allFiles, fileContents, importedSymbolsByTarget })) {
      findings.push(`[DEAD-EXPORT] ${relPath}: unused export '${symbol}'`);
    }
  }
  return findings;
}

function hasIgnoredDirSegment(rootDir, absFile) {
  const rel = path.relative(rootDir, absFile).replace(/\\/g, '/');
  return rel.split('/').some((seg) => IGNORED_SEGMENT_SET.has(seg));
}

function prepareDeadCodeWorkspace(absRoot, cfg) {
  const sourceFiles = collectJsFilesInDirs(absRoot, cfg.sourceDirs, false).filter(
    (f) => !CONFIG_FILE_RE.test(f) && !hasIgnoredDirSegment(absRoot, f),
  );
  const allReferenceFiles = Array.from(
    new Set([...sourceFiles, ...collectJsFilesInDirs(absRoot, REFERENCE_SCAN_DIRS, true)]),
  ).filter((f) => !hasIgnoredDirSegment(absRoot, f));
  /** @type {Map<string, string>} */
  const fileContents = new Map();
  for (const file of allReferenceFiles) {
    fileContents.set(file, stripJsComments(fs.readFileSync(file, 'utf8')));
  }
  const resolveCtx = {
    repoRoot: absRoot,
    knownFiles: new Set(allReferenceFiles.map((f) => path.resolve(f))),
    tsAliases: loadTsConfigAliases(absRoot),
    workspaceMap: buildWorkspacePackageMap(absRoot),
  };
  return { sourceFiles, allReferenceFiles, fileContents, resolveCtx };
}

/**
 * Executa a verificação zero-deps de imports não utilizados e exports órfãos em JS/TS.
 * Exemplo: const report = checkJsDeadCode(process.cwd());
 * @param {string} [rootDir]
 */
export function checkJsDeadCode(rootDir = process.cwd()) {
  const absRoot = path.resolve(rootDir);
  const cfg = readDeadCodeConfig(absRoot);
  const { sourceFiles, allReferenceFiles, fileContents, resolveCtx } = prepareDeadCodeWorkspace(absRoot, cfg);
  const pkgEntries = readPackageEntrypoints(absRoot);
  const { barrelTargets, importedSymbolsByTarget } = collectModuleReferenceIndex(allReferenceFiles, fileContents, resolveCtx);
  /** @type {string[]} */
  const findings = [];

  for (const filePath of sourceFiles) {
    const relPath = path.relative(absRoot, filePath).replace(/\\/g, '/');
    if (cfg.ignoreFiles.some((pattern) => relPath.includes(pattern))) continue;
    const cleanedSource = fileContents.get(filePath) ?? '';
    if (cfg.checkUnusedImports) findings.push(...findUnusedImportsInFile(filePath, relPath, cleanedSource));
    if (cfg.checkUnusedExports && !isExemptFromUnusedExport({ filePath, relPath, pkgEntries, barrelTargets })) {
      findings.push(
        ...findUnusedExportsInFile({ filePath, relPath, cleanedSource, allFiles: allReferenceFiles, fileContents, importedSymbolsByTarget }),
      );
    }
  }
  return { ok: findings.length === 0, scannedFiles: sourceFiles.length, findings };
}

function runCli() {
  const report = checkJsDeadCode(process.cwd());
  if (!report.ok) {
    for (const item of report.findings) process.stderr.write(`${item}\n`);
    process.stderr.write(`❌ [Dead Code] ${report.findings.length} ocorrência(s) de código morto/import órfão detectada(s).\n`);
    process.exit(1);
  }
  process.stdout.write(`✅ [Dead Code] ${report.scannedFiles} arquivo(s) JS/TS verificado(s); 0 imports ou exports órfãos.\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  runCli();
}
