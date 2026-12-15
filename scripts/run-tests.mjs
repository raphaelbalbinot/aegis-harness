#!/usr/bin/env node
// @ts-check
/**
 * scripts/run-tests.mjs — Executor Adaptativo de Testes de Governança Multi-OS
 *
 * Calibra concorrência no Windows (`3–4` workers), integra cache granular determinístico
 * (`--affected` local / `--full` forçado em `CI=true`), saída enxuta `--compact-fail`
 * e telemetria de Top 3 suítes mais lentas preservando 100% de cobertura.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readJsonSafe } from '../templates/scripts/aegis-runtime-core.mjs';
import { planAffectedTestSuites, recordPassedSuites } from '../templates/scripts/aegis-test-cache.mjs';

const WIN_HIGH_CPU_THRESHOLD = 8;
const WIN_HIGH_CONCURRENCY = 4;
const WIN_DEFAULT_CONCURRENCY = 3;
const POSIX_MAX_CONCURRENCY = 8;
const MIN_CONCURRENCY = 1;
const MAX_OVERRIDE_CONCURRENCY = 16;
const LOW_CPU_THRESHOLD = 2;
const MS_PER_SECOND = 1000;
const DEFAULT_COMPACT_MAX_LINES = 15;
const DEFAULT_TOP_SLOWEST_COUNT = 3;
const RUNNER_OWN_FLAGS = new Set(['--full', '--affected', '--compact-fail']);
const TAP_NOISE_LINE_RE = /^(?:TAP version \d+|1\.\.\d+|ok \d+\s+-|#\s*(?:Subtest:|tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)|---|\.\.\.|duration_ms:|type:|failureType:)/i;

/**
 * Calcula concorrência adaptativa de workers para `node --test`.
 * @param {{ platform?: string; cpuCount?: number; envOverride?: string }} [options]
 * @returns {number}
 */
export function computeAdaptiveTestConcurrency({
  platform = process.platform,
  cpuCount = os.cpus().length,
  envOverride = process.env.AEGIS_TEST_CONCURRENCY ?? '',
} = {}) {
  const parsedOverride = Number.parseInt(String(envOverride ?? '').trim(), 10);
  if (Number.isFinite(parsedOverride) && parsedOverride >= MIN_CONCURRENCY) {
    return Math.min(MAX_OVERRIDE_CONCURRENCY, parsedOverride);
  }
  const safeCpus = Number.isFinite(cpuCount) && cpuCount >= MIN_CONCURRENCY ? Math.floor(cpuCount) : MIN_CONCURRENCY;
  if (safeCpus <= LOW_CPU_THRESHOLD) return safeCpus;
  if (platform === 'win32') {
    return safeCpus >= WIN_HIGH_CPU_THRESHOLD ? WIN_HIGH_CONCURRENCY : WIN_DEFAULT_CONCURRENCY;
  }
  return Math.min(POSIX_MAX_CONCURRENCY, Math.max(LOW_CPU_THRESHOLD, safeCpus - 1));
}

/**
 * Separa flags próprias do runner (`--full`, `--affected`, `--compact-fail`) dos argumentos do `node --test`.
 * @param {string[]} argv
 * @param {NodeJS.ProcessEnv} [env]
 */
export function parseRunTestsCliArgs(argv, env = process.env) {
  const hasFullFlag = argv.includes('--full');
  const compactFail = argv.includes('--compact-fail') || env.AEGIS_COMPACT_FAIL === '1';
  const nodeTestArgs = argv.filter((arg) => !RUNNER_OWN_FLAGS.has(arg));
  const explicitTargets = nodeTestArgs.filter((arg) => !arg.startsWith('-'));
  const forceFull = hasFullFlag || env.CI === 'true' || env.AEGIS_TEST_FULL === '1';
  const mode = forceFull ? 'full' : 'affected';
  return { mode, compactFail, nodeTestArgs, explicitTargets };
}

/**
 * Filtra stdout/stderr de uma suíte reprovada preservando `not ok` + até `maxLines` linhas úteis.
 * @param {string} stdout
 * @param {string} stderr
 * @param {number} [maxLines]
 * @returns {string}
 */
export function formatCompactFailure(stdout, stderr, maxLines = DEFAULT_COMPACT_MAX_LINES) {
  const rawLines = `${stdout ?? ''}\n${stderr ?? ''}`
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);
  const useful = rawLines.filter((line) => !TAP_NOISE_LINE_RE.test(line.trim()));
  const selected = (useful.length > 0 ? useful : rawLines).slice(0, Math.max(1, maxLines));
  return selected.join('\n');
}

/**
 * Formata o Top N de suítes mais lentas da execução atual.
 * @param {Array<{ relFile: string; durationMs: number }>} results
 * @param {number} [topN]
 * @returns {string}
 */
export function formatTopSlowestSuites(results, topN = DEFAULT_TOP_SLOWEST_COUNT) {
  if (!Array.isArray(results) || results.length === 0) return '';
  const ranked = [...results]
    .sort((a, b) => b.durationMs - a.durationMs || a.relFile.localeCompare(b.relFile))
    .slice(0, Math.max(1, topN))
    .map((item) => `${item.relFile.replace(/\\/g, '/')} (${(item.durationMs / MS_PER_SECOND).toFixed(1)}s)`);
  return `[run-tests] Top ${Math.min(topN, ranked.length)} lentos: ${ranked.join(', ')}`;
}

function discoverGovernanceTestFiles(repoRoot) {
  const testDir = path.join(repoRoot, 'tests', 'governance');
  if (!fs.existsSync(testDir)) return [];
  return fs
    .readdirSync(testDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.test.mjs'))
    .map((entry) => ({
      rel: `tests/governance/${entry.name}`,
      size: fs.statSync(path.join(testDir, entry.name)).size,
    }))
    .sort((a, b) => b.size - a.size || a.rel.localeCompare(b.rel))
    .map((item) => item.rel);
}

function runSingleTestFile(repoRoot, relFile, extraArgs, { showProgress = true } = {}) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const hasReporter = extraArgs.some((arg) => arg.startsWith('--test-reporter'));
    const reporterArgs = hasReporter ? [] : ['--test-reporter=tap'];
    const child = spawn(process.execPath, ['--test', ...reporterArgs, relFile, ...extraArgs], {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => {
      stdout += chunk;
      if (showProgress && /\b(?:ok|not ok)\s+\d+\s+-/.test(chunk)) process.stdout.write('.');
    });
    child.stderr?.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => {
      resolve({ relFile, code: code ?? 1, durationMs: Date.now() - startedAt, stdout, stderr });
    });
  });
}

function emitSuiteOutcome(res, compactFail) {
  const sec = (res.durationMs / MS_PER_SECOND).toFixed(1);
  if (res.code === 0) {
    if (!compactFail) process.stdout.write(`\n[run-tests] ✔ ${res.relFile} (${sec}s)\n`);
    return;
  }
  if (compactFail) {
    const compactBody = formatCompactFailure(res.stdout, res.stderr);
    process.stderr.write(`[run-tests] ✖ ${res.relFile} (${sec}s)\n${compactBody}\n`);
    return;
  }
  process.stderr.write(`\n[run-tests] ✖ ${res.relFile} (${sec}s)\n${res.stdout}\n${res.stderr}\n`);
}

function emitFinalSummary({ totalCount, failedCount, cachedCount, totalSec, compactFail, results }) {
  const passedTotal = totalCount - failedCount;
  if (compactFail) {
    if (failedCount === 0) {
      process.stdout.write(`[run-tests] ✔ ${passedTotal}/${totalCount} passed (${totalSec}s | cached=${cachedCount})\n`);
    } else {
      process.stderr.write(`[run-tests] ✖ ${passedTotal}/${totalCount} passed (${totalSec}s | cached=${cachedCount})\n`);
    }
    return;
  }
  const cacheTag = cachedCount > 0 ? ` | cached=${cachedCount}` : '';
  process.stdout.write(`[run-tests] Resumo: ${passedTotal}/${totalCount} suítes aprovadas em ${totalSec}s${cacheTag}\n`);
  const topLine = formatTopSlowestSuites(results);
  if (topLine) process.stdout.write(`${topLine}\n`);
}

async function runPooledSuite({ repoRoot, files, concurrency, extraArgs, compactFail = false, cachedCount = 0, totalCount = files.length }) {
  let cursor = 0;
  let failedCount = 0;
  /** @type {Array<{ relFile: string; code: number; durationMs: number; stdout: string; stderr: string }>} */
  const results = [];
  const startedAt = Date.now();
  if (!compactFail) {
    const cacheTag = cachedCount > 0 ? ` | cached=${cachedCount}` : '';
    process.stdout.write(`[run-tests] ▶ ${files.length} suíte(s) | concorrência=${concurrency} (${process.platform})${cacheTag}\n`);
  }
  const worker = async () => {
    while (cursor < files.length) {
      const idx = cursor;
      cursor += 1;
      const res = await runSingleTestFile(repoRoot, files[idx], extraArgs, { showProgress: !compactFail });
      results.push(res);
      if (res.code !== 0) failedCount += 1;
      emitSuiteOutcome(res, compactFail);
    }
  };
  const poolSize = Math.min(concurrency, files.length);
  if (poolSize > 0) {
    await Promise.all(Array.from({ length: poolSize }, () => worker()));
  }
  const totalSec = ((Date.now() - startedAt) / MS_PER_SECOND).toFixed(1);
  emitFinalSummary({ totalCount, failedCount, cachedCount, totalSec, compactFail, results });
  return { exitCode: failedCount === 0 ? 0 : 1, results };
}

async function runExplicitTargets({ repoRoot, explicitTargets, nodeTestArgs, concurrency, compactFail }) {
  if (compactFail) {
    const flagOnlyArgs = nodeTestArgs.filter((arg) => arg.startsWith('-'));
    const { exitCode } = await runPooledSuite({
      repoRoot,
      files: explicitTargets,
      concurrency,
      extraArgs: flagOnlyArgs,
      compactFail: true,
      cachedCount: 0,
      totalCount: explicitTargets.length,
    });
    return exitCode;
  }
  const res = spawnSync(process.execPath, ['--test', `--test-concurrency=${concurrency}`, ...nodeTestArgs], {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: false,
  });
  return res.status ?? 1;
}

async function runGovernanceDiscoverySuite({ repoRoot, mode, compactFail, nodeTestArgs, concurrency }) {
  const allFiles = discoverGovernanceTestFiles(repoRoot);
  const config = readJsonSafe(path.join(repoRoot, 'harness.config.json'), {});
  const plan = planAffectedTestSuites({ repoRoot, testFiles: allFiles, mode, config });
  const { exitCode, results } = await runPooledSuite({
    repoRoot,
    files: plan.toRun,
    concurrency,
    extraArgs: nodeTestArgs,
    compactFail,
    cachedCount: plan.cached.length,
    totalCount: allFiles.length,
  });
  recordPassedSuites({
    cachePath: plan.cachePath,
    globalFingerprint: plan.globalFingerprint,
    previousCache: plan.previousCache,
    passedResults: results.filter((r) => r.code === 0),
    failedFiles: results.filter((r) => r.code !== 0).map((r) => r.relFile),
    validTestFiles: allFiles,
    fingerprints: plan.fingerprints,
  });
  return exitCode;
}

async function main() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { mode, compactFail, nodeTestArgs, explicitTargets } = parseRunTestsCliArgs(process.argv.slice(2));
  const concurrency = computeAdaptiveTestConcurrency();
  const exitCode = explicitTargets.length > 0
    ? await runExplicitTargets({ repoRoot, explicitTargets, nodeTestArgs, concurrency, compactFail })
    : await runGovernanceDiscoverySuite({ repoRoot, mode, compactFail, nodeTestArgs, concurrency });
  process.exit(exitCode);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
