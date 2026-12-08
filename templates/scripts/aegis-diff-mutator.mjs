#!/usr/bin/env node
// @ts-check
/**
 * scripts/aegis-diff-mutator.mjs — Micro-Mutador Diferencial Transparente Orientado a Risco (GF-02/GF-06)
 *
 * Ativa automaticamente (zero flag manual) apenas nas linhas adicionadas (`+`) do `git diff` que toquem:
 * - Arquivos listados como `CRITICAL` em `workspace/kb/THREAT_MODEL.md`;
 * - Superfícies sensíveis de segurança (`auth`, `guard`, `rbac`, `token`, `webhook`, `crypto`, `session`, `verifier`);
 * - Camadas centrais de regra/cálculo (`domain/`, `core/`, `engine/`, `calculation/`, `pricing/`, `billing/`, `validators/`).
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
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
const SIGINT_EXIT_CODE = 130;

const MUTABLE_SOURCE_RE = /\.(?:[cm]?[jt]s|py)$/i;
const TEST_PATH_RE = /(?:^|\/)(?:tests?\/|__tests__\/|.*\.(?:test|spec)\.[cm]?[jt]sx?$|test_[^/]+\.py$|[^/]+_test\.py$)/i;
const SECURITY_FILE_RE = /(?:^|\/|[._-])(?:auth|guard|rbac|token|webhook|crypto|permission|session|verifier)(?:[._-]|\/|\.)/i;
const CORE_DOMAIN_RE = /(?:^|\/)(?:domain|core|engine|calculation|pricing|billing|validators)(?:\/|[._-])|(?:pricing-engine|watermark|hook-guard)\./i;
const LOOP_HEADER_RE = /\b(?:for|while)\s*\(/;
const LOG_OR_COMMENT_RE = /^\s*(?:\/\/|#|\/\*|\*)|console\.|logger\.|process\.std(?:out|err)\.write/;

const OPERATOR_MUTATIONS = [
  ['>=', '>'],
  ['<=', '<'],
  ['===', '!=='],
  ['!==', '==='],
  ['&&', '||'],
  ['||', '&&'],
];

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
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], shell: false }).trim();
  } catch {
    return 'UNBORN';
  }
}

function loadCriticalThreatPaths(repoRoot) {
  const tmPath = path.join(repoRoot, 'workspace', 'kb', 'THREAT_MODEL.md');
  if (!fs.existsSync(tmPath)) return [];
  const content = fs.readFileSync(tmPath, 'utf8');
  const critLine = content.split(/\r?\n/).find((l) => /\*\*`?CRITICAL`?\*\*/i.test(l)) ?? '';
  return Array.from(critLine.matchAll(/`([^`]+)`/g)).map((m) => m[1].trim()).filter((t) => t !== 'CRITICAL');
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

function collectAddedLineNumbersByFile(repoRoot, explicitDiff) {
  let diffText = explicitDiff;
  if (diffText === undefined) {
    try {
      diffText = execFileSync('git', ['diff', 'HEAD', '--unified=0', '--no-color'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], shell: false });
    } catch {
      diffText = '';
    }
  }
  /** @type {Map<string, Set<number>>} */
  const map = new Map();
  let curFile = '';
  let curLine = 0;
  for (const line of String(diffText ?? '').split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      curFile = line.slice('+++ b/'.length).trim();
      if (!map.has(curFile)) map.set(curFile, new Set());
      continue;
    }
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) { curLine = Number.parseInt(hunk[1], 10); continue; }
    if (!curFile || line.startsWith('--- ')) continue;
    if (line.startsWith('+')) {
      map.get(curFile)?.add(curLine);
      curLine += 1;
    }
  }
  return map;
}

function walkTestCandidates(dirPath, rootDir, acc) {
  if (!fs.existsSync(dirPath)) return;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) walkTestCandidates(full, rootDir, acc);
    else if (TEST_PATH_RE.test(path.relative(rootDir, full).replace(/\\/g, '/'))) acc.push(full);
  }
}

function isMatchingUnitTestFile(absTest, baseStem, sourceBaseName) {
  const testName = path.basename(absTest);
  if (testName.startsWith(`${baseStem}.test.`) || testName.startsWith(`${baseStem}.spec.`)) return true;
  if (testName === `test_${baseStem}.py`) return true;
  try {
    return fs.readFileSync(absTest, 'utf8').includes(sourceBaseName);
  } catch {
    return false;
  }
}

function discoverDirectUnitTest(repoRoot, relSourceFile) {
  const baseStem = path.basename(relSourceFile).replace(/\.[cm]?[jt]sx?$|\.py$/i, '');
  const sourceBaseName = path.basename(relSourceFile);
  /** @type {string[]} */
  const allTests = [];
  walkTestCandidates(repoRoot, repoRoot, allTests);
  const matching = allTests.filter((absTest) => isMatchingUnitTestFile(absTest, baseStem, sourceBaseName));
  if (matching.length === 0) return null;
  matching.sort((a, b) => a.length - b.length);
  const chosenRel = path.relative(repoRoot, matching[0]).replace(/\\/g, '/');
  if (chosenRel.endsWith('.py')) return { testFile: chosenRel, bin: 'pytest', args: [chosenRel, '-q'] };
  return { testFile: chosenRel, bin: process.execPath, args: ['--test', chosenRel] };
}

function extractLineMutants(relFile, rawContent, addedLineSet) {
  const eol = rawContent.includes('\r\n') ? '\r\n' : '\n';
  const lines = rawContent.split(eol);
  const mutants = [];
  for (const lineNo of Array.from(addedLineSet).sort((a, b) => a - b)) {
    const lineText = lines[lineNo - 1];
    if (!lineText || LOG_OR_COMMENT_RE.test(lineText) || LOOP_HEADER_RE.test(lineText)) continue;
    const maskedCommentsAndStrings = lineText
      .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, (m) => ' '.repeat(m.length))
      .replace(/\/\/.*$/, (m) => ' '.repeat(m.length))
      .replace(/(?<=^|\s)#.*$/, (m) => ' '.repeat(m.length));
    for (const [origOp, mutOp] of OPERATOR_MUTATIONS) {
      const idx = maskedCommentsAndStrings.indexOf(origOp);
      if (idx < 0 || (origOp === '>' && maskedCommentsAndStrings[idx - 1] === '=')) continue;
      const mutatedLine = `${lineText.slice(0, idx)}${mutOp}${lineText.slice(idx + origOp.length)}`;
      const nextLines = [...lines];
      nextLines[lineNo - 1] = mutatedLine;
      mutants.push({ file: relFile, line: lineNo, original: origOp, mutated: mutOp, mutatedBuffer: Buffer.from(nextLines.join(eol), 'utf8') });
      break;
    }
  }
  return mutants;
}

function isSubprocessTimeout(err) {
  if (!err || typeof err !== 'object') return false;
  const killedFlag = 'killed' in err && Boolean(err.killed);
  const etimedout = 'code' in err && err.code === 'ETIMEDOUT';
  return killedFlag || etimedout;
}

function runTestRunnerOnce(repoRoot, runner, timeoutMs) {
  const started = Date.now();
  const childEnv = { ...process.env, AEGIS_MUTATION_RUN: '1', AEGIS_FINOPS_OFFLINE: '1' };
  delete childEnv.NODE_TEST_CONTEXT;
  try {
    execFileSync(runner.bin, runner.args, {
      cwd: repoRoot,
      stdio: 'ignore',
      timeout: timeoutMs,
      shell: false,
      env: childEnv,
    });
    return { passed: true, timedOut: false, durationMs: Date.now() - started };
  } catch (err) {
    return { passed: false, timedOut: isSubprocessTimeout(err), durationMs: Date.now() - started };
  }
}

function attachScopedRestoreGuards(absSource, origBuf, origStat) {
  const restoreNow = () => {
    try {
      fs.writeFileSync(absSource, origBuf);
      fs.utimesSync(absSource, origStat.atime, origStat.mtime);
    } catch { /* best-effort on signal */ }
  };
  const onSignal = () => { restoreNow(); process.exit(SIGINT_EXIT_CODE); };
  process.once('exit', restoreNow);
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  return () => {
    restoreNow();
    process.removeListener('exit', restoreNow);
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
  };
}

function evaluateMutantsForFile({ repoRoot, absSource, runner, mutants, mutantTimeoutMs, deadlineMs, isSecurityCritical }) {
  const origStat = fs.statSync(absSource);
  const origBuf = fs.readFileSync(absSource);
  const origSha = crypto.createHash('sha256').update(origBuf).digest('hex');
  const detachAndRestore = attachScopedRestoreGuards(absSource, origBuf, origStat);
  let killed = 0;
  let tested = 0;
  const survivors = [];
  try {
    for (const mutant of mutants) {
      if (Date.now() >= deadlineMs) break;
      fs.writeFileSync(absSource, mutant.mutatedBuffer);
      const outcome = runTestRunnerOnce(repoRoot, runner, mutantTimeoutMs);
      tested += 1;
      if (!outcome.passed || outcome.timedOut) killed += 1;
      else survivors.push({ file: mutant.file, line: mutant.line, original: mutant.original, mutated: mutant.mutated, testFile: runner.testFile, isSecurityCritical });
    }
  } finally {
    detachAndRestore();
    const restoredSha = crypto.createHash('sha256').update(fs.readFileSync(absSource)).digest('hex');
    if (restoredSha !== origSha) throw new Error(`Falha crítica de integridade ao restaurar ${absSource} após mutação.`);
  }
  return { killed, tested, survivors };
}

function mutateSingleEligibleFile({ repoRoot, relFile, addedLines, criticalEntries, remainingSlots, deadlineMs }) {
  const targetClass = classifyMutationTarget(relFile, criticalEntries);
  const absSource = path.join(repoRoot, relFile);
  if (!targetClass.eligible || !fs.existsSync(absSource)) return null;
  const runner = discoverDirectUnitTest(repoRoot, relFile);
  if (!runner) return null;
  const baseline = runTestRunnerOnce(repoRoot, runner, MAX_BASELINE_TEST_MS);
  if (!baseline.passed || baseline.durationMs > MAX_BASELINE_TEST_MS) return null;
  const mutants = extractLineMutants(relFile, fs.readFileSync(absSource, 'utf8'), addedLines).slice(0, remainingSlots);
  if (mutants.length === 0) return null;
  const mutantTimeoutMs = Math.min(MAX_MUTANT_TIMEOUT_MS, Math.max(MIN_MUTANT_TIMEOUT_MS, baseline.durationMs * MUTANT_TIMEOUT_MULTIPLIER));
  return evaluateMutantsForFile({ repoRoot, absSource, runner, mutants, mutantTimeoutMs, deadlineMs, isSecurityCritical: targetClass.isSecurityCritical });
}

function selectBlockingSurvivors(allSurvivors, totalTested, scorePct) {
  const securitySurvivors = allSurvivors.filter((s) => s.isSecurityCritical);
  if (securitySurvivors.length > 0) return securitySurvivors;
  if (totalTested >= MIN_MUTANTS_FOR_SCORE_GATE && scorePct < MIN_PASSING_SCORE_PCT) return allSurvivors;
  return [];
}

function finalizeMutationSummary({ repoRoot, totalKilled, totalTested, allSurvivors }) {
  const scorePct = totalTested > 0 ? Math.round((totalKilled / totalTested) * PERCENT_SCALE) : PERCENT_SCALE;
  const gitDir = resolveGitDir(repoRoot);
  if (gitDir) {
    const payload = { headSha: readHeadShaSafe(repoRoot), killed: totalKilled, total: totalTested, scorePct, survivors: allSurvivors };
    fs.writeFileSync(path.join(gitDir, 'aegis-mutation-report.json'), `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  }
  if (totalTested === 0) {
    return { ok: true, skipped: true, violations: [], warnings: [], killed: 0, total: 0, scorePct: PERCENT_SCALE, survivors: [] };
  }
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
  return { ok: violations.length === 0, skipped: false, violations, warnings, killed: totalKilled, total: totalTested, scorePct, survivors: allSurvivors };
}

/**
 * Executa mutação diferencial transparente apenas em arquivos críticos/domínio/segurança tocados no diff.
 * @param {{ repoRoot: string; diffText?: string; maxMutants?: number; maxBudgetMs?: number }} options
 */
export function runDifferentialMutationCheck(options) {
  if (process.env.AEGIS_MUTATION_RUN === '1') {
    return { ok: true, skipped: true, violations: [], warnings: [], killed: 0, total: 0, scorePct: PERCENT_SCALE, survivors: [] };
  }
  const repoRoot = path.resolve(options.repoRoot);
  const addedMap = collectAddedLineNumbersByFile(repoRoot, options.diffText);
  const criticalEntries = loadCriticalThreatPaths(repoRoot);
  const deadlineMs = Date.now() + (options.maxBudgetMs ?? MAX_TOTAL_BUDGET_MS);
  const maxMutants = options.maxMutants ?? MAX_MUTANTS_TOTAL;
  let totalKilled = 0;
  let totalTested = 0;
  const allSurvivors = [];

  for (const [relFile, addedLines] of addedMap.entries()) {
    if (totalTested >= maxMutants || Date.now() >= deadlineMs) break;
    if (addedLines.size === 0) continue;
    const res = mutateSingleEligibleFile({ repoRoot, relFile, addedLines, criticalEntries, remainingSlots: maxMutants - totalTested, deadlineMs });
    if (!res) continue;
    totalKilled += res.killed;
    totalTested += res.tested;
    allSurvivors.push(...res.survivors);
  }
  return finalizeMutationSummary({ repoRoot, totalKilled, totalTested, allSurvivors });
}
