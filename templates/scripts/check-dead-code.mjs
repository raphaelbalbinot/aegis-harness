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
import { collectJsFilesInDirs, resolveRelativeImport, stripJsComments } from './check-architecture-boundaries.mjs';

const DEFAULT_SOURCE_DIRS = ['src', 'app', 'frontend/src', 'backend/src', 'packages', 'apps'];
const REFERENCE_SCAN_DIRS = ['src', 'app', 'frontend', 'backend', 'packages', 'apps', 'tests', 'test', '__tests__', 'scripts', 'bin'];
const CONFIG_FILE_RE = /\.config\.[cm]?[jt]sx?$/i;
const ENTRYPOINT_BASENAME_RE = /^(?:index|main|app|server|cli|page|layout|route|loading|error|not-found|global-error|template|default|middleware|instrumentation|proxy)\.[cm]?[jt]sx?$/i;
const ENTRYPOINT_DIR_RE = /(?:^|\/)(?:pages|routes|api|bin|scripts|tests?|__tests__)\//i;
const IMPORT_STMT_RE = /^\s*import\s+(?:type\s+)?(?!['"])([^;]*?)\s+from\s+['"][^'"]+['"]\s*;?/gm;
const NAMED_EXPORT_RE = /^\s*export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm;
const BARREL_REEXPORT_RE = /\bexport\s+\*\s+(?:as\s+[A-Za-z_$][A-Za-z0-9_$]*\s+)?from\s+['"](\.[^'"]+)['"]/g;

function readDeadCodeConfig(rootDir) {
  const defaults = { sourceDirs: DEFAULT_SOURCE_DIRS, checkUnusedImports: true, checkUnusedExports: true, ignoreFiles: /** @type {string[]} */ ([]) };
  const cfgPath = path.join(rootDir, 'harness.config.json');
  if (!fs.existsSync(cfgPath)) return defaults;
  try {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, ''));
    const raw = cfg?.deadCode;
    if (!raw || typeof raw !== 'object') return defaults;
    return {
      sourceDirs: Array.isArray(raw.sourceDirs) ? raw.sourceDirs.map(String) : DEFAULT_SOURCE_DIRS,
      checkUnusedImports: raw.checkUnusedImports !== false,
      checkUnusedExports: raw.checkUnusedExports !== false,
      ignoreFiles: Array.isArray(raw.ignoreFiles) ? raw.ignoreFiles.map(String) : [],
    };
  } catch {
    return defaults;
  }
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
  const pkgPath = path.join(rootDir, 'package.json');
  if (!fs.existsSync(pkgPath)) return entries;
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8').replace(/^\uFEFF/, ''));
    const addRel = (val) => {
      if (typeof val === 'string') entries.add(path.resolve(rootDir, val));
    };
    addRel(pkg.main);
    addRel(pkg.module);
    if (typeof pkg.bin === 'string') addRel(pkg.bin);
    else if (pkg.bin && typeof pkg.bin === 'object') Object.values(pkg.bin).forEach(addRel);
  } catch {
    return entries;
  }
  return entries;
}

function collectBarrelReexportTargets(allFiles, fileContents) {
  const targets = new Set();
  for (const file of allFiles) {
    const content = fileContents.get(file) ?? '';
    for (const match of content.matchAll(BARREL_REEXPORT_RE)) {
      const resolved = resolveRelativeImport(file, match[1]);
      if (resolved) targets.add(resolved);
    }
  }
  return targets;
}

function isExemptFromUnusedExport({ filePath, relPath, pkgEntries, barrelTargets }) {
  if (pkgEntries.has(filePath) || barrelTargets.has(filePath)) return true;
  if (ENTRYPOINT_BASENAME_RE.test(path.basename(filePath))) return true;
  return ENTRYPOINT_DIR_RE.test(relPath);
}

function isSymbolReferencedElsewhere({ symbol, ownerFile, allFiles, fileContents }) {
  const re = new RegExp(`\\b${escapeRegExp(symbol)}\\b`);
  for (const otherFile of allFiles) {
    if (otherFile === ownerFile) continue;
    if (re.test(fileContents.get(otherFile) ?? '')) return true;
  }
  return false;
}

function findUnusedExportsInFile({ filePath, relPath, cleanedSource, allFiles, fileContents }) {
  /** @type {string[]} */
  const findings = [];
  for (const match of cleanedSource.matchAll(NAMED_EXPORT_RE)) {
    const symbol = match[1];
    if (symbol.startsWith('_')) continue;
    if (!isSymbolReferencedElsewhere({ symbol, ownerFile: filePath, allFiles, fileContents })) {
      findings.push(`[DEAD-EXPORT] ${relPath}: unused export '${symbol}'`);
    }
  }
  return findings;
}

/**
 * Executa a verificação zero-deps de imports não utilizados e exports órfãos em JS/TS.
 * Exemplo: const report = checkJsDeadCode(process.cwd());
 * @param {string} [rootDir]
 */
export function checkJsDeadCode(rootDir = process.cwd()) {
  const cfg = readDeadCodeConfig(rootDir);
  const sourceFiles = collectJsFilesInDirs(rootDir, cfg.sourceDirs, false).filter((f) => !CONFIG_FILE_RE.test(f));
  const allReferenceFiles = Array.from(new Set([...sourceFiles, ...collectJsFilesInDirs(rootDir, REFERENCE_SCAN_DIRS, true)]));
  /** @type {Map<string, string>} */
  const fileContents = new Map();
  for (const file of allReferenceFiles) {
    fileContents.set(file, stripJsComments(fs.readFileSync(file, 'utf8')));
  }
  const pkgEntries = readPackageEntrypoints(rootDir);
  const barrelTargets = collectBarrelReexportTargets(allReferenceFiles, fileContents);
  /** @type {string[]} */
  const findings = [];

  for (const filePath of sourceFiles) {
    const relPath = path.relative(rootDir, filePath).replace(/\\/g, '/');
    if (cfg.ignoreFiles.some((pattern) => relPath.includes(pattern))) continue;
    const cleanedSource = fileContents.get(filePath) ?? '';
    if (cfg.checkUnusedImports) findings.push(...findUnusedImportsInFile(filePath, relPath, cleanedSource));
    if (cfg.checkUnusedExports && !isExemptFromUnusedExport({ filePath, relPath, pkgEntries, barrelTargets })) {
      findings.push(...findUnusedExportsInFile({ filePath, relPath, cleanedSource, allFiles: allReferenceFiles, fileContents }));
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
