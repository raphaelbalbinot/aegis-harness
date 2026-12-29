#!/usr/bin/env node
// @ts-check
/**
 * templates/scripts/aegis-gate-runner.mjs — Executor de Portões em 2 Ondas Fail-Fast + Watchdog de Atividade
 *
 * Isola execução streaming (`spawn` sem shell / zero CWE-78), encerramento de árvore de processos
 * Multi-OS (GF-01), detecção de travamento por inatividade (`IDLE_TIMEOUT`) vs teto absoluto
 * (`HARD_TIMEOUT`), heartbeat de atividade e alerta de regressão contra mediana histórica.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { resolveWinExecutable, validateSafeCommand } from './aegis-runtime-core.mjs';

export const DEFAULT_IDLE_TIMEOUT_MS = 300000;
export const DEFAULT_HARD_TIMEOUT_MS = 900000;
const WIN_MAX_PARALLEL_GATES = 4;
export const HEARTBEAT_INTERVAL_MS = 30000;
export const MAX_GATE_BUFFER = 64 * 1024 * 1024;
const WATCHDOG_MAX_TICK_MS = 1000;
const WATCHDOG_MIN_TICK_MS = 40;
const WATCHDOG_DIVISOR = 4;
const POSIX_KILL_GRACE_MS = 1500;
const WIN_TASKKILL_TIMEOUT_MS = 3000;
const PERF_REGRESSION_FACTOR = 3;
const PERF_MIN_SAMPLES = 3;
const PERF_MIN_DURATION_MS = 10000;
const MAX_DURATION_SAMPLES = 10;
const MS_PER_SECOND = 1000;
const BUFFER_TRUNCATION_MARKER = '\n...[aegis-gate-runner: saída truncada no limite de buffer]...\n';
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const TEST_SUITE_CMD_RE = /\b(?:npm|pnpm|yarn)\s+(?:--prefix\s+\S+\s+)?(?:run\s+)?test\b|\bnode\s+--test\b|\b(?:pytest|vitest|jest|phpunit|pest)\b|\b(?:go|cargo|mvn|gradle|dotnet|flutter|dart|swift)\s+test\b/i;

/**
 * Indica se o comando de um gate corresponde a uma suíte de testes pesada (Onda 2).
 * @param {string} command
 * @returns {boolean}
 */
export function isTestSuiteGate(command) {
  return TEST_SUITE_CMD_RE.test(String(command ?? ''));
}

/**
 * Particiona gates pendentes em Onda 1 (estáticos rápidos) e Onda 2 (suítes de teste).
 * @template {{ gate: { command: string } }} T
 * @param {T[]} pendingGates
 * @returns {{ staticWave: T[]; testWave: T[] }}
 */
export function partitionGateWaves(pendingGates) {
  /** @type {T[]} */
  const staticWave = [];
  /** @type {T[]} */
  const testWave = [];
  for (const item of pendingGates) {
    if (isTestSuiteGate(item.gate.command)) testWave.push(item);
    else staticWave.push(item);
  }
  return { staticWave, testWave };
}

function resolveLocalRepoExecutable(rawBin, cwd) {
  if (!rawBin.includes('/')) return rawBin;
  if (process.platform === 'win32' && fs.existsSync(path.join(cwd, `${rawBin}.bat`))) {
    return path.join(cwd, `${rawBin}.bat`);
  }
  const absCandidate = path.join(cwd, rawBin);
  return fs.existsSync(absCandidate) ? absCandidate : rawBin;
}

/**
 * Valida e resolve o binário/argumentos de um gate com segurança anti-CWE-78.
 * @param {string} command
 * @param {string} cwd
 */
export function resolveValidatedGateSpec(command, cwd) {
  const check = validateSafeCommand(command);
  if (!check.ok) {
    throw new Error(
      `Gate bloqueado: recebido ${JSON.stringify(command)}, esperado comando seguro (${check.reason}).`,
      { cause: 'unsafe_command' },
    );
  }
  const localBin = resolveLocalRepoExecutable(check.bin, cwd);
  return resolveWinExecutable(localBin, check.baseArgs);
}

/**
 * Resolve valor positivo em ms com fallback encadeado (gate -> config -> default).
 * @param {...unknown} candidates
 * @returns {number}
 */
export function resolvePositiveMs(...candidates) {
  for (const val of candidates) {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) return val;
  }
  return DEFAULT_IDLE_TIMEOUT_MS;
}

/**
 * Formata linha de heartbeat de atividade com tempo decorrido e ociosidade real.
 * @param {string} label
 * @param {number} elapsedMs
 * @param {number} idleMs
 * @returns {string}
 */
export function formatHeartbeatLine(label, elapsedMs, idleMs) {
  const elapsedSec = (Math.max(0, elapsedMs) / MS_PER_SECOND).toFixed(1);
  const idleSec = (Math.max(0, idleMs) / MS_PER_SECOND).toFixed(1);
  return `[audit-verify] ⏳ ${label} (${elapsedSec}s | última atividade há ${idleSec}s)`;
}

function appendBoundedChunk(current, chunk, maxBytes) {
  const next = current + chunk;
  if (next.length <= maxBytes) return next;
  const keepTail = Math.max(0, maxBytes - BUFFER_TRUNCATION_MARKER.length);
  return BUFFER_TRUNCATION_MARKER + next.slice(-keepTail);
}

function killWindowsProcessTreeSync(child, pid) {
  try {
    execFileSync('taskkill', ['/T', '/F', '/PID', String(pid)], {
      shell: false, stdio: 'ignore', windowsHide: true, timeout: WIN_TASKKILL_TIMEOUT_MS,
    });
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // Processo já encerrado pelo sistema operacional
    }
  }
}

function killPosixProcessGroup(child, pid, signal) {
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    try {
      child.kill(signal);
      return true;
    } catch {
      return false;
    }
  }
}

function terminateProcessTree(child, { immediate = false } = {}) {
  const pid = child.pid;
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === 'win32') {
    killWindowsProcessTreeSync(child, pid);
    return;
  }
  if (immediate) {
    killPosixProcessGroup(child, pid, 'SIGKILL');
    return;
  }
  if (!killPosixProcessGroup(child, pid, 'SIGTERM')) return;
  const forceTimer = setTimeout(() => {
    killPosixProcessGroup(child, pid, 'SIGKILL');
  }, POSIX_KILL_GRACE_MS);
  forceTimer.unref();
}

function releaseAbortedChildHandles(child) {
  child.stdout?.destroy();
  child.stderr?.destroy();
  child.unref?.();
}

function buildGateError({ reason, code, signalName, command, elapsedMs, idleMs, stdout, stderr }) {
  const elapsedSec = (elapsedMs / MS_PER_SECOND).toFixed(1);
  const idleSec = (idleMs / MS_PER_SECOND).toFixed(1);
  let message = `Gate falhou (exit=${code ?? 'null'}, signal=${signalName ?? 'none'}): ${command}`;
  if (reason === 'IDLE_TIMEOUT') {
    message = `IDLE_TIMEOUT: gate sem saída há ${idleSec}s (decorrido ${elapsedSec}s): ${command}`;
  } else if (reason === 'HARD_TIMEOUT') {
    message = `HARD_TIMEOUT: gate excedeu teto absoluto de ${elapsedSec}s: ${command}`;
  } else if (reason === 'ABORTED') {
    message = `ABORTED: gate cancelado por fail-fast após ${elapsedSec}s: ${command}`;
  }
  const err = /** @type {any} */ (new Error(message));
  err.code = reason ?? code ?? 1;
  err.diagnostic = reason ?? 'EXIT_NON_ZERO';
  err.stdout = stdout;
  err.stderr = stderr;
  return err;
}

function createStreamCollector(child, maxBuffer, onActivity) {
  let lastActivityAt = Date.now();
  let stdout = '';
  let stderr = '';
  const markActivity = () => {
    lastActivityAt = Date.now();
    if (onActivity) onActivity(lastActivityAt);
  };
  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  child.stdout?.on('data', (chunk) => {
    markActivity();
    stdout = appendBoundedChunk(stdout, chunk, maxBuffer);
  });
  child.stderr?.on('data', (chunk) => {
    markActivity();
    stderr = appendBoundedChunk(stderr, chunk, maxBuffer);
  });
  return {
    getStdout: () => stdout,
    getStderr: () => stderr,
    getLastActivityAt: () => lastActivityAt,
  };
}

function startWatchdogTimers({ child, startedAt, getLastActivityAt, idleTimeoutMs, hardTimeoutMs, abortSignal, onAbortedStop }) {
  let terminationReason = /** @type {string | null} */ (null);
  const triggerStop = (reason) => {
    if (terminationReason) return;
    terminationReason = reason;
    terminateProcessTree(child, { immediate: reason === 'ABORTED' });
    if (reason === 'ABORTED' && onAbortedStop) onAbortedStop();
  };
  const onAbort = () => triggerStop('ABORTED');
  if (abortSignal) abortSignal.addEventListener('abort', onAbort, { once: true });

  const tickMs = Math.min(WATCHDOG_MAX_TICK_MS, Math.max(WATCHDOG_MIN_TICK_MS, Math.floor(idleTimeoutMs / WATCHDOG_DIVISOR)));
  const watchdog = setInterval(() => {
    const now = Date.now();
    if (now - startedAt >= hardTimeoutMs) triggerStop('HARD_TIMEOUT');
    else if (now - getLastActivityAt() >= idleTimeoutMs) triggerStop('IDLE_TIMEOUT');
  }, tickMs);
  watchdog.unref();

  return {
    getReason: () => terminationReason,
    cleanup: () => {
      clearInterval(watchdog);
      if (abortSignal) abortSignal.removeEventListener('abort', onAbort);
    },
  };
}

function createChildSettler({ child, command, startedAt, streams, getWatchdog, resolve, reject }) {
  let settled = false;
  const finishOnce = (fn) => {
    if (settled) return;
    settled = true;
    getWatchdog()?.cleanup();
    fn();
  };
  const rejectWithReason = (reason, code = null, signalName = null) => finishOnce(() => {
    const now = Date.now();
    reject(buildGateError({
      reason, code, signalName, command,
      elapsedMs: now - startedAt,
      idleMs: now - streams.getLastActivityAt(),
      stdout: streams.getStdout(),
      stderr: streams.getStderr(),
    }));
  });
  child.on('error', (err) => finishOnce(() => {
    reject(Object.assign(/** @type {any} */ (err), { stdout: streams.getStdout(), stderr: streams.getStderr() }));
  }));
  child.on('close', (code, signalName) => {
    const reason = getWatchdog()?.getReason() ?? null;
    if (!reason && code === 0) return finishOnce(() => resolve(streams.getStdout()));
    rejectWithReason(reason, code, signalName);
  });
  return {
    abortImmediately: () => {
      releaseAbortedChildHandles(child);
      rejectWithReason('ABORTED');
    },
  };
}

function spawnManagedGateChild({ spec, cwd, command, options, resolve, reject }) {
  if (options.signal?.aborted) {
    reject(buildGateError({ reason: 'ABORTED', code: null, signalName: null, command, elapsedMs: 0, idleMs: 0, stdout: '', stderr: '' }));
    return;
  }
  const startedAt = Date.now();
  const childEnv = options.env ? { ...process.env, ...options.env } : process.env;
  const child = spawn(spec.bin, spec.finalArgs, {
    cwd, shell: false, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32', env: childEnv,
  });
  const streams = createStreamCollector(child, resolvePositiveMs(options.maxBuffer, MAX_GATE_BUFFER), options.onActivity);
  let watchdogRef = null;
  const settler = createChildSettler({ child, command, startedAt, streams, getWatchdog: () => watchdogRef, resolve, reject });
  watchdogRef = startWatchdogTimers({
    child, startedAt,
    getLastActivityAt: streams.getLastActivityAt,
    idleTimeoutMs: resolvePositiveMs(options.idleTimeoutMs, DEFAULT_IDLE_TIMEOUT_MS),
    hardTimeoutMs: resolvePositiveMs(options.hardTimeoutMs, DEFAULT_HARD_TIMEOUT_MS),
    abortSignal: options.signal,
    onAbortedStop: settler.abortImmediately,
  });
}

/**
 * Executa comando de gate via `spawn` streaming (`shell: false`) com watchdog de inatividade e hard timeout.
 * @param {string} command
 * @param {string} cwd
 * @param {{ idleTimeoutMs?: number; hardTimeoutMs?: number; signal?: AbortSignal; onActivity?: (now: number) => void; maxBuffer?: number; env?: NodeJS.ProcessEnv }} [options]
 * @returns {Promise<string>}
 */
export function runGateCommandStreaming(command, cwd, options = {}) {
  let spec;
  try {
    spec = resolveValidatedGateSpec(command, cwd);
  } catch (err) {
    return Promise.reject(err);
  }
  return new Promise((resolve, reject) => {
    spawnManagedGateChild({ spec, cwd, command, options, resolve, reject });
  });
}

/**
 * Calcula mediana aritmética de um array de números positivos.
 * @param {number[]} values
 * @returns {number}
 */
export function computeMedian(values) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  const sorted = values.filter((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Registra duração recente do gate em `cacheEntries.__durations__` e retorna `[WARN]` se exceder 3x a mediana histórica.
 * @param {{ cacheEntries: Record<string, any>; cacheKey: string; label: string; durationMs: number; minSamples?: number; factor?: number; minDurationMs?: number }} params
 * @returns {string | null}
 */
export function recordGateDurationAndCheckRegression({
  cacheEntries,
  cacheKey,
  label,
  durationMs,
  minSamples = PERF_MIN_SAMPLES,
  factor = PERF_REGRESSION_FACTOR,
  minDurationMs = PERF_MIN_DURATION_MS,
}) {
  if (!cacheEntries || typeof cacheEntries !== 'object' || !cacheKey || FORBIDDEN_KEYS.has(cacheKey)) return null;
  if (!cacheEntries.__durations__ || typeof cacheEntries.__durations__ !== 'object' || Array.isArray(cacheEntries.__durations__)) {
    cacheEntries.__durations__ = Object.create(null);
  }
  const durationsMap = cacheEntries.__durations__;
  const prevRaw = Object.hasOwn(durationsMap, cacheKey) && Array.isArray(durationsMap[cacheKey]) ? durationsMap[cacheKey] : [];
  const prevSamples = prevRaw.filter((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0);

  let warning = null;
  if (prevSamples.length >= minSamples && durationMs > minDurationMs) {
    const medianMs = computeMedian(prevSamples);
    if (medianMs > 0 && durationMs > medianMs * factor) {
      const curSec = (durationMs / MS_PER_SECOND).toFixed(1);
      const medSec = (medianMs / MS_PER_SECOND).toFixed(1);
      warning = `Regressão de performance em "${label}": ${curSec}s (> ${factor}x mediana histórica de ${medSec}s em ${prevSamples.length} amostras).`;
    }
  }
  durationsMap[cacheKey] = [...prevSamples, Math.round(durationMs)].slice(-MAX_DURATION_SAMPLES);
  return warning;
}

function formatElapsedSec(startedAt) {
  return `${((Date.now() - startedAt) / MS_PER_SECOND).toFixed(1)}s`;
}

function startActivityHeartbeat(activeGates) {
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [label, meta] of activeGates.entries()) {
      process.stdout.write(`${formatHeartbeatLine(label, now - meta.startedAt, now - meta.lastActivityAt)}\n`);
    }
  }, HEARTBEAT_INTERVAL_MS);
  timer.unref();
  return timer;
}

function resolveGateTimeouts(gate, config) {
  return {
    idleTimeoutMs: resolvePositiveMs(gate.idleTimeoutMs, config?.idleTimeoutMs, DEFAULT_IDLE_TIMEOUT_MS),
    hardTimeoutMs: resolvePositiveMs(gate.hardTimeoutMs, config?.hardTimeoutMs, DEFAULT_HARD_TIMEOUT_MS),
  };
}

function handleGateFailure({ item, err, gateStart, controller, canAcceptByBaseline, warnMode = false }) {
  const isUnsafeCommand = err?.cause === 'unsafe_command';
  if (!isUnsafeCommand) {
    const ratchet = canAcceptByBaseline({ gate: item.gate, cacheKey: item.cacheKey, err });
    if (ratchet.accepted) {
      process.stdout.write(`[audit-verify] ✔ ${item.label} [baseline-ratchet: ${ratchet.count}/${ratchet.limit}] (${formatElapsedSec(gateStart)})\n`);
      return { recovered: true };
    }
  }
  if (warnMode && !isUnsafeCommand) {
    process.stderr.write(`[audit-verify] ⚠ ${item.label} [enforcement=warn] (${formatElapsedSec(gateStart)})\n`);
    return { recovered: false };
  }
  if (!controller?.signal.aborted) {
    process.stderr.write(`[audit-verify] ✖ ${item.label} (${formatElapsedSec(gateStart)})\n`);
    controller?.abort();
  }
  return { recovered: false };
}

async function executeStreamingGateItem({ item, cwd, config, controller, activeGates, cacheState, canAcceptByBaseline, onPerfWarning, warnMode = false, env = undefined }) {
  const gateStart = Date.now();
  const meta = { startedAt: gateStart, lastActivityAt: gateStart };
  activeGates.set(item.label, meta);
  try {
    const out = await runGateCommandStreaming(item.gate.command, cwd, {
      ...resolveGateTimeouts(item.gate, config),
      signal: controller?.signal,
      onActivity: (ts) => { meta.lastActivityAt = ts; },
      env,
    });
    activeGates.delete(item.label);
    process.stdout.write(`[audit-verify] ✔ ${item.label} (${formatElapsedSec(gateStart)})\n`);
    if (item.hash) cacheState.entries[item.cacheKey] = item.hash;
    const warn = recordGateDurationAndCheckRegression({ cacheEntries: cacheState.entries, cacheKey: item.cacheKey, label: item.label, durationMs: Date.now() - gateStart });
    if (warn) onPerfWarning(warn);
    return out;
  } catch (err) {
    activeGates.delete(item.label);
    const outcome = handleGateFailure({ item, err, gateStart, controller, canAcceptByBaseline, warnMode });
    if (outcome.recovered) return '';
    throw err;
  }
}

function flushSettledParallelResults(settled, onFailure) {
  const unsafeFailure = settled.find((res) => res.status === 'rejected' && res.reason?.cause === 'unsafe_command');
  if (unsafeFailure && unsafeFailure.status === 'rejected') {
    onFailure(unsafeFailure.reason);
    return;
  }
  for (const res of settled) {
    if (res.status === 'fulfilled' && res.value) process.stdout.write(res.value);
    else if (res.status === 'rejected') onFailure(res.reason);
  }
}

async function runWaveBatch(batch, ctx) {
  const tasks = batch.map((item) => executeStreamingGateItem({ ...ctx, item }));
  if (ctx.warnMode) {
    flushSettledParallelResults(await Promise.allSettled(tasks), ctx.onFailure);
    return;
  }
  const outputs = await Promise.all(tasks);
  for (const out of outputs) {
    if (out) process.stdout.write(out);
  }
}

/**
 * Executa uma onda de gates em paralelo com fail-fast e heartbeat de atividade.
 */
export async function runWaveParallel({ waveGates, waveLabel, cacheState, cwd, config, canAcceptByBaseline, saveCache, onFailure, warnMode = false, env = undefined }) {
  const controller = new AbortController();
  const activeGates = new Map();
  /** @type {string[]} */
  const perfWarnings = [];
  const onPerfWarning = (w) => perfWarnings.push(w);
  const maxConc = process.platform === 'win32' ? WIN_MAX_PARALLEL_GATES : Math.max(1, waveGates.length);
  process.stdout.write(`[audit-verify] ▶ ${waveLabel}: ${waveGates.length} gate(s) em paralelo (max=${maxConc}) — ${waveGates.map((g) => g.label).join(', ')}\n`);
  const timer = startActivityHeartbeat(activeGates);
  const batchCtx = { cwd, config, controller, activeGates, cacheState, canAcceptByBaseline, onPerfWarning, warnMode, env, onFailure };
  try {
    for (let i = 0; i < waveGates.length; i += maxConc) {
      if (controller.signal.aborted) break;
      await runWaveBatch(waveGates.slice(i, i + maxConc), batchCtx);
    }
  } catch (err) {
    onFailure(err);
  } finally {
    clearInterval(timer);
    saveCache(cacheState.cachePath, cacheState.entries);
  }
  return perfWarnings;
}

/**
 * Executa uma onda de gates sequencialmente com heartbeat de atividade.
 */
export async function runWaveSerial({ waveGates, waveLabel, cacheState, cwd, config, canAcceptByBaseline, saveCache, onFailure, warnMode = false, env = undefined }) {
  const activeGates = new Map();
  /** @type {string[]} */
  const perfWarnings = [];
  const onPerfWarning = (w) => perfWarnings.push(w);
  process.stdout.write(`[audit-verify] ▶ ${waveLabel}: ${waveGates.length} gate(s) sequencial(is) — ${waveGates.map((g) => g.label).join(', ')}\n`);
  const timer = startActivityHeartbeat(activeGates);
  try {
    for (const item of waveGates) {
      try {
        const out = await executeStreamingGateItem({
          item, cwd, config, controller: null, activeGates, cacheState, canAcceptByBaseline, onPerfWarning, warnMode, env,
        });
        if (out) process.stdout.write(out);
        saveCache(cacheState.cachePath, cacheState.entries);
      } catch (err) {
        saveCache(cacheState.cachePath, cacheState.entries);
        onFailure(err);
        if (!warnMode || err?.cause === 'unsafe_command') break;
      }
    }
  } finally {
    clearInterval(timer);
  }
  return perfWarnings;
}
