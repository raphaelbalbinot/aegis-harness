#!/usr/bin/env node
// @ts-check
/**
 * scripts/aegis-diff-mutator.mjs — Micro-Mutador Diferencial Isolado em Git Worktree (GF-03/GF-06)
 *
 * Executa mutações exclusivamente em worktree Git desanexado dentro de `os.tmpdir()` (zero escrita
 * no working tree principal), com cache segregado em `<gitDir>/aegis-mutation-cache.json` e runner
 * configurável/auto-detectado validado contra CWE-78 (`shell: false`).
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { classifyRepoFile } from './aegis-project-topology.mjs';
import {
  listPorcelainEntries,
  resolveGitDir,
  resolveWinExecutable,
  validateSafeCommand,
} from './aegis-runtime-core.mjs';

const MAX_MUTANTS_TOTAL = 12;
const MAX_TOTAL_BUDGET_MS = 30000;
const MAX_BASELINE_TEST_MS = 8000;
const MIN_MUTANT_TIMEOUT_MS = 1500;
const MAX_MUTANT_TIMEOUT_MS = 8000;
const MUTANT_TIMEOUT_MULTIPLIER = 3;
const MIN_MUTANTS_FOR_SCORE_GATE = 3;
const MIN_PASSING_SCORE_PCT = 80;
const PERCENT_SCALE = 100;
const WORKTREE_HASH_LEN = 12;
const MIN_STEM_MATCH_LEN = 4;

const MUTABLE_SOURCE_RE = /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|cs|dart|swift|php)$/i;
const JS_OR_PHP_EXT_RE = /\.(?:[cm]?[jt]sx?|php)$/i;
const TEST_DIR_RE = /(?:^|\/)(?:tests?|__tests__|spec)\//i;
const TEST_SUFFIX_RE = /(?:\.(?:test|spec)\.[cm]?[jt]sx?$|(?<=^|\/)test_[^/]+\.py$|_test\.(?:py|go|rs|dart)$)/i;
const PASCAL_TEST_SUFFIX_RE = /Tests?\.(?:java|kt|cs|swift|php)$/;
const SECURITY_FILE_RE = /(?:^|\/|[._-])(?:auth|guard|rbac|token|webhook|crypto|permission|session|verifier)(?:[._-]|\/|\.)/i;
const CORE_DOMAIN_RE = /(?:^|\/)(?:domain|core|engine|calculation|pricing|billing|validators)(?:\/|[._-])/i;
const LOOP_HEADER_RE = /\b(?:for|while)\s*\(/;
const LOG_OR_COMMENT_RE = /^\s*(?:\/\/|#|\/\*|\*)|console\.|logger\.|process\.std(?:out|err)\.write|println!\s*\(|System\.out\.print|Console\.Write/;
const IGNORED_SYNC_PATH_RE = /(?:^|\/)(?:node_modules|\.venv|\.git)(?:\/|$)/;
const FLUTTER_MANIFEST_RE = /^\s*flutter\s*:/m;
const WORKSPACE_CONTAINERS = ['packages', 'apps'];
const IGNORED_WALK_DIRS = new Set(['node_modules', 'target', 'build', 'bin', 'obj', 'vendor', 'dist', 'coverage', '__pycache__']);

const PYTHON_OPERATOR_MUTATIONS = [
  ['>=', '>'],
  ['<=', '<'],
  ['==', '!='],
  ['!=', '=='],
  [' and ', ' or '],
  [' or ', ' and '],
];
const JS_PHP_OPERATOR_MUTATIONS = [
  ['>=', '>'],
  ['<=', '<'],
  ['===', '!=='],
  ['!==', '==='],
  ['==', '!='],
  ['!=', '=='],
  ['&&', '||'],
  ['||', '&&'],
];
const STATIC_BRACE_OPERATOR_MUTATIONS = [
  ['>=', '>'],
  ['<=', '<'],
  ['==', '!='],
  ['!=', '=='],
  ['&&', '||'],
  ['||', '&&'],
];

/**
 * Calcula o diretório determinístico do Git worktree desanexado em `os.tmpdir()` para o repositório.
 * Exemplo: const wtDir = resolveMutatorWorktreeDir(process.cwd());
 *
 * @param {string} repoRoot
 */
export function resolveMutatorWorktreeDir(repoRoot) {
  const resolvedRoot = path.resolve(repoRoot);
  const hash = crypto.createHash('sha256').update(resolvedRoot).digest('hex').slice(0, WORKTREE_HASH_LEN);
  return path.join(os.tmpdir(), `aegis-mutator-${hash}`);
}

function resolveGitDirOrNull(repoRoot) {
  try {
    return resolveGitDir(repoRoot);
  } catch {
    return null;
  }
}

/**
 * Verifica se um caminho relativo pertence a suíte/arquivo de testes em qualquer uma das 10 stacks.
 * Exemplo: isTestFileRelPath('src/auth/AuthGuardTest.java') === true
 *
 * @param {string} relPath
 * @returns {boolean}
 */
export function isTestFileRelPath(relPath) {
  const norm = String(relPath ?? '').replace(/\\/g, '/');
  return classifyRepoFile(norm).isTest || TEST_DIR_RE.test(norm) || TEST_SUFFIX_RE.test(norm) || PASCAL_TEST_SUFFIX_RE.test(norm);
}

/**
 * Seleciona a tabela de mutação de operadores específica para a linguagem do arquivo alvo (BDD-07).
 * Exemplo: selectOperatorMutations('src/domain/calc.py')
 *
 * @param {string} relFile
 * @returns {string[][]}
 */
export function selectOperatorMutations(relFile) {
  const lower = String(relFile ?? '').toLowerCase();
  if (lower.endsWith('.py')) return PYTHON_OPERATOR_MUTATIONS;
  if (JS_OR_PHP_EXT_RE.test(lower)) return JS_PHP_OPERATOR_MUTATIONS;
  return STATIC_BRACE_OPERATOR_MUTATIONS;
}

function readHeadShaSafe(repoRoot) {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
    }).trim();
  } catch {
    return 'UNBORN';
  }
}

function loadCriticalThreatPaths(repoRoot) {
  const tmPath = path.join(repoRoot, 'workspace', 'kb', 'THREAT_MODEL.md');
  if (!fs.existsSync(tmPath)) return [];
  const content = fs.readFileSync(tmPath, 'utf8');
  const critLine = content.split(/\r?\n/).find((l) => /\*\*`?CRITICAL`?\*\*/i.test(l)) ?? '';
  return Array.from(critLine.matchAll(/`([^`]+)`/g))
    .map((m) => m[1].trim())
    .filter((token) => token !== 'CRITICAL');
}

function matchesCriticalThreatEntry(normPath, entry) {
  if (normPath === entry || normPath.endsWith(`/${entry}`)) return true;
  return entry.endsWith('/*') && normPath.startsWith(entry.slice(0, -1));
}

/**
 * Classifica se o arquivo modificado é alvo elegível de mutação (superfície de segurança ou domínio core — GF-07).
 * Exemplo: classifyMutationTarget('frontend/components/Button.tsx').eligible === false
 *
 * @param {string} relPath
 * @param {string[]} [criticalEntries]
 */
export function classifyMutationTarget(relPath, criticalEntries = []) {
  const norm = relPath.replace(/\\/g, '/');
  if (!MUTABLE_SOURCE_RE.test(norm) || isTestFileRelPath(norm)) {
    return { eligible: false, isSecurityCritical: false };
  }
  const inThreatCritical = criticalEntries.some((entry) => matchesCriticalThreatEntry(norm, entry));
  const isSecurity = inThreatCritical || SECURITY_FILE_RE.test(norm);
  const isDomain = CORE_DOMAIN_RE.test(norm);
  return { eligible: isSecurity || isDomain, isSecurityCritical: isSecurity };
}

function readDiffText(repoRoot, explicitDiff) {
  if (explicitDiff !== undefined) return String(explicitDiff ?? '');
  try {
    return execFileSync('git', ['diff', 'HEAD', '--unified=0', '--no-color'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
    });
  } catch {
    return '';
  }
}

function collectAddedLineNumbersByFile(repoRoot, explicitDiff) {
  const diffText = readDiffText(repoRoot, explicitDiff);
  /** @type {Map<string, Set<number>>} */
  const lineMap = new Map();
  let curFile = '';
  let curLine = 0;
  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      curFile = line.slice('+++ b/'.length).trim();
      if (!lineMap.has(curFile)) lineMap.set(curFile, new Set());
      continue;
    }
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      curLine = Number.parseInt(hunk[1], 10);
      continue;
    }
    if (!curFile || line.startsWith('--- ')) continue;
    if (line.startsWith('+')) {
      lineMap.get(curFile)?.add(curLine);
      curLine += 1;
    }
  }
  return lineMap;
}

function walkTestCandidates(dirPath, rootDir) {
  if (!fs.existsSync(dirPath)) return [];
  const collected = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (IGNORED_WALK_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      collected.push(...walkTestCandidates(full, rootDir));
    } else if (isTestFileRelPath(path.relative(rootDir, full))) {
      collected.push(full);
    }
  }
  return collected;
}

function matchesUnitTestName(testName, baseStem) {
  const lowerTest = testName.toLowerCase();
  const lowerStem = baseStem.toLowerCase();
  const snakeStem = baseStem.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
  if (lowerTest.startsWith(`${lowerStem}.test.`) || lowerTest.startsWith(`${lowerStem}.spec.`)) return true;
  if (lowerTest === `test_${lowerStem}.py` || lowerTest === `test_${snakeStem}.py` || lowerTest === `${lowerStem}.rs`) return true;
  if (lowerTest.startsWith(`${lowerStem}_test.`) || lowerTest.startsWith(`${snakeStem}_test.`)) return true;
  return lowerTest.startsWith(`${lowerStem}test.`) || lowerTest.startsWith(`${lowerStem}tests.`);
}

const TEST_IMPORT_LINE_RE = /(?:^\s*(?:import|from|use|using)\b|\bfrom\s+['"]|\b(?:require|import)\s*\()/;

function scoreUnitTestCandidate(absTest, baseStem, sourceBaseName) {
  if (matchesUnitTestName(path.basename(absTest), baseStem)) return 3;
  try {
    const content = fs.readFileSync(absTest, 'utf8');
    const importsSource = content.split(/\r?\n/).some((line) => TEST_IMPORT_LINE_RE.test(line) && (line.includes(sourceBaseName) || (baseStem.length >= MIN_STEM_MATCH_LEN && line.includes(baseStem))));
    return importsSource ? 2 : 0;
  } catch {
    return 0;
  }
}

function findMatchingTestRelPath(repoRoot, relSourceFile) {
  const baseStem = path.basename(relSourceFile).replace(MUTABLE_SOURCE_RE, '');
  const sourceBaseName = path.basename(relSourceFile);
  const scored = walkTestCandidates(repoRoot, repoRoot)
    .map((absTest) => ({ absTest, score: scoreUnitTestCandidate(absTest, baseStem, sourceBaseName) }))
    .filter((item) => item.score > 0);
  if (scored.length === 0) return null;
  scored.sort((a, b) => (b.score - a.score) || (a.absTest.length - b.absTest.length));
  return path.relative(repoRoot, scored[0].absTest).replace(/\\/g, '/');
}

function extractRawMutationRunner(repoRoot, overrideRunner) {
  let raw = overrideRunner;
  if (raw === undefined) {
    const configPath = path.join(repoRoot, 'harness.config.json');
    if (!fs.existsSync(configPath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
      raw = parsed?.mutationRunner;
    } catch {
      return null;
    }
  }
  if (typeof raw === 'string') return raw.trim() || null;
  if (raw && typeof raw === 'object' && typeof raw.command === 'string') return raw.command.trim() || null;
  return null;
}

function validateMutationRunnerCommand(rawCommand) {
  const check = validateSafeCommand(rawCommand);
  if (!check.ok) return { ok: false, reason: check.reason };
  return { ok: true, bin: check.bin, baseArgs: check.baseArgs, rawCommand };
}

function resolveVenvPythonRunner(repoRoot, chosenRel) {
  const isWin = process.platform === 'win32';
  const pytestRel = isWin ? '.venv/Scripts/pytest.exe' : '.venv/bin/pytest';
  const pythonRel = isWin ? '.venv/Scripts/python.exe' : '.venv/bin/python';
  const absPytest = path.join(repoRoot, pytestRel);
  if (fs.existsSync(absPytest)) {
    return { testFile: chosenRel, bin: absPytest, args: [chosenRel, '-q'], isPythonVenv: true, runnerId: pytestRel };
  }
  const absPython = path.join(repoRoot, pythonRel);
  if (fs.existsSync(absPython)) {
    return { testFile: chosenRel, bin: absPython, args: ['-m', 'pytest', chosenRel, '-q'], isPythonVenv: true, runnerId: pythonRel };
  }
  return { testFile: chosenRel, bin: 'pytest', args: [chosenRel, '-q'], isPythonVenv: false, runnerId: 'pytest' };
}

function readJsRunnerFromPkg(pkgPath) {
  if (!fs.existsSync(pkgPath)) return '';
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8').replace(/^\uFEFF/, ''));
    const allDeps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
    const testScript = String(pkg.scripts?.test ?? '');
    if (allDeps.vitest || /\bvitest\b/i.test(testScript)) return 'vitest';
    if (allDeps.jest || /\bjest\b/i.test(testScript)) return 'jest';
  } catch {
    return '';
  }
  return '';
}

function detectJsRunnerKind(repoRoot, chosenRel) {
  const parts = chosenRel.split('/');
  if (parts.length >= 2 && WORKSPACE_CONTAINERS.includes(parts[0])) {
    const wsKind = readJsRunnerFromPkg(path.join(repoRoot, parts[0], parts[1], 'package.json'));
    if (wsKind) return wsKind;
  }
  return readJsRunnerFromPkg(path.join(repoRoot, 'package.json')) || 'node';
}

function resolveConfiguredBin(repoRoot, rawBin, isVenv) {
  if (rawBin === 'node') return process.execPath;
  if (isVenv) return path.join(repoRoot, rawBin);
  return rawBin;
}

function buildConfiguredRunnerSpec(repoRoot, chosenRel, configuredRunner) {
  const isVenv = configuredRunner.bin.startsWith('.venv/');
  const resolvedBin = resolveConfiguredBin(repoRoot, configuredRunner.bin, isVenv);
  const pkgDir = path.posix.dirname(chosenRel);
  const targetArg = configuredRunner.bin === 'go' && chosenRel.endsWith('_test.go')
    ? (pkgDir === '.' ? '.' : `./${pkgDir}`)
    : chosenRel;
  const hasPlaceholder = configuredRunner.baseArgs.includes('{testFile}');
  const args = hasPlaceholder
    ? configuredRunner.baseArgs.map((arg) => (arg === '{testFile}' ? targetArg : arg))
    : [...configuredRunner.baseArgs, targetArg];
  return { testFile: chosenRel, bin: resolvedBin, args, isPythonVenv: isVenv, runnerId: configuredRunner.rawCommand };
}

function resolveJvmOrDotnetRunner(repoRoot, chosenRel) {
  const stem = path.basename(chosenRel).replace(/\.(?:java|kt|cs)$/i, '');
  if (chosenRel.toLowerCase().endsWith('.cs')) {
    return { testFile: chosenRel, bin: 'dotnet', args: ['test', '--filter', stem], isPythonVenv: false, runnerId: 'dotnet test' };
  }
  if (fs.existsSync(path.join(repoRoot, 'pom.xml'))) {
    return { testFile: chosenRel, bin: 'mvn', args: ['test', `-Dtest=${stem}`], isPythonVenv: false, runnerId: 'mvn test' };
  }
  return { testFile: chosenRel, bin: 'gradle', args: ['test', '--tests', stem], isPythonVenv: false, runnerId: 'gradle test' };
}

function resolveMobileOrPhpOrRustRunner(repoRoot, chosenRel) {
  const lower = chosenRel.toLowerCase();
  if (lower.endsWith('.rs')) {
    const intMatch = chosenRel.match(/(?:^|\/)tests\/([^/]+)\.rs$/);
    const args = intMatch ? ['test', '--test', intMatch[1]] : ['test'];
    return { testFile: chosenRel, bin: 'cargo', args, isPythonVenv: false, runnerId: 'cargo test' };
  }
  if (lower.endsWith('.dart')) {
    const pubspec = path.join(repoRoot, 'pubspec.yaml');
    const isFlutter = fs.existsSync(pubspec) && FLUTTER_MANIFEST_RE.test(fs.readFileSync(pubspec, 'utf8').replace(/#.*$/gm, ''));
    const bin = isFlutter ? 'flutter' : 'dart';
    return { testFile: chosenRel, bin, args: ['test', chosenRel], isPythonVenv: false, runnerId: `${bin} test` };
  }
  if (lower.endsWith('.swift')) {
    return { testFile: chosenRel, bin: 'swift', args: ['test', '--filter', path.basename(chosenRel, '.swift')], isPythonVenv: false, runnerId: 'swift test' };
  }
  const hasVendorPhpunit = fs.existsSync(path.join(repoRoot, 'vendor', 'bin', 'phpunit')) || fs.existsSync(path.join(repoRoot, 'vendor', 'bin', 'phpunit.bat'));
  const phpBin = hasVendorPhpunit ? 'vendor/bin/phpunit' : 'phpunit';
  return { testFile: chosenRel, bin: phpBin, args: [chosenRel], isPythonVenv: false, runnerId: phpBin };
}

/**
 * Auto-detecta o runner direto de testes unitários para qualquer uma das 10 stacks suportadas (BDD-07).
 * Exemplo: resolveAutoMutationRunner(process.cwd(), 'src/auth/guard_test.go')
 *
 * @param {string} repoRoot
 * @param {string} chosenRel
 */
export function resolveAutoMutationRunner(repoRoot, chosenRel) {
  const lower = chosenRel.toLowerCase();
  if (lower.endsWith('.py')) return resolveVenvPythonRunner(repoRoot, chosenRel);
  if (lower.endsWith('.go')) {
    const pkgDir = path.posix.dirname(chosenRel);
    return { testFile: chosenRel, bin: 'go', args: ['test', pkgDir === '.' ? '.' : `./${pkgDir}`], isPythonVenv: false, runnerId: 'go test' };
  }
  if (/\.(?:java|kt|cs)$/i.test(lower)) return resolveJvmOrDotnetRunner(repoRoot, chosenRel);
  if (/\.(?:rs|dart|swift|php)$/i.test(lower)) return resolveMobileOrPhpOrRustRunner(repoRoot, chosenRel);
  const jsKind = detectJsRunnerKind(repoRoot, chosenRel);
  if (jsKind === 'vitest') return { testFile: chosenRel, bin: 'npx', args: ['vitest', 'run', chosenRel], isPythonVenv: false, runnerId: 'npx vitest run' };
  if (jsKind === 'jest') return { testFile: chosenRel, bin: 'npx', args: ['jest', '--runInBand', chosenRel], isPythonVenv: false, runnerId: 'npx jest' };
  return { testFile: chosenRel, bin: process.execPath, args: ['--test', chosenRel], isPythonVenv: false, runnerId: 'node --test' };
}

function resolveLocalRunnerBin(repoRoot, rawBin) {
  if (path.isAbsolute(rawBin) || !rawBin.includes('/')) return rawBin;
  if (process.platform === 'win32' && fs.existsSync(path.join(repoRoot, `${rawBin}.bat`))) {
    return path.join(repoRoot, `${rawBin}.bat`);
  }
  const absCandidate = path.join(repoRoot, rawBin);
  return fs.existsSync(absCandidate) ? absCandidate : rawBin;
}

function maskStringsAndComments(lineText) {
  return lineText
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, (m) => ' '.repeat(m.length))
    .replace(/(?<=[=(,:?!&|[\s])\/(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\\r\n])+\/[gimsuvy]*/g, (m) => ' '.repeat(m.length))
    .replace(/\/\/.*$/, (m) => ' '.repeat(m.length))
    .replace(/(?<=^|\s)#.*$/, (m) => ' '.repeat(m.length));
}

const EQ_COMPOUND_PREFIXES = new Set(['=', '!', '<', '>']);
const LE_COMPOUND_SUFFIXES = new Set(['=', '>']);

function isValidOperatorBoundary(masked, idx, origOp) {
  const prev = masked[idx - 1] ?? '';
  const next = masked[idx + origOp.length] ?? '';
  if (origOp === '==') return !EQ_COMPOUND_PREFIXES.has(prev) && next !== '=';
  if (origOp === '!=') return next !== '=';
  if (origOp === '<=') return prev !== '<' && !LE_COMPOUND_SUFFIXES.has(next);
  if (origOp === '>=') return prev !== '=' && next !== '=';
  return true;
}

function findSafeOperatorIndex(masked, origOp) {
  let searchFrom = 0;
  while (searchFrom < masked.length) {
    const idx = masked.indexOf(origOp, searchFrom);
    if (idx < 0) return -1;
    if (isValidOperatorBoundary(masked, idx, origOp)) return idx;
    searchFrom = idx + 1;
  }
  return -1;
}

function findFirstLineMutation(lineText, operatorTable) {
  const masked = maskStringsAndComments(lineText);
  for (const [origOp, mutOp] of operatorTable) {
    const idx = findSafeOperatorIndex(masked, origOp);
    if (idx < 0) continue;
    return { origOp, mutOp, mutatedLine: `${lineText.slice(0, idx)}${mutOp}${lineText.slice(idx + origOp.length)}` };
  }
  return null;
}

function extractLineMutants(relFile, rawContent, addedLineSet) {
  const eol = rawContent.includes('\r\n') ? '\r\n' : '\n';
  const lines = rawContent.split(eol);
  const operatorTable = selectOperatorMutations(relFile);
  const mutants = [];
  for (const lineNo of Array.from(addedLineSet).sort((a, b) => a - b)) {
    const lineText = lines[lineNo - 1];
    if (!lineText || LOG_OR_COMMENT_RE.test(lineText) || LOOP_HEADER_RE.test(lineText)) continue;
    const hit = findFirstLineMutation(lineText, operatorTable);
    if (!hit) continue;
    const nextLines = [...lines];
    nextLines[lineNo - 1] = hit.mutatedLine;
    mutants.push({ file: relFile, line: lineNo, original: hit.origOp, mutated: hit.mutOp, mutatedBuffer: Buffer.from(nextLines.join(eol), 'utf8') });
  }
  return mutants;
}

function isSubprocessTimeout(err) {
  if (!err || typeof err !== 'object') return false;
  const killedFlag = 'killed' in err && Boolean(err.killed);
  const etimedout = 'code' in err && err.code === 'ETIMEDOUT';
  return killedFlag || etimedout;
}

function runTestRunnerOnce(wtDir, runner, timeoutMs) {
  const started = Date.now();
  const childEnv = { ...process.env, AEGIS_MUTATION_RUN: '1', AEGIS_FINOPS_OFFLINE: '1' };
  delete childEnv.NODE_TEST_CONTEXT;
  if (runner.isPythonVenv) {
    childEnv.PYTHONPATH = childEnv.PYTHONPATH ? `${wtDir}${path.delimiter}${childEnv.PYTHONPATH}` : wtDir;
  }
  const resolvedBin = resolveLocalRunnerBin(runner.repoRoot ?? wtDir, runner.bin);
  const execSpec = resolveWinExecutable(resolvedBin, runner.args);
  try {
    execFileSync(execSpec.bin, execSpec.finalArgs, { cwd: wtDir, stdio: 'ignore', timeout: timeoutMs, shell: false, env: childEnv });
    return { passed: true, timedOut: false, durationMs: Date.now() - started };
  } catch (err) {
    return { passed: false, timedOut: isSubprocessTimeout(err), durationMs: Date.now() - started };
  }
}

function safeUnlinkJunction(linkPath) {
  try {
    if (fs.lstatSync(linkPath).isSymbolicLink()) fs.unlinkSync(linkPath);
  } catch {
    return;
  }
}

function unlinkNodeModulesLinks(wtDir) {
  safeUnlinkJunction(path.join(wtDir, 'node_modules'));
  for (const container of WORKSPACE_CONTAINERS) {
    const absContainer = path.join(wtDir, container);
    if (!fs.existsSync(absContainer)) continue;
    for (const entry of fs.readdirSync(absContainer, { withFileTypes: true })) {
      if (entry.isDirectory()) safeUnlinkJunction(path.join(absContainer, entry.name, 'node_modules'));
    }
  }
}

function createJunctionIfPresent(srcNodeModules, dstNodeModules) {
  if (!fs.existsSync(srcNodeModules) || fs.existsSync(dstNodeModules)) return;
  fs.mkdirSync(path.dirname(dstNodeModules), { recursive: true });
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(srcNodeModules, dstNodeModules, linkType);
}

function linkNodeModulesIntoWorktree(repoRoot, wtDir) {
  createJunctionIfPresent(path.join(repoRoot, 'node_modules'), path.join(wtDir, 'node_modules'));
  for (const container of WORKSPACE_CONTAINERS) {
    const repoContainer = path.join(repoRoot, container);
    if (!fs.existsSync(repoContainer) || !fs.statSync(repoContainer).isDirectory()) continue;
    for (const entry of fs.readdirSync(repoContainer, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      createJunctionIfPresent(path.join(repoContainer, entry.name, 'node_modules'), path.join(wtDir, container, entry.name, 'node_modules'));
    }
  }
}

function resetExistingWorktree(wtDir, headSha) {
  if (!fs.existsSync(path.join(wtDir, '.git'))) return false;
  try {
    execFileSync('git', ['checkout', '--force', '--detach', headSha], { cwd: wtDir, stdio: 'ignore', shell: false });
    execFileSync('git', ['clean', '-fd'], { cwd: wtDir, stdio: 'ignore', shell: false });
    return true;
  } catch {
    return false;
  }
}

function ensureDetachedWorktree(repoRoot, wtDir, headSha) {
  unlinkNodeModulesLinks(wtDir);
  if (resetExistingWorktree(wtDir, headSha)) return;
  if (fs.existsSync(wtDir)) fs.rmSync(wtDir, { recursive: true, force: true });
  try {
    execFileSync('git', ['worktree', 'prune'], { cwd: repoRoot, stdio: 'ignore', shell: false });
  } catch {
    // ignore prune failure on fresh repos
  }
  execFileSync('git', ['worktree', 'add', '--force', '--detach', wtDir, headSha], {
    cwd: repoRoot,
    stdio: 'ignore',
    shell: false,
  });
}

function syncDirtyEntryToWorktree(repoRoot, wtDir, entry) {
  if (entry.origPath) fs.rmSync(path.join(wtDir, entry.origPath), { force: true });
  if (IGNORED_SYNC_PATH_RE.test(entry.path)) return;
  const srcAbs = path.join(repoRoot, entry.path);
  const dstAbs = path.join(wtDir, entry.path);
  const isDeleted = entry.statusXY.includes('D') || !fs.existsSync(srcAbs);
  if (isDeleted) {
    fs.rmSync(dstAbs, { force: true });
    return;
  }
  if (fs.statSync(srcAbs).isFile()) {
    fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
    fs.copyFileSync(srcAbs, dstAbs);
  }
}

function prepareIsolatedWorktree(repoRoot, wtDir, headSha) {
  ensureDetachedWorktree(repoRoot, wtDir, headSha);
  for (const entry of listPorcelainEntries(repoRoot)) {
    syncDirtyEntryToWorktree(repoRoot, wtDir, entry);
  }
  linkNodeModulesIntoWorktree(repoRoot, wtDir);
}

function evaluateMutantsInWorktree({ wtDir, relFile, runner, mutants, mutantTimeoutMs, deadlineMs, isSecurityCritical }) {
  const absWorktreeSource = path.join(wtDir, relFile);
  const origBuf = fs.readFileSync(absWorktreeSource);
  let killed = 0;
  let tested = 0;
  const survivors = [];
  try {
    for (const mutant of mutants) {
      if (Date.now() >= deadlineMs) break;
      fs.writeFileSync(absWorktreeSource, mutant.mutatedBuffer);
      const outcome = runTestRunnerOnce(wtDir, runner, mutantTimeoutMs);
      tested += 1;
      if (!outcome.passed || outcome.timedOut) killed += 1;
      else survivors.push({ file: mutant.file, line: mutant.line, original: mutant.original, mutated: mutant.mutated, testFile: runner.testFile, isSecurityCritical });
    }
  } finally {
    fs.writeFileSync(absWorktreeSource, origBuf);
  }
  return { killed, tested, survivors };
}

function mutateSingleTargetInWorktree({ wtDir, target, remainingSlots, deadlineMs }) {
  const absWorktreeSource = path.join(wtDir, target.relFile);
  if (!fs.existsSync(absWorktreeSource)) return null;
  const baseline = runTestRunnerOnce(wtDir, target.runner, MAX_BASELINE_TEST_MS);
  if (!baseline.passed || baseline.durationMs > MAX_BASELINE_TEST_MS) return null;
  const mutants = extractLineMutants(target.relFile, fs.readFileSync(absWorktreeSource, 'utf8'), target.addedLines).slice(0, remainingSlots);
  if (mutants.length === 0) return null;
  const mutantTimeoutMs = Math.min(MAX_MUTANT_TIMEOUT_MS, Math.max(MIN_MUTANT_TIMEOUT_MS, baseline.durationMs * MUTANT_TIMEOUT_MULTIPLIER));
  return evaluateMutantsInWorktree({
    wtDir,
    relFile: target.relFile,
    runner: target.runner,
    mutants,
    mutantTimeoutMs,
    deadlineMs,
    isSecurityCritical: target.isSecurityCritical,
  });
}

function collectEligibleTargets({ repoRoot, addedMap, criticalEntries, configuredRunner }) {
  const targets = [];
  for (const [relFile, addedLines] of addedMap.entries()) {
    if (addedLines.size === 0) continue;
    const targetClass = classifyMutationTarget(relFile, criticalEntries);
    if (!targetClass.eligible || !fs.existsSync(path.join(repoRoot, relFile))) continue;
    const chosenTest = findMatchingTestRelPath(repoRoot, relFile);
    if (!chosenTest) continue;
    const baseRunner = configuredRunner
      ? buildConfiguredRunnerSpec(repoRoot, chosenTest, configuredRunner)
      : resolveAutoMutationRunner(repoRoot, chosenTest);
    targets.push({ relFile, addedLines, isSecurityCritical: targetClass.isSecurityCritical, runner: { ...baseRunner, repoRoot } });
  }
  return targets;
}

function computeMutationCacheKey({ repoRoot, headSha, targets, maxMutants }) {
  const hasher = crypto.createHash('sha256').update(`${headSha}\0${maxMutants}\0`, 'utf8');
  const sortedTargets = [...targets].sort((a, b) => a.relFile.localeCompare(b.relFile));
  for (const target of sortedTargets) {
    const linesKey = Array.from(target.addedLines).sort((a, b) => a - b).join(',');
    hasher.update(`${target.relFile}\0${linesKey}\0${target.runner.runnerId}\0${target.runner.args.join(' ')}\0`, 'utf8');
    hasher.update(fs.readFileSync(path.join(repoRoot, target.relFile)));
    const absTest = path.join(repoRoot, target.runner.testFile);
    if (fs.existsSync(absTest)) hasher.update(fs.readFileSync(absTest));
  }
  return hasher.digest('hex');
}

function readMutationCache(gitDir, cacheKey) {
  if (!gitDir) return null;
  const cachePath = path.join(gitDir, 'aegis-mutation-cache.json');
  if (!fs.existsSync(cachePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8').replace(/^\uFEFF/, ''));
    if (parsed?.key === cacheKey && parsed?.result) return parsed.result;
  } catch {
    return null;
  }
  return null;
}

function writeMutationCache(gitDir, cacheKey, result) {
  if (!gitDir) return;
  const cachePath = path.join(gitDir, 'aegis-mutation-cache.json');
  try {
    fs.writeFileSync(cachePath, `${JSON.stringify({ key: cacheKey, result }, null, 2)}\n`, 'utf8');
  } catch {
    return;
  }
}

function selectBlockingSurvivors(allSurvivors, totalTested, scorePct) {
  const securitySurvivors = allSurvivors.filter((s) => s.isSecurityCritical);
  if (securitySurvivors.length > 0) return securitySurvivors;
  if (totalTested >= MIN_MUTANTS_FOR_SCORE_GATE && scorePct < MIN_PASSING_SCORE_PCT) return allSurvivors;
  return [];
}

function buildSkippedSummary() {
  return { ok: true, skipped: true, cached: false, violations: [], warnings: [], killed: 0, total: 0, scorePct: PERCENT_SCALE, survivors: [] };
}

function buildUnsafeRunnerSummary(reason) {
  return {
    ok: false,
    skipped: false,
    cached: false,
    violations: [{
      file: 'harness.config.json',
      line: 1,
      message: `Configuração insegura em mutationRunner: ${reason}`,
      remediation: 'Use apenas binários permitidos das 10 stacks sem metacaracteres de shell ou flags -e/--eval/-c/-r.',
    }],
    warnings: [],
    killed: 0,
    total: 0,
    scorePct: 0,
    survivors: [],
  };
}

function finalizeMutationSummary({ repoRoot, gitDir, totalKilled, totalTested, allSurvivors }) {
  const scorePct = totalTested > 0 ? Math.round((totalKilled / totalTested) * PERCENT_SCALE) : PERCENT_SCALE;
  if (gitDir) {
    const payload = { headSha: readHeadShaSafe(repoRoot), killed: totalKilled, total: totalTested, scorePct, survivors: allSurvivors };
    fs.writeFileSync(path.join(gitDir, 'aegis-mutation-report.json'), `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  }
  if (totalTested === 0) return buildSkippedSummary();
  const blocking = selectBlockingSurvivors(allSurvivors, totalTested, scorePct);
  const violations = blocking.map((s) => ({
    file: s.file,
    line: s.line,
    message: `Mutante diferencial sobreviveu (score ${scorePct}%): troca "${s.original}" -> "${s.mutated}" não quebrou ${s.testFile}.`,
    remediation: `Adicione uma asserção de borda em ${s.testFile} exercitando a condição exata de ${s.file}:${s.line}.`,
  }));
  const warnings = violations.length === 0 && allSurvivors.length > 0
    ? [`Mutação diferencial ${scorePct}% (${totalKilled}/${totalTested} mortos): ${allSurvivors.length} sobrevivente(s) encaminhado(s) ao dossiê do 2º Goldfish.`]
    : [];
  return { ok: violations.length === 0, skipped: false, cached: false, violations, warnings, killed: totalKilled, total: totalTested, scorePct, survivors: allSurvivors };
}

function executeTargetsInIsolatedWorktree({ repoRoot, headSha, targets, maxMutants, deadlineMs }) {
  const wtDir = resolveMutatorWorktreeDir(repoRoot);
  let totalKilled = 0;
  let totalTested = 0;
  const allSurvivors = [];
  prepareIsolatedWorktree(repoRoot, wtDir, headSha);
  try {
    for (const target of targets) {
      if (totalTested >= maxMutants || Date.now() >= deadlineMs) break;
      const res = mutateSingleTargetInWorktree({ wtDir, target, remainingSlots: maxMutants - totalTested, deadlineMs });
      if (!res) continue;
      totalKilled += res.killed;
      totalTested += res.tested;
      allSurvivors.push(...res.survivors);
    }
  } finally {
    unlinkNodeModulesLinks(wtDir);
  }
  return { totalKilled, totalTested, allSurvivors };
}

/**
 * Executa mutação diferencial transparente em Git worktree isolado apenas para alvos críticos/domínio do diff.
 * Exemplo: const report = runDifferentialMutationCheck({ repoRoot: process.cwd() });
 *
 * @param {{ repoRoot: string; diffText?: string; maxMutants?: number; maxBudgetMs?: number; mutationRunner?: string | { command: string } }} options
 */
export function runDifferentialMutationCheck(options) {
  if (process.env.AEGIS_MUTATION_RUN === '1') return buildSkippedSummary();
  const repoRoot = path.resolve(options.repoRoot);
  const rawRunner = extractRawMutationRunner(repoRoot, options.mutationRunner);
  const configuredRunner = rawRunner ? validateMutationRunnerCommand(rawRunner) : null;
  if (configuredRunner && !configuredRunner.ok) return buildUnsafeRunnerSummary(configuredRunner.reason);

  const headSha = readHeadShaSafe(repoRoot);
  const gitDir = resolveGitDirOrNull(repoRoot);
  const addedMap = collectAddedLineNumbersByFile(repoRoot, options.diffText);
  const criticalEntries = loadCriticalThreatPaths(repoRoot);
  const targets = collectEligibleTargets({ repoRoot, addedMap, criticalEntries, configuredRunner });
  if (targets.length === 0 || headSha === 'UNBORN') return buildSkippedSummary();

  const maxMutants = options.maxMutants ?? MAX_MUTANTS_TOTAL;
  const cacheKey = computeMutationCacheKey({ repoRoot, headSha, targets, maxMutants });
  const cachedResult = readMutationCache(gitDir, cacheKey);
  if (cachedResult) return { ...cachedResult, cached: true };

  const deadlineMs = Date.now() + (options.maxBudgetMs ?? MAX_TOTAL_BUDGET_MS);
  const totals = executeTargetsInIsolatedWorktree({ repoRoot, headSha, targets, maxMutants, deadlineMs });
  const summary = finalizeMutationSummary({ repoRoot, gitDir, ...totals });
  writeMutationCache(gitDir, cacheKey, summary);
  return summary;
}
