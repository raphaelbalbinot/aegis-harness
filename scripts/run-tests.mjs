#!/usr/bin/env node
// @ts-check
/**
 * scripts/run-tests.mjs — Executor Adaptativo de Testes de Governança Multi-OS
 *
 * Calibra concorrência no Windows (`3–4` workers) para evitar oversubscription de NTFS/Defender/EDR,
 * executando a suíte em pool Shortest-Job-First com streaming imediato por arquivo (zero bloqueio
 * de buffer atrás do maior arquivo alfabético) e preservando 100% de cobertura.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const WIN_HIGH_CPU_THRESHOLD = 8;
const WIN_HIGH_CONCURRENCY = 4;
const WIN_DEFAULT_CONCURRENCY = 3;
const POSIX_MAX_CONCURRENCY = 8;
const MIN_CONCURRENCY = 1;
const MAX_OVERRIDE_CONCURRENCY = 16;
const LOW_CPU_THRESHOLD = 2;
const MS_PER_SECOND = 1000;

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

function discoverGovernanceTestFiles(repoRoot) {
  const testDir = path.join(repoRoot, 'tests', 'governance');
  if (!fs.existsSync(testDir)) return [];
  return fs
    .readdirSync(testDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.test.mjs'))
    .map((entry) => ({
      rel: path.join('tests', 'governance', entry.name),
      size: fs.statSync(path.join(testDir, entry.name)).size,
    }))
    .sort((a, b) => b.size - a.size || a.rel.localeCompare(b.rel))
    .map((item) => item.rel);
}

function runSingleTestFile(repoRoot, relFile, extraArgs) {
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
      if (/\b(?:ok|not ok)\s+\d+\s+-/.test(chunk)) process.stdout.write('.');
    });
    child.stderr?.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => {
      resolve({ relFile, code: code ?? 1, durationMs: Date.now() - startedAt, stdout, stderr });
    });
  });
}

async function runPooledSuite({ repoRoot, files, concurrency, extraArgs }) {
  let cursor = 0;
  let failedCount = 0;
  const startedAt = Date.now();
  process.stdout.write(`[run-tests] ▶ ${files.length} suíte(s) | concorrência=${concurrency} (${process.platform})\n`);
  const worker = async () => {
    while (cursor < files.length) {
      const idx = cursor;
      cursor += 1;
      const res = await runSingleTestFile(repoRoot, files[idx], extraArgs);
      const sec = (res.durationMs / MS_PER_SECOND).toFixed(1);
      if (res.code === 0) {
        process.stdout.write(`\n[run-tests] ✔ ${res.relFile} (${sec}s)\n`);
      } else {
        failedCount += 1;
        process.stderr.write(`\n[run-tests] ✖ ${res.relFile} (${sec}s)\n${res.stdout}\n${res.stderr}\n`);
      }
    }
  };
  const poolSize = Math.min(concurrency, files.length);
  await Promise.all(Array.from({ length: poolSize }, () => worker()));
  const totalSec = ((Date.now() - startedAt) / MS_PER_SECOND).toFixed(1);
  process.stdout.write(`[run-tests] Resumo: ${files.length - failedCount}/${files.length} suítes aprovadas em ${totalSec}s\n`);
  return failedCount === 0 ? 0 : 1;
}

async function main() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const extraArgs = process.argv.slice(2);
  const concurrency = computeAdaptiveTestConcurrency();
  const hasExplicitTargets = extraArgs.some((arg) => !arg.startsWith('-'));
  if (hasExplicitTargets) {
    const res = spawnSync(process.execPath, ['--test', `--test-concurrency=${concurrency}`, ...extraArgs], {
      cwd: repoRoot,
      stdio: 'inherit',
      shell: false,
    });
    process.exit(res.status ?? 1);
  }
  const files = discoverGovernanceTestFiles(repoRoot);
  const exitCode = await runPooledSuite({ repoRoot, files, concurrency, extraArgs });
  process.exit(exitCode);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
