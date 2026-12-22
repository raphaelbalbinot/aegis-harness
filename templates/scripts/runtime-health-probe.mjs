// @ts-check
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const SHELL_META_RE = /[;&|`$><\r\n]/;
const INTERPRETERS = new Set([
  'node', 'python', 'python3', 'ruby', 'perl', 'php',
  'deno', 'bun', 'sh', 'bash', 'cmd', 'powershell', 'pwsh',
]);
const EVAL_FLAGS = new Set(['-e', '--eval', '-c', '-p']);

const MIN_TIMEOUT_MS = 500;
const MAX_TIMEOUT_MS = 30000;
const DEFAULT_TIMEOUT_MS = 5000;
const POLL_INTERVAL_MS = 150;
const MAX_FETCH_TIMEOUT_MS = 2000;
const MAX_STDERR_BYTES = 4096;
const MAX_SNIPPET_CHARS = 300;

/**
 * Validates that a URL targets a loopback address over HTTP(S) without credentials.
 * @param {string} rawUrl
 * @returns {boolean}
 */
export function isLoopbackUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (parsed.username !== '' || parsed.password !== '') {
      return false;
    }
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Splits and normalizes a startCommand (string[] or string) without invoking a shell.
 * @param {string | string[]} startCommand
 * @returns {string[] | null}
 */
function normalizeCommandTokens(startCommand) {
  if (Array.isArray(startCommand)) {
    const valid = startCommand.every((t) => typeof t === 'string' && t.length > 0);
    return valid && startCommand.length > 0 ? startCommand : null;
  }
  if (typeof startCommand === 'string') {
    const tokens = startCommand.trim().split(/\s+/).filter(Boolean);
    return tokens.length > 0 ? tokens : null;
  }
  return null;
}

/**
 * Checks whether an interpreter command contains forbidden eval flags.
 * @param {string} cmd
 * @param {string[]} args
 * @returns {boolean}
 */
function hasForbiddenEvalFlag(cmd, args) {
  const baseBin = path.basename(cmd).toLowerCase().replace(/\.(exe|cmd|bat)$/i, '');
  if (!INTERPRETERS.has(baseBin)) {
    return false;
  }
  return args.some((arg) => EVAL_FLAGS.has(arg) || arg.startsWith('--eval='));
}

/**
 * Validates startCommand against shell metacharacters and interpreter eval flags (CWE-78).
 * @param {string | string[]} startCommand
 * @returns {{ ok: boolean, cmd?: string, args?: string[], violation?: string }}
 */
export function parseStartCommand(startCommand) {
  const tokens = normalizeCommandTokens(startCommand);
  if (!tokens) {
    return { ok: false, violation: 'CWE-78: startCommand must be a non-empty string or string[]' };
  }
  if (tokens.some((token) => SHELL_META_RE.test(token))) {
    return { ok: false, violation: 'CWE-78: shell metacharacters are forbidden in startCommand' };
  }
  const [cmd, ...args] = tokens;
  if (hasForbiddenEvalFlag(cmd, args)) {
    return { ok: false, violation: `CWE-78: eval flags are forbidden for interpreter "${cmd}"` };
  }
  return { ok: true, cmd, args };
}

/**
 * Validates all probe URLs (CWE-918) and optional startCommand (CWE-78) before spawning.
 * @param {any} healthProbes
 * @returns {{ ok: boolean, violations: string[], parsedCommand: { cmd: string, args: string[] } | null }}
 */
function validateProbeConfig(healthProbes) {
  /** @type {string[]} */
  const violations = [];
  let parsedCommand = null;

  if (healthProbes.startCommand !== undefined && healthProbes.startCommand !== null) {
    const parsed = parseStartCommand(healthProbes.startCommand);
    if (!parsed.ok) {
      violations.push(parsed.violation ?? 'CWE-78: invalid startCommand');
    } else if (parsed.cmd && parsed.args) {
      parsedCommand = { cmd: parsed.cmd, args: parsed.args };
    }
  }

  for (const probe of healthProbes.probes) {
    if (!isLoopbackUrl(probe?.url)) {
      violations.push(`CWE-918: non-loopback or invalid probe URL rejected: "${String(probe?.url ?? '')}"`);
    }
  }

  return { ok: violations.length === 0, violations, parsedCommand };
}

/**
 * Clamps readyTimeoutMs between 500ms and 30000ms (default 5000ms).
 * @param {unknown} rawTimeout
 * @returns {number}
 */
function clampTimeoutMs(rawTimeout) {
  const numeric = typeof rawTimeout === 'number' && Number.isFinite(rawTimeout)
    ? Math.trunc(rawTimeout)
    : DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, numeric));
}

/**
 * Deterministically terminates a spawned process tree across Windows and POSIX.
 * @param {import('node:child_process').ChildProcess | null} child
 */
function killProcessTree(child) {
  if (!child) {
    return;
  }
  const pid = child.pid;
  if (Number.isInteger(pid) && pid > 0) {
    if (process.platform === 'win32') {
      try {
        execFileSync('taskkill', ['/T', '/F', '/PID', String(pid)], { shell: false, stdio: 'ignore' });
      } catch {
        // Process already exited
      }
    } else {
      terminatePosixGroup(pid);
    }
  }
  child.stdout?.destroy();
  child.stderr?.destroy();
}

/**
 * Sends SIGTERM then SIGKILL to a POSIX process group.
 * @param {number} pid
 */
function terminatePosixGroup(pid) {
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // Process group already exited
  }
}

/**
 * Spawns the probe target server with bounded stderr capture and shell: false.
 * @param {{ cmd: string, args: string[] }} parsedCommand
 * @param {string} repoRoot
 * @returns {{ child: import('node:child_process').ChildProcess, getStderr: () => string }}
 */
function spawnProbeServer(parsedCommand, repoRoot) {
  const child = spawn(parsedCommand.cmd, parsedCommand.args, {
    cwd: repoRoot,
    shell: false,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderrBuf = Buffer.alloc(0);
  child.stderr?.on('data', (chunk) => {
    const remaining = MAX_STDERR_BYTES - stderrBuf.length;
    if (remaining > 0) {
      stderrBuf = Buffer.concat([stderrBuf, chunk.subarray(0, remaining)]);
    }
  });
  child.stdout?.resume();
  return { child, getStderr: () => stderrBuf.toString('utf8') };
}

/**
 * Executes a single HTTP fetch probe with manual redirects (Anti-SSRF).
 * @param {{ url: string, expectedStatus?: number, contains?: string }} probe
 * @param {number} timeoutMs
 */
async function executeSingleFetch(probe, timeoutMs) {
  const expectedStatus = probe.expectedStatus ?? 200;
  try {
    const response = await fetch(probe.url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(Math.min(MAX_FETCH_TIMEOUT_MS, timeoutMs)),
    });
    const body = await response.text();
    const snippet = body.slice(0, MAX_SNIPPET_CHARS);
    const statusOk = response.status === expectedStatus;
    const containsOk = probe.contains ? body.includes(probe.contains) : true;
    const error = buildProbeError(expectedStatus, response.status, containsOk);
    return { ok: statusOk && containsOk, url: probe.url, status: response.status, expectedStatus, snippet, error };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, url: probe.url, status: 0, expectedStatus, snippet: '', error: message };
  }
}

/**
 * Builds a concise diagnostic message when status or body assertion fails.
 * @param {number} expectedStatus
 * @param {number} actualStatus
 * @param {boolean} containsOk
 * @returns {string | null}
 */
function buildProbeError(expectedStatus, actualStatus, containsOk) {
  if (actualStatus !== expectedStatus) {
    return `Expected HTTP ${expectedStatus}, received ${actualStatus}`;
  }
  if (!containsOk) {
    return 'Response body did not contain expected substring';
  }
  return null;
}

/**
 * Polls a single probe until it succeeds or the deadline expires.
 * @param {{ url: string, expectedStatus?: number, contains?: string }} probe
 * @param {number} readyTimeoutMs
 */
async function pollProbe(probe, readyTimeoutMs) {
  const deadline = Date.now() + readyTimeoutMs;
  let lastResult = { ok: false, url: probe.url, status: 0, expectedStatus: probe.expectedStatus ?? 200, snippet: '', error: 'Timeout' };

  while (Date.now() < deadline) {
    const remaining = Math.max(1, deadline - Date.now());
    lastResult = await executeSingleFetch(probe, remaining);
    if (lastResult.ok) {
      return lastResult;
    }
    const waitMs = Math.min(POLL_INTERVAL_MS, Math.max(0, deadline - Date.now()));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
  return lastResult;
}

/**
 * Runs configured runtime health probes with strict Anti-SSRF/CWE-78 validation and cleanup.
 * @param {string} repoRoot
 * @param {{ healthProbes?: { startCommand?: string | string[], readyTimeoutMs?: number, probes?: Array<{ url: string, expectedStatus?: number, contains?: string }> } }} config
 */
export async function runRuntimeHealthProbes(repoRoot, config) {
  const healthProbes = config?.healthProbes;
  if (!healthProbes || !Array.isArray(healthProbes.probes) || healthProbes.probes.length === 0) {
    return { ok: true, skipped: true, securityViolation: false, results: [], violations: [] };
  }

  const validation = validateProbeConfig(healthProbes);
  if (!validation.ok) {
    return { ok: false, skipped: false, securityViolation: true, results: [], violations: validation.violations };
  }

  const readyTimeoutMs = clampTimeoutMs(healthProbes.readyTimeoutMs);
  const spawned = validation.parsedCommand ? spawnProbeServer(validation.parsedCommand, repoRoot) : null;

  try {
    const results = [];
    for (const probe of healthProbes.probes) {
      results.push(await pollProbe(probe, readyTimeoutMs));
    }
    const allOk = results.every((r) => r.ok);
    const stderr = allOk ? '' : (spawned?.getStderr() ?? '');
    return { ok: allOk, skipped: false, securityViolation: false, results, violations: [], stderr };
  } finally {
    killProcessTree(spawned?.child ?? null);
  }
}
