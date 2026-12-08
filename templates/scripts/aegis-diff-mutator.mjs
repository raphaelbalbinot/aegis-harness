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

const MAX_MUTANTS_TOTAL = 12;
const MAX_TOTAL_BUDGET_MS = 20000;
const MAX_BASELINE_TEST_MS = 3000;
const MIN_MUTANT_TIMEOUT_MS = 1500;
const MAX_MUTANT_TIMEOUT_MS = 4000;
const MUTANT_TIMEOUT_MULTIPLIER = 3;
const MIN_MUTANTS_FOR_SCORE_GATE = 3;
const MIN_PASSING_SCORE_PCT = 80;
const PERCENT_SCALE = 100;
const WORKTREE_HASH_LEN = 12;
const PORCELAIN_MIN_LEN = 4;
const PORCELAIN_STATUS_LEN = 2;
const PORCELAIN_PATH_OFFSET = 3;

const MUTABLE_SOURCE_RE = /\.(?:[cm]?[jt]s|py|go)$/i;
const TEST_PATH_RE = /(?:^|\/)(?:tests?\/|__tests__\/|.*\.(?:test|spec)\.[cm]?[jt]sx?$|test_[^/]+\.py$|[^/]+_test\.(?:py|go)$)/i;
const SECURITY_FILE_RE = /(?:^|\/|[._-])(?:auth|guard|rbac|token|webhook|crypto|permission|session|verifier)(?:[._-]|\/|\.)/i;
const CORE_DOMAIN_RE = /(?:^|\/)(?:domain|core|engine|calculation|pricing|billing|validators)(?:\/|[._-])/i;
const LOOP_HEADER_RE = /\b(?:for|while)\s*\(/;
const LOG_OR_COMMENT_RE = /^\s*(?:\/\/|#|\/\*|\*)|console\.|logger\.|process\.std(?:out|err)\.write/;
const IGNORED_SYNC_PREFIX_RE = /^(?:node_modules|\.venv|\.git)(?:\/|$)/;
const SAFE_TOKEN_RE = /^[a-zA-Z0-9_./\\@:=+-]+$/;

const ALLOWED_BINS = new Set([
  'node',
  'npm',
  'npx',
  'pnpm',
  'yarn',
  'vitest',
  'jest',
  'python',
  'python3',
  'pytest',
  '.venv/Scripts/python.exe',
  '.venv/bin/python',
  '.venv/Scripts/pytest.exe',
  '.venv/bin/pytest',
  'go',
]);
const METACHARS = /([;|&><$`'"\r\n])/;
const EVAL_FLAGS = new Set(['-e', '--eval', '-p', '--print', '-c', '-r', '--require', '--import']);
const EVAL_CAPABLE_BINS = new Set(['node', 'python', 'python3']);

const OPERATOR_MUTATIONS = [
  ['>=', '>'],
  ['<=', '<'],
  ['===', '!=='],
  ['!==', '==='],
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

function resolveGitDir(repoRoot) {
  const dotGit = path.join(repoRoot, '.git');
  if (!fs.existsSync(dotGit)) return null;
  try {
    if (fs.statSync(dotGit).isDirectory()) return dotGit;
    const match = fs.readFileSync(dotGit, 'utf8').match(/^gitdir:\s*(.+)$/im);
    return match ? path.resolve(repoRoot, match[1].trim()) : null;
  } catch {
    return null;
  }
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

function classifyMutationTarget(relPath, criticalEntries = []) {
  const norm = relPath.replace(/\\/g, '/');
  if (!MUTABLE_SOURCE_RE.test(norm) || TEST_PATH_RE.test(norm)) {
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
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      collected.push(...walkTestCandidates(full, rootDir));
    } else if (TEST_PATH_RE.test(path.relative(rootDir, full).replace(/\\/g, '/'))) {
      collected.push(full);
    }
  }
  return collected;
}

function isMatchingUnitTestFile(absTest, baseStem, sourceBaseName) {
  const testName = path.basename(absTest);
  if (testName.startsWith(`${baseStem}.test.`) || testName.startsWith(`${baseStem}.spec.`)) return true;
  if (testName === `test_${baseStem}.py` || testName === `${baseStem}_test.go`) return true;
  try {
    return fs.readFileSync(absTest, 'utf8').includes(sourceBaseName);
  } catch {
    return false;
  }
}

function findMatchingTestRelPath(repoRoot, relSourceFile) {
  const baseStem = path.basename(relSourceFile).replace(/\.[cm]?[jt]sx?$|\.(?:py|go)$/i, '');
  const sourceBaseName = path.basename(relSourceFile);
  const allTests = walkTestCandidates(repoRoot, repoRoot);
  const matching = allTests.filter((absTest) => isMatchingUnitTestFile(absTest, baseStem, sourceBaseName));
  if (matching.length === 0) return null;
  matching.sort((a, b) => a.length - b.length);
  return path.relative(repoRoot, matching[0]).replace(/\\/g, '/');
}

function extractRawMutationRunner(repoRoot, overrideRunner) {
  let raw = overrideRunner;
  if (raw === undefined) {
    const configPath = path.join(repoRoot, 'harness.config.json');
    if (!fs.existsSync(configPath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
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
  if (METACHARS.test(rawCommand)) {
    return { ok: false, reason: `Metacaractere proibido (CWE-78) detectado em "${rawCommand}".` };
  }
  const tokens = rawCommand.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { ok: false, reason: 'Comando mutationRunner vazio.' };
  const normBin = tokens[0].replace(/\\/g, '/');
  if (!ALLOWED_BINS.has(normBin)) {
    return { ok: false, reason: `Binário "${normBin}" fora da whitelist ALLOWED_BINS.` };
  }
  const baseBin = path.posix.basename(normBin).replace(/\.exe$/i, '');
  const hasEvalFlag = EVAL_CAPABLE_BINS.has(baseBin) && tokens.slice(1).some((tok) => EVAL_FLAGS.has(tok.split('=')[0]));
  if (hasEvalFlag) {
    return { ok: false, reason: `Flag de avaliação inline (-e/--eval/-c/-r) proibida para "${normBin}".` };
  }
  return { ok: true, bin: normBin, baseArgs: tokens.slice(1), rawCommand };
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

function detectJsRunnerKind(repoRoot) {
  const pkgPath = path.join(repoRoot, 'package.json');
  if (!fs.existsSync(pkgPath)) return 'node';
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const allDeps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
    const testScript = String(pkg.scripts?.test ?? '');
    if (allDeps.vitest || /\bvitest\b/i.test(testScript)) return 'vitest';
    if (allDeps.jest || /\bjest\b/i.test(testScript)) return 'jest';
  } catch {
    return 'node';
  }
  return 'node';
}

function resolveConfiguredBin(repoRoot, rawBin, isVenv) {
  if (rawBin === 'node') return process.execPath;
  if (isVenv) return path.join(repoRoot, rawBin);
  return rawBin;
}

function buildConfiguredRunnerSpec(repoRoot, chosenRel, configuredRunner) {
  const isVenv = configuredRunner.bin.startsWith('.venv/');
  const resolvedBin = resolveConfiguredBin(repoRoot, configuredRunner.bin, isVenv);
  const targetArg = configuredRunner.bin === 'go' && chosenRel.endsWith('_test.go')
    ? `./${path.posix.dirname(chosenRel)}`
    : chosenRel;
  const hasPlaceholder = configuredRunner.baseArgs.includes('{testFile}');
  const args = hasPlaceholder
    ? configuredRunner.baseArgs.map((arg) => {
      if (arg === '{testFile}') return targetArg;
      return arg;
    })
    : [...configuredRunner.baseArgs, targetArg];
  return { testFile: chosenRel, bin: resolvedBin, args, isPythonVenv: isVenv, runnerId: configuredRunner.rawCommand };
}

function buildAutoRunnerSpec(repoRoot, chosenRel) {
  if (chosenRel.endsWith('.py')) return resolveVenvPythonRunner(repoRoot, chosenRel);
  if (chosenRel.endsWith('_test.go')) {
    return { testFile: chosenRel, bin: 'go', args: ['test', `./${path.posix.dirname(chosenRel)}`], isPythonVenv: false, runnerId: 'go test' };
  }
  const jsKind = detectJsRunnerKind(repoRoot);
  if (jsKind === 'vitest') {
    return { testFile: chosenRel, bin: 'npx', args: ['vitest', 'run', chosenRel], isPythonVenv: false, runnerId: 'npx vitest run' };
  }
  if (jsKind === 'jest') {
    return { testFile: chosenRel, bin: 'npx', args: ['jest', '--runInBand', chosenRel], isPythonVenv: false, runnerId: 'npx jest' };
  }
  return { testFile: chosenRel, bin: process.execPath, args: ['--test', chosenRel], isPythonVenv: false, runnerId: 'node --test' };
}

function resolveWinExecSpec(bin, args) {
  if (bin === 'npm' || bin === 'npx') {
    const cliPath = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', `${bin}-cli.js`);
    return { bin: process.execPath, finalArgs: [cliPath, ...args] };
  }
  if (path.isAbsolute(bin) || bin.endsWith('.exe')) return { bin, finalArgs: args };
  try {
    const whereOut = execFileSync('where.exe', [bin], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], shell: false });
    const resolvedPath = (whereOut.split(/\r?\n/)[0] ?? '').trim();
    if (resolvedPath.endsWith('.cmd') || resolvedPath.endsWith('.bat')) {
      const unsafeArg = args.find((tok) => !SAFE_TOKEN_RE.test(tok));
      if (unsafeArg) throw new Error(`Argumento inseguro para wrapper .cmd: recebido ${JSON.stringify(unsafeArg)}, esperado token seguro.`);
      return { bin: process.env.ComSpec ?? 'cmd.exe', finalArgs: ['/d', '/s', '/c', resolvedPath, ...args] };
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Argumento inseguro')) throw err;
  }
  return { bin, finalArgs: args };
}

function maskStringsAndComments(lineText) {
  return lineText
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, (m) => ' '.repeat(m.length))
    .replace(/\/\/.*$/, (m) => ' '.repeat(m.length))
    .replace(/(?<=^|\s)#.*$/, (m) => ' '.repeat(m.length));
}

function findFirstLineMutation(lineText) {
  const masked = maskStringsAndComments(lineText);
  for (const [origOp, mutOp] of OPERATOR_MUTATIONS) {
    const idx = masked.indexOf(origOp);
    if (idx < 0 || (origOp === '>' && masked[idx - 1] === '=')) continue;
    return { origOp, mutOp, mutatedLine: `${lineText.slice(0, idx)}${mutOp}${lineText.slice(idx + origOp.length)}` };
  }
  return null;
}

function extractLineMutants(relFile, rawContent, addedLineSet) {
  const eol = rawContent.includes('\r\n') ? '\r\n' : '\n';
  const lines = rawContent.split(eol);
  const mutants = [];
  for (const lineNo of Array.from(addedLineSet).sort((a, b) => a - b)) {
    const lineText = lines[lineNo - 1];
    if (!lineText || LOG_OR_COMMENT_RE.test(lineText) || LOOP_HEADER_RE.test(lineText)) continue;
    const hit = findFirstLineMutation(lineText);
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
  const execSpec = process.platform === 'win32'
    ? resolveWinExecSpec(runner.bin, runner.args)
    : { bin: runner.bin, finalArgs: runner.args };
  try {
    execFileSync(execSpec.bin, execSpec.finalArgs, { cwd: wtDir, stdio: 'ignore', timeout: timeoutMs, shell: false, env: childEnv });
    return { passed: true, timedOut: false, durationMs: Date.now() - started };
  } catch (err) {
    return { passed: false, timedOut: isSubprocessTimeout(err), durationMs: Date.now() - started };
  }
}

function unlinkNodeModulesLink(wtDir) {
  const wtNodeModules = path.join(wtDir, 'node_modules');
  try {
    const linkStat = fs.lstatSync(wtNodeModules);
    if (linkStat.isSymbolicLink()) fs.unlinkSync(wtNodeModules);
  } catch {
    return;
  }
}

function linkNodeModulesIntoWorktree(repoRoot, wtDir) {
  const repoNodeModules = path.join(repoRoot, 'node_modules');
  const wtNodeModules = path.join(wtDir, 'node_modules');
  if (!fs.existsSync(repoNodeModules) || fs.existsSync(wtNodeModules)) return;
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(repoNodeModules, wtNodeModules, linkType);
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
  unlinkNodeModulesLink(wtDir);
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

function collectDirtyStatusEntries(repoRoot) {
  try {
    const out = execFileSync('git', ['status', '--porcelain', '-z', '-uall'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
    });
    const parts = out.split('\0');
    const entries = [];
    for (let idx = 0; idx < parts.length; idx += 1) {
      const token = parts[idx];
      if (!token || token.length < PORCELAIN_MIN_LEN) continue;
      const status = token.slice(0, PORCELAIN_STATUS_LEN);
      const relPath = token.slice(PORCELAIN_PATH_OFFSET).replace(/\\/g, '/');
      const hasOldPath = status[0] === 'R' || status[0] === 'C';
      const oldPath = hasOldPath ? (parts[idx + 1] ?? '').replace(/\\/g, '/') : '';
      if (hasOldPath) idx += 1;
      entries.push({ status, relPath, oldPath });
    }
    return entries;
  } catch {
    return [];
  }
}

function syncDirtyEntryToWorktree(repoRoot, wtDir, entry) {
  if (entry.oldPath) fs.rmSync(path.join(wtDir, entry.oldPath), { force: true });
  if (IGNORED_SYNC_PREFIX_RE.test(entry.relPath)) return;
  const srcAbs = path.join(repoRoot, entry.relPath);
  const dstAbs = path.join(wtDir, entry.relPath);
  const isDeleted = entry.status[0] === 'D' || entry.status[1] === 'D' || !fs.existsSync(srcAbs);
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
  for (const entry of collectDirtyStatusEntries(repoRoot)) {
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
    const runner = configuredRunner
      ? buildConfiguredRunnerSpec(repoRoot, chosenTest, configuredRunner)
      : buildAutoRunnerSpec(repoRoot, chosenTest);
    targets.push({ relFile, addedLines, isSecurityCritical: targetClass.isSecurityCritical, runner });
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
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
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
      remediation: 'Use apenas binários permitidos (node, npm, npx, vitest, jest, pytest, go) sem metacaracteres de shell ou flags -e/--eval/-c/-r.',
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
    unlinkNodeModulesLink(wtDir);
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
  const gitDir = resolveGitDir(repoRoot);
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
