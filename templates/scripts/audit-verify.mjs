#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  checkRuleFilesBudget,
  checkSkillsFrontmatterBudget,
  diagnoseParallelIssueBlocker,
  recordGateStamp,
} from './aegis-hook-guard.mjs';
import { isSecuritySurfaceFile } from './blast-radius.mjs';
import { runDifferentialMutationCheck } from './aegis-diff-mutator.mjs';
import { checkHallmarkUiCompliance } from './hallmark-ui-sensor.mjs';
import { checkLivingDocsHealth } from './living-docs-check.mjs';
import { auditMcpAndGovernanceConfigs } from './mcp-config-audit.mjs';
import { analyzeTestDiffIntegrity } from './test-integrity-guard.mjs';

export { checkLivingDocsHealth };

const TIMEOUT_MS = 600000;
const SURFACE_HASH_LEN = 16;
const MIN_VACCINE_BYTES = 10;
const SURFACE_IGNORED_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', 'coverage', 'scratch', 'workspace', '.agents', '.agent', '.claude', '.gemini', '__pycache__', '.venv', 'vendor',
]);
const CORE_TM_IDS = new Set(['TM-CORE-01', 'TM-CORE-02', 'TM-CORE-03', 'TM-CORE-04', 'TM-CORE-05']);
const SURFACE_HASH_RE = /<!--\s*aegis-surface-hash:\s*([a-z0-9_-]+)\s*-->/i;
const MONITORED_AGENT_SCRIPTS_RE = /^\.agents?\/scripts(?:\/|$)/;
const ALLOWED_VACCINE_PREFIX_RE = /^(?:rules|tests|scripts|\.agents?\/scripts)\//;
const VACCINE_ASSERT_RE = /\b(?:assert|expect|rule:|pattern:)/i;
const ALLOWED_BINS = new Set(['node', 'npm', 'npx', 'pnpm', 'yarn', 'python', 'python3', 'pytest', '.venv/Scripts/python.exe', '.venv/bin/python', '.venv/Scripts/pytest.exe', '.venv/bin/pytest', 'uv', 'ruff', 'mypy', 'php', 'composer', 'phpunit', 'pest', 'phpstan', 'vendor/bin/phpunit', 'vendor/bin/pest', 'vendor/bin/phpstan', 'go', 'cargo', 'mvn', 'gradle', 'dotnet', 'flutter', 'dart', 'swift']);
const METACHARS = /([;|&><$`'"\r\n])/;
const EVAL_FLAGS = new Set(['-e', '--eval', '-p', '--print', '-c', '-r', '--require', '--import']);
const TOKEN_REGEX = /^[a-zA-Z0-9_./\\@:=+-]+$/;

function parseGateCommand(command) {
  const args = Array.isArray(command) ? command : command.split(/\s+/).filter(Boolean);
  if (args.length === 0) throw new Error('Vazio', { cause: 'empty_command' });
  return args;
}

function validateSafety(args) {
  const executable = args[0];
  if (!ALLOWED_BINS.has(executable)) return false;
  for (const token of args) {
    if (METACHARS.test(token)) return false;
    const flagName = token.split('=')[0];
    if (EVAL_FLAGS.has(flagName) && ['node', 'python', 'python3', 'php'].includes(executable)) return false;
  }
  return true;
}

function resolveWinCommand(executable, args, cwd) {
  if (executable === 'npm' || executable === 'npx') {
    const cliScript = `${executable}-cli.js`;
    const binPath = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', cliScript);
    return { bin: process.execPath, finalArgs: [binPath, ...args.slice(1)] };
  }
  try {
    const whereOut = execFileSync('where.exe', [executable], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const resolvedPath = (whereOut.split('\r\n')[0] ?? '');
    if (resolvedPath.endsWith('.cmd') || resolvedPath.endsWith('.bat')) {
      for (const token of args) {
        if (!TOKEN_REGEX.test(token)) throw new Error('Invalido', { cause: 'untrusted_input' });
      }
      return { bin: process.env.ComSpec ?? 'cmd.exe', finalArgs: ['/d', '/s', '/c', resolvedPath, ...args.slice(1)] };
    }
  } catch (error) {
    // Falha silenciosa
  }
  return { bin: executable, finalArgs: args.slice(1) };
}

const MAX_GATE_BUFFER = 64 * 1024 * 1024;
const HEARTBEAT_INTERVAL_MS = 30000;

function resolveGitCachePath(repoRoot) {
  const dotGit = path.join(repoRoot, '.git');
  if (!fs.existsSync(dotGit)) return null;
  try {
    if (fs.statSync(dotGit).isDirectory()) return path.join(dotGit, 'aegis-gate-cache.json');
    const match = fs.readFileSync(dotGit, 'utf8').match(/^gitdir:\s*(.+)$/im);
    return match ? path.join(path.resolve(repoRoot, match[1].trim()), 'aegis-gate-cache.json') : null;
  } catch {
    return null;
  }
}

function loadGateCache(repoRoot) {
  const cachePath = resolveGitCachePath(repoRoot);
  if (!cachePath || !fs.existsSync(cachePath)) return { cachePath, entries: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    return { cachePath, entries: parsed && typeof parsed === 'object' ? parsed : {} };
  } catch {
    return { cachePath, entries: {} };
  }
}

function saveGateCache(cachePath, entries) {
  if (!cachePath) return;
  try {
    fs.writeFileSync(cachePath, `${JSON.stringify(entries, null, 2)}\n`, 'utf8');
  } catch {
    // Falha silenciosa ao gravar cache
  }
}

function inferGateScope(gate) {
  if (typeof gate.scope === 'string' && gate.scope.trim()) return gate.scope.trim();
  const cmd = String(gate.command ?? '');
  const prefixMatch = cmd.match(/--prefix\s+([^\s]+)/);
  if (prefixMatch?.[1]) return prefixMatch[1];
  return '.';
}

function computeGateScopeHash(repoRoot, gate) {
  const scope = inferGateScope(gate);
  try {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const status = execFileSync('git', ['status', '--porcelain', '--', scope], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const hasher = crypto.createHash('sha256').update(`${gate.command}\0${head}\0${status}\0`, 'utf8');
    for (const line of status.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const rawPath = line.slice(3).trim();
      const rel = rawPath.includes(' -> ') ? rawPath.split(' -> ').pop().trim() : rawPath;
      const abs = path.resolve(repoRoot, rel.replace(/^"+|"+$/g, ''));
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        hasher.update(rel).update(fs.readFileSync(abs));
      } else {
        hasher.update(`${rel}:DELETED`);
      }
    }
    return hasher.digest('hex');
  } catch {
    return null;
  }
}

function runGateCommand(command, cwd) {
  const args = parseGateCommand(command);
  if (!validateSafety(args)) throw new Error('Bloqueado', { cause: 'unsafe_command' });
  const isWin = process.platform === 'win32';
  const { bin, finalArgs } = isWin ? resolveWinCommand(args[0], args, cwd) : { bin: args[0], finalArgs: args.slice(1) };
  return execFileSync(bin, finalArgs, { cwd, shell: false, timeout: TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: MAX_GATE_BUFFER });
}

function runGateCommandAsync(command, cwd, signal) {
  const args = parseGateCommand(command);
  if (!validateSafety(args)) return Promise.reject(new Error('Bloqueado', { cause: 'unsafe_command' }));
  const isWin = process.platform === 'win32';
  const { bin, finalArgs } = isWin ? resolveWinCommand(args[0], args, cwd) : { bin: args[0], finalArgs: args.slice(1) };
  return new Promise((resolve, reject) => {
    execFile(bin, finalArgs, { cwd, shell: false, timeout: TIMEOUT_MS, encoding: 'utf8', maxBuffer: MAX_GATE_BUFFER, signal }, (err, stdout, stderr) => {
      if (err) {
        const errObj = /** @type {any} */ (err);
        errObj.stdout = stdout;
        errObj.stderr = stderr;
        reject(errObj);
        return;
      }
      resolve(stdout);
    });
  });
}

function reportGateFailure(err, currentIssueId) {
  const errObj = /** @type {any} */ (err);
  const combined = `${errObj.stdout ?? ''}\n${errObj.stderr ?? ''}\n${errObj.message ?? ''}`;
  process.stderr.write(`${combined}\n`);
  const diag = diagnoseParallelIssueBlocker(process.cwd(), combined, currentIssueId);
  if (diag.blockedByParallelIssue) process.stderr.write(`\n${diag.banner}\n`);
  process.exit(1);
}

function formatDurationSec(startedAt) {
  return `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
}

const TEST_SUITE_CMD_RE = /\b(?:npm|pnpm|yarn)\s+(?:--prefix\s+\S+\s+)?(?:run\s+)?test\b|\bnode\s+--test\b|\b(?:pytest|vitest|jest|phpunit|pest)\b|\b(?:go|cargo|mvn|gradle|dotnet|flutter|dart|swift)\s+test\b/i;

function isTestSuiteGate(command) {
  return TEST_SUITE_CMD_RE.test(String(command ?? ''));
}

function loadBaselineFile(repoRoot) {
  const baselinePath = path.join(repoRoot, '.aegis-baseline.json');
  if (!fs.existsSync(baselinePath)) return { baselinePath, entries: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
    return { baselinePath, entries: parsed?.gates && typeof parsed.gates === 'object' ? parsed.gates : {} };
  } catch (err) {
    process.stderr.write(`[WARN] Falha ao ler .aegis-baseline.json: ${err.message}\n`);
    return { baselinePath, entries: {} };
  }
}

function saveBaselineFile(baselinePath, entries) {
  const payload = { schemaVersion: 1, updatedAt: new Date().toISOString(), gates: entries };
  fs.writeFileSync(baselinePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

function countGateFailureLines(err) {
  const combined = `${String(err?.stdout ?? '')}\n${String(err?.stderr ?? '')}`;
  const lines = combined.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return Math.max(1, lines.length);
}

function runBaselineCapture(gates, repoRoot) {
  const baselinePath = path.join(repoRoot, '.aegis-baseline.json');
  const entries = {};
  for (let idx = 0; idx < gates.length; idx++) {
    const gate = gates[idx];
    const label = gate.name || `Gate ${idx + 1}`;
    const cacheKey = `${label}::${gate.command}`;
    if (isTestSuiteGate(gate.command)) continue;
    try {
      runGateCommand(gate.command, repoRoot);
      process.stdout.write(`[audit-verify --baseline] ✔ ${label} (0 violações)\n`);
    } catch (err) {
      const count = countGateFailureLines(err);
      entries[cacheKey] = count;
      process.stdout.write(`[audit-verify --baseline] 📌 ${label}: congelado em ${count} linha(s)\n`);
    }
  }
  saveBaselineFile(baselinePath, entries);
  process.stdout.write(`[audit-verify --baseline] Baseline gravado em ${baselinePath}\n`);
}

function canAcceptByBaseline({ gate, cacheKey, err, baselineEntries }) {
  if (isTestSuiteGate(gate.command)) return { accepted: false, count: 0, limit: 0 };
  const limit = baselineEntries[cacheKey];
  if (typeof limit !== 'number' || limit <= 0) return { accepted: false, count: 0, limit: 0 };
  const count = countGateFailureLines(err);
  return { accepted: count <= limit, count, limit };
}

async function executeParallelGateItem({ item, cwd, controller, activeNames, cacheState, baselineEntries }) {
  const gateStart = Date.now();
  try {
    const out = await runGateCommandAsync(item.gate.command, cwd, controller.signal);
    activeNames.delete(item.label);
    process.stdout.write(`[audit-verify] ✔ ${item.label} (${formatDurationSec(gateStart)})\n`);
    if (item.hash) cacheState.entries[item.cacheKey] = item.hash;
    return out;
  } catch (err) {
    activeNames.delete(item.label);
    const ratchet = canAcceptByBaseline({ gate: item.gate, cacheKey: item.cacheKey, err, baselineEntries });
    if (ratchet.accepted) {
      process.stdout.write(`[audit-verify] ✔ ${item.label} [baseline-ratchet: ${ratchet.count}/${ratchet.limit}] (${formatDurationSec(gateStart)})\n`);
      return '';
    }
    if (!controller.signal.aborted) {
      process.stderr.write(`[audit-verify] ✖ ${item.label} (${formatDurationSec(gateStart)})\n`);
      controller.abort();
    }
    throw err;
  }
}

async function runGatesParallel({ pendingGates, currentIssueId, cacheState, baselineEntries, cwd }) {
  const controller = new AbortController();
  const startedAt = Date.now();
  const activeNames = new Set(pendingGates.map((item) => item.label));
  process.stdout.write(`[audit-verify] ▶ Iniciando ${pendingGates.length} gate(s): ${Array.from(activeNames).join(', ')}\n`);
  const timer = setInterval(() => {
    if (activeNames.size > 0) {
      process.stdout.write(`[audit-verify] ⏳ Aguardando (${formatDurationSec(startedAt)}): ${Array.from(activeNames).join(', ')}\n`);
    }
  }, HEARTBEAT_INTERVAL_MS);
  timer.unref();
  try {
    const outputs = await Promise.all(
      pendingGates.map((item) => executeParallelGateItem({ item, cwd, controller, activeNames, cacheState, baselineEntries }))
    );
    for (const out of outputs) {
      if (out) process.stdout.write(out);
    }
  } catch (err) {
    reportGateFailure(err, currentIssueId);
  } finally {
    clearInterval(timer);
    saveGateCache(cacheState.cachePath, cacheState.entries);
  }
}

function runGatesSerial({ pending, currentIssueId, cacheState, baselineEntries, cwd }) {
  for (const item of pending) {
    const gateStart = Date.now();
    process.stdout.write(`[audit-verify] ▶ ${item.label}\n`);
    try {
      const out = runGateCommand(item.gate.command, cwd);
      process.stdout.write(`[audit-verify] ✔ ${item.label} (${formatDurationSec(gateStart)})\n`);
      if (out) process.stdout.write(out);
      if (item.hash) cacheState.entries[item.cacheKey] = item.hash;
    } catch (err) {
      const ratchet = canAcceptByBaseline({ gate: item.gate, cacheKey: item.cacheKey, err, baselineEntries });
      if (ratchet.accepted) {
        process.stdout.write(`[audit-verify] ✔ ${item.label} [baseline-ratchet: ${ratchet.count}/${ratchet.limit}] (${formatDurationSec(gateStart)})\n`);
        continue;
      }
      process.stderr.write(`[audit-verify] ✖ ${item.label} (${formatDurationSec(gateStart)})\n`);
      saveGateCache(cacheState.cachePath, cacheState.entries);
      reportGateFailure(err, currentIssueId);
    }
  }
  saveGateCache(cacheState.cachePath, cacheState.entries);
}

async function processGates(gates, currentIssueId, options = {}) {
  const parallel = options.parallel !== false;
  const useCache = options.useCache !== false;
  const cwd = options.repoRoot ?? process.cwd();
  const baselineEntries = loadBaselineFile(cwd).entries;
  for (const gate of gates) {
    if (!gate.command) {
      process.stderr.write('Gate sem comando\n');
      process.exit(1);
    }
  }
  const cacheState = useCache ? loadGateCache(cwd) : { cachePath: null, entries: {} };
  const pending = [];
  for (let idx = 0; idx < gates.length; idx++) {
    const gate = gates[idx];
    const label = gate.name || `Gate ${idx + 1}`;
    const cacheKey = `${label}::${gate.command}`;
    const hash = useCache ? computeGateScopeHash(cwd, gate) : null;
    if (useCache && hash && cacheState.entries[cacheKey] === hash) {
      process.stdout.write(`[audit-verify] ✔ ${label} (cached)\n`);
      continue;
    }
    pending.push({ gate, label, cacheKey, hash });
  }
  if (pending.length === 0) return;
  if (!parallel || pending.length === 1) {
    runGatesSerial({ pending, currentIssueId, cacheState, baselineEntries, cwd });
    return;
  }
  await runGatesParallel({ pendingGates: pending, currentIssueId, cacheState, baselineEntries, cwd });
}

function isIgnoredSurfacePath(relPosix) {
  const segments = relPosix.split('/');
  const isMonitoredAgentScript = MONITORED_AGENT_SCRIPTS_RE.test(relPosix);
  return segments.some((seg, idx) => {
    if (isMonitoredAgentScript && idx === 0) return false;
    return SURFACE_IGNORED_DIRS.has(seg);
  });
}

function isMonitoredSurfaceFile(relPosix, rootDir) {
  if (isIgnoredSurfacePath(relPosix)) return false;
  if (MONITORED_AGENT_SCRIPTS_RE.test(relPosix)) {
    return !/\.(test|spec|mcp)\.[^/]+$/i.test(relPosix);
  }
  return isSecuritySurfaceFile(relPosix, rootDir);
}

function shouldDescendSurfaceDir(relPosix, dirName) {
  if (relPosix === '.agents' || relPosix === '.agent') return true;
  return !isIgnoredSurfacePath(relPosix) && !SURFACE_IGNORED_DIRS.has(dirName);
}

function listFilesViaGit(rootDir) {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: MAX_GATE_BUFFER,
    });
    return out ? out.split('\0').filter(Boolean) : [];
  } catch {
    return null;
  }
}

function collectSurfaceFilesFromDir(rootDir, currentDir) {
  if (!fs.existsSync(currentDir)) return [];
  const collected = [];
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const absPath = path.join(currentDir, entry.name);
    const relPosix = path.relative(rootDir, absPath).replace(/\\/g, '/');
    if (entry.isDirectory() && shouldDescendSurfaceDir(relPosix, entry.name)) {
      collected.push(...collectSurfaceFilesFromDir(rootDir, absPath));
    } else if (entry.isFile() && isMonitoredSurfaceFile(relPosix, rootDir)) {
      collected.push(relPosix);
    }
  }
  return collected;
}

function collectSecuritySurfaceFiles(rootDir) {
  const gitFiles = listFilesViaGit(rootDir);
  if (gitFiles !== null) {
    return gitFiles
      .map((rel) => rel.replace(/\\/g, '/'))
      .filter((relPosix) => fs.existsSync(path.join(rootDir, relPosix)) && isMonitoredSurfaceFile(relPosix, rootDir));
  }
  return collectSurfaceFilesFromDir(rootDir, rootDir);
}

function computeSurfaceHash(surfaceFiles) {
  const payload = surfaceFiles.length > 0 ? surfaceFiles.join('\n') : 'empty-surface';
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex').slice(0, SURFACE_HASH_LEN);
}

function validateVaccineArtifact(repoRoot, tmId, rawCell) {
  const token = rawCell.replace(/`/g, '').trim();
  if (!token) return `${tmId}: coluna Vacina Automática vazia (esperado arquivo em rules/, tests/ ou scripts/).`;
  if (token.startsWith('builtin:')) {
    return CORE_TM_IDS.has(tmId) ? null : `${tmId}: builtin:* permitido apenas para TM-CORE-01..05 (recebido '${token}').`;
  }
  const relNorm = token.replace(/\\/g, '/');
  if (relNorm.includes('..') || path.isAbsolute(relNorm) || !ALLOWED_VACCINE_PREFIX_RE.test(relNorm)) {
    return `${tmId}: caminho de vacina inválido '${token}' (esperado relativo em rules/, tests/ ou scripts/).`;
  }
  const absTarget = path.resolve(repoRoot, relNorm);
  const absRoot = path.resolve(repoRoot);
  if (!absTarget.startsWith(`${absRoot}${path.sep}`) || !fs.existsSync(absTarget) || !fs.statSync(absTarget).isFile()) {
    return `${tmId}: arquivo de vacina ausente '${relNorm}'.`;
  }
  const stripped = fs.readFileSync(absTarget, 'utf8').replace(/^\s*(?:#|\/\/).*$/gm, '').trim();
  if (stripped.length < MIN_VACCINE_BYTES || !VACCINE_ASSERT_RE.test(stripped)) {
    return `${tmId}: vacina '${relNorm}' vazia ou sem regra/asserção (esperado rule:/pattern: ou assert/expect).`;
  }
  return null;
}

function validateThreatModelVaccines(repoRoot, tmContent) {
  const errors = [];
  for (const line of tmContent.split(/\r?\n/)) {
    if (!line.trim().startsWith('| TM-')) continue;
    const cols = line.split('|').map((c) => c.trim()).filter(Boolean);
    const tmId = cols[0] ?? '';
    const vaccineCell = cols[4] ?? '';
    const err = validateVaccineArtifact(repoRoot, tmId, vaccineCell);
    if (err) errors.push(err);
  }
  return errors;
}

/**
 * Valida Alarme de Porta Nova (aegis-surface-hash) e Vacina Permanente (TM-* -> regra/teste).
 * @param {string} repoRoot
 * @param {{ sync?: boolean }} [options]
 */
export function verifyThreatSurfaceAndVaccines(repoRoot, options = {}) {
  const tmPath = path.join(repoRoot, 'workspace', 'kb', 'THREAT_MODEL.md');
  if (!fs.existsSync(tmPath)) return { ok: true, skipped: true, surfaceFiles: [], errors: [] };
  const tmContent = fs.readFileSync(tmPath, 'utf8');
  const surfaceFiles = collectSecuritySurfaceFiles(repoRoot).sort();
  const expectedHash = computeSurfaceHash(surfaceFiles);
  const vaccineErrors = validateThreatModelVaccines(repoRoot, tmContent);
  if (vaccineErrors.length > 0) return { ok: false, synced: false, surfaceFiles, expectedHash, errors: vaccineErrors };

  const hashMatch = SURFACE_HASH_RE.exec(tmContent);
  const recordedHash = (hashMatch?.[1] ?? '').toLowerCase();
  if (options.sync) {
    const updated = hashMatch
      ? tmContent.replace(SURFACE_HASH_RE, `<!-- aegis-surface-hash: ${expectedHash} -->`)
      : `<!-- aegis-surface-hash: ${expectedHash} -->\n${tmContent}`;
    fs.writeFileSync(tmPath, updated, 'utf8');
    return { ok: true, synced: true, surfaceFiles, expectedHash, errors: [] };
  }
  const bootstrapValid = recordedHash === 'bootstrap' && surfaceFiles.length === 0;
  if (!bootstrapValid && recordedHash !== expectedHash) {
    return {
      ok: false,
      synced: false,
      surfaceFiles,
      expectedHash,
      errors: [`Alarme de Porta Nova: aegis-surface-hash='${recordedHash.length > 0 ? recordedHash : 'ausente'}' != '${expectedHash}'. Revise THREAT_MODEL.md (mantis-advise) e rode --sync-threat.`],
    };
  }
  return { ok: true, synced: false, surfaceFiles, expectedHash, errors: [] };
}

function runThreatOnlyCli(repoRoot, syncThreat) {
  const threatRes = verifyThreatSurfaceAndVaccines(repoRoot, { sync: syncThreat });
  const stream = threatRes.ok ? process.stdout : process.stderr;
  stream.write(`${JSON.stringify({ event: threatRes.ok ? 'threat_surface_ok' : 'threat_surface_failed', ...threatRes })}\n`);
  if (!threatRes.ok) process.exit(1);
}

const AUTOSYNC_SUBDIRS = ['backend', 'frontend', 'api', 'web', 'server', 'client', 'app', 'mobile'];
const FLUTTER_MANIFEST_RE = /^\s*flutter\s*:/m;
const SIMPLE_MANIFEST_GATES = [
  ['Package.swift', 'Swift Test', 'swift test'],
  ['go.mod', 'Go Test', 'go test ./...'],
  ['Cargo.toml', 'Cargo Test', 'cargo test'],
  ['pom.xml', 'Java Test', 'mvn test'],
];

function detectJsAndPyGates(dirPath, relPrefix, suffix) {
  const gates = [];
  const pkgPath = path.join(dirPath, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (pkg.scripts?.test) {
        const cmd = relPrefix ? `npm --prefix ${relPrefix} test` : 'npm test';
        gates.push({ name: `Automated Test Suite${suffix}`, command: cmd });
      }
    } catch { /* ignore invalid json */ }
  }
  if (fs.existsSync(path.join(dirPath, 'pyproject.toml')) || fs.existsSync(path.join(dirPath, 'requirements.txt'))) {
    const pyCmd = relPrefix ? `pytest ${relPrefix}` : 'pytest';
    gates.push({ name: `Pytest Suite${suffix}`, command: pyCmd });
  }
  return gates;
}

function detectDartAndJvmGates(dirPath, suffix) {
  const gates = [];
  const pubspecPath = path.join(dirPath, 'pubspec.yaml');
  if (fs.existsSync(pubspecPath)) {
    const cleanYaml = fs.readFileSync(pubspecPath, 'utf8').replace(/#.*$/gm, '');
    const isFlutter = FLUTTER_MANIFEST_RE.test(cleanYaml);
    const label = isFlutter ? 'Flutter Test' : 'Dart Test';
    const cmd = isFlutter ? 'flutter test' : 'dart test';
    gates.push({ name: `${label}${suffix}`, command: cmd });
  }
  const hasGradle = fs.existsSync(path.join(dirPath, 'build.gradle.kts')) || fs.existsSync(path.join(dirPath, 'build.gradle'));
  if (!fs.existsSync(path.join(dirPath, 'pom.xml')) && hasGradle) {
    gates.push({ name: `Gradle Test${suffix}`, command: 'gradle test' });
  }
  return gates;
}

function detectManifestGatesInDir(dirPath, relPrefix = '') {
  const suffix = relPrefix ? ` (${relPrefix})` : '';
  const gates = [...detectJsAndPyGates(dirPath, relPrefix, suffix), ...detectDartAndJvmGates(dirPath, suffix)];
  for (const [marker, label, command] of SIMPLE_MANIFEST_GATES) {
    if (fs.existsSync(path.join(dirPath, marker))) gates.push({ name: `${label}${suffix}`, command });
  }
  if (fs.existsSync(dirPath) && fs.readdirSync(dirPath).some((f) => f.endsWith('.csproj') || f.endsWith('.sln'))) {
    gates.push({ name: `Dotnet Test${suffix}`, command: 'dotnet test' });
  }
  return gates;
}

/**
 * Sincronização aditiva de stacks: adiciona gates de linguagens recém-criadas (ex.: monorepo evolutivo) sem sobrescrever gates existentes.
 * @param {string} repoRoot
 * @param {string} configPath
 */
export function syncDetectedStacksToConfig(repoRoot, configPath) {
  if (!fs.existsSync(configPath)) return [];
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  if (config.autoSyncStacks === false) return [];
  const existing = Array.isArray(config.gates) ? config.gates : [];
  const existingCmds = existing.map((g) => (typeof g?.command === 'string' ? g.command.trim() : ''));
  const TOOL_EQUIV = { pytest: /\bpytest\b/, 'npm test': /\b(?:npm|pnpm|yarn|vitest|jest)\b.*\btest\b|\bvitest\b|\bjest\b/, 'gradle test': /\bgradlew?\b.*\btest\b/, 'mvn test': /\bmvnw?\b.*\btest\b/, 'dotnet test': /\bdotnet\s+test\b/, 'flutter test': /\bflutter\s+test\b/, 'dart test': /\bdart\s+test\b/, 'swift test': /\bswift\s+test\b/, 'go test ./...': /\bgo\s+test\b/, 'cargo test': /\bcargo\s+test\b/ };
  const hasEquivalentGate = (cmd) => existingCmds.some((e) => e === cmd || Boolean(TOOL_EQUIV[cmd]?.test(e)));
  const discovered = [...detectManifestGatesInDir(repoRoot, '')];
  for (const sub of AUTOSYNC_SUBDIRS) {
    const subPath = path.join(repoRoot, sub);
    if (fs.existsSync(subPath) && fs.statSync(subPath).isDirectory()) {
      discovered.push(...detectManifestGatesInDir(subPath, sub));
    }
  }
  const added = discovered.filter((g) => !hasEquivalentGate(g.command.trim()));
  if (added.length > 0) {
    config.gates = [...existing, ...added];
    fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  }
  return added;
}

function loadVerifiedConfig(repoRoot) {
  const configPath = path.resolve(repoRoot, 'harness.config.json');
  if (!fs.existsSync(configPath)) process.exit(1);
  const addedGates = syncDetectedStacksToConfig(repoRoot, configPath);
  if (addedGates.length > 0) {
    process.stdout.write(`${JSON.stringify({ event: 'stack_autosync_added', added: addedGates.map((g) => g.command) })}\n`);
  }
  const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  const gates = Array.isArray(config.gates) ? config.gates : [];
  if (gates.length === 0) process.exit(1);
  return { config, gates };
}

function failWithRemediationList(eventName, violations) {
  process.stderr.write(`${JSON.stringify({ event: eventName, count: violations.length })}\n`);
  for (const v of violations) {
    const loc = v.line ? `${v.file}:${v.line}` : v.file;
    const msg = v.message ?? v.reason ?? 'Violação detectada';
    process.stderr.write(`  - ${loc} — ${msg}\n`);
    if (v.remediation && !String(msg).includes('Como corrigir:')) {
      process.stderr.write(`    → Como corrigir: ${v.remediation}\n`);
    }
  }
  process.exit(1);
}

function collectGitTouchedRelPaths(repoRoot) {
  if (!fs.existsSync(path.join(repoRoot, '.git'))) return [];
  try {
    const out = execFileSync('git', ['status', '--porcelain'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], shell: false });
    return out
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*(?:\?\?|[MADRCU?!]{1,2})\s+/, '').trim().replace(/^"+|"+$/g, ''))
      .map((p) => (p.includes(' -> ') ? p.split(' -> ').pop()?.trim() ?? '' : p).replace(/\\/g, '/'))
      .filter(Boolean);
  } catch {
    return [];
  }
}

function runCrossCuttingSensors(repoRoot) {
  const touchedFiles = collectGitTouchedRelPaths(repoRoot);
  return {
    ruleBudget: checkRuleFilesBudget(repoRoot),
    threatRes: verifyThreatSurfaceAndVaccines(repoRoot),
    skillsBudget: checkSkillsFrontmatterBudget(repoRoot),
    livingDocsRes: checkLivingDocsHealth(repoRoot, { touchedFiles }),
    testIntegrityRes: analyzeTestDiffIntegrity({ repoRoot }),
    mcpRes: auditMcpAndGovernanceConfigs(repoRoot, { touchedFiles }),
    hallmarkRes: checkHallmarkUiCompliance(repoRoot),
  };
}

function assertPostGateChecks({ repoRoot, sensors, mutationRes }) {
  if (!sensors.ruleBudget.ok) process.exit(1);
  if (!sensors.threatRes.ok) {
    process.stderr.write(`${JSON.stringify({ event: 'threat_surface_failed', ...sensors.threatRes })}\n`);
    process.exit(1);
  }
  if (!sensors.livingDocsRes.ok) failWithRemediationList('living_docs_failed', sensors.livingDocsRes.violations);
  if (!sensors.testIntegrityRes.ok) failWithRemediationList('test_integrity_failed', sensors.testIntegrityRes.violations);
  if (!sensors.mcpRes.ok) failWithRemediationList('mcp_config_audit_failed', sensors.mcpRes.violations);
  if (!sensors.hallmarkRes.ok) failWithRemediationList('hallmark_ui_failed', sensors.hallmarkRes.violations);
  if (!mutationRes.ok) failWithRemediationList('differential_mutation_failed', mutationRes.violations);

  const allWarnings = [
    ...(sensors.livingDocsRes.warnings ?? []),
    ...(sensors.testIntegrityRes.warnings ?? []),
    ...(sensors.mcpRes.warnings ?? []),
    ...(sensors.hallmarkRes.warnings ?? []),
    ...(mutationRes.warnings ?? []),
  ];
  for (const warn of allWarnings) process.stderr.write(`[WARN] ${warn}\n`);
  if (sensors.skillsBudget.warn === true) process.stderr.write('[WARN] Limite de skills excedido\n');
  recordGateStamp(repoRoot, 'auditVerifyPassedAt', { mcpConfigHashes: sensors.mcpRes.mcpConfigHashes });
}

async function main() {
  const syncThreat = process.argv.includes('--sync-threat');
  const rootIdx = process.argv.indexOf('--root');
  const repoRoot = rootIdx >= 0 && process.argv[rootIdx + 1] ? path.resolve(process.argv[rootIdx + 1]) : process.cwd();
  if (syncThreat || process.argv.includes('--check-threat')) return runThreatOnlyCli(repoRoot, syncThreat);

  const { config, gates } = loadVerifiedConfig(repoRoot);
  if (process.argv.includes('--baseline')) return runBaselineCapture(gates, repoRoot);
  const issueArgIdx = process.argv.indexOf('--issue');
  const issueId = issueArgIdx >= 0 ? String(process.argv[issueArgIdx + 1] ?? '') : '';
  const gateOpts = {
    parallel: !process.argv.includes('--serial') && config.parallelGates !== false,
    useCache: !process.argv.includes('--no-cache') && config.gateCache !== false,
    repoRoot,
  };
  const gatesPromise = processGates(gates, issueId, gateOpts);
  const sensors = runCrossCuttingSensors(repoRoot);
  await gatesPromise;
  const mutationRes = runDifferentialMutationCheck({ repoRoot });
  assertPostGateChecks({ repoRoot, sensors, mutationRes });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
