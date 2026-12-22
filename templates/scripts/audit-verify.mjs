#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  MAX_GATE_BUFFER,
  isTestSuiteGate,
  partitionGateWaves,
  resolveValidatedGateSpec,
  runWaveParallel,
  runWaveSerial,
} from './aegis-gate-runner.mjs';
import { diagnoseParallelIssueBlocker } from './aegis-hook-guard.mjs';
import { discoverWorkspaceDirs } from './aegis-project-topology.mjs';
import { resolveEnforcementMode } from './aegis-modules.mjs';
import {
  listDirtyRelPaths,
  listPorcelainEntries,
  resolveGitDir,
  writeJsonAtomic,
} from './aegis-runtime-core.mjs';
import { recordFrictionEvent } from './aegis-lessons.mjs';
import {
  assertPostGateChecks,
  assertWave0Sensors,
  checkBlastRadiusScopeAlignment,
  checkLivingDocsHealth,
  isOptionalModuleEnabled,
  runCrossCuttingSensors,
  runPostGateSensors,
  runThreatOnlyCli,
  verifyThreatSurfaceAndVaccines,
} from './audit-sensors.mjs';

export {
  checkBlastRadiusScopeAlignment,
  checkLivingDocsHealth,
  isOptionalModuleEnabled,
  verifyThreatSurfaceAndVaccines,
};

const TIMEOUT_MS = 600000;
const FRICTION_SIG_MAX_LEN = 200;
const FRICTION_MSG_MAX_LEN = 400;

function resolveGitCachePath(repoRoot) {
  try {
    return path.join(resolveGitDir(repoRoot), 'aegis-gate-cache.json');
  } catch {
    return null;
  }
}

function loadGateCache(repoRoot) {
  const cachePath = resolveGitCachePath(repoRoot);
  if (!cachePath || !fs.existsSync(cachePath)) return { cachePath, entries: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8').replace(/^\uFEFF/, ''));
    return { cachePath, entries: parsed && typeof parsed === 'object' ? parsed : {} };
  } catch {
    return { cachePath, entries: {} };
  }
}

function saveGateCache(cachePath, entries) {
  if (!cachePath) return;
  try {
    writeJsonAtomic(cachePath, entries);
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
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], shell: false }).trim();
    const entries = listPorcelainEntries(repoRoot, scope === '.' ? {} : { pathspecs: [scope] });
    const statusKey = entries.map((e) => `${e.statusXY}:${e.origPath ?? ''}->${e.path}`).join('\0');
    const hasher = crypto.createHash('sha256').update(`${gate.command}\0${head}\0${statusKey}\0`, 'utf8');
    for (const entry of entries) {
      const abs = path.resolve(repoRoot, entry.path);
      if (!entry.statusXY.includes('D') && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        hasher.update(entry.path).update(fs.readFileSync(abs));
      } else {
        hasher.update(`${entry.path}:DELETED`);
      }
    }
    return hasher.digest('hex');
  } catch {
    return null;
  }
}

function runGateCommand(command, cwd) {
  const { bin, finalArgs } = resolveValidatedGateSpec(command, cwd);
  return execFileSync(bin, finalArgs, { cwd, shell: false, timeout: TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: MAX_GATE_BUFFER });
}

function recordGateFrictionSafe({ cwd, issueId, errObj, combined }) {
  try {
    const files = listDirtyRelPaths(cwd);
    const gate = String(errObj?.gateName ?? errObj?.gate ?? 'audit-verify');
    recordFrictionEvent(cwd, {
      issueId: String(issueId ?? ''),
      files,
      phase: gate,
      signature: String(errObj?.message ?? combined).split(/\r?\n/)[0].slice(0, FRICTION_SIG_MAX_LEN),
      message: combined.slice(0, FRICTION_MSG_MAX_LEN),
    });
  } catch (frictionErr) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'friction_record_skipped', error: String(frictionErr) })}\n`);
    }
  }
}

function reportGateFailure(err, currentIssueId, { cwd = process.cwd(), warnMode = false } = {}) {
  const errObj = /** @type {any} */ (err);
  const combined = `${errObj.stdout ?? ''}\n${errObj.stderr ?? ''}\n${errObj.message ?? ''}`;
  recordGateFrictionSafe({ cwd, issueId: currentIssueId, errObj, combined });
  const isUnsafeCommand = errObj?.cause === 'unsafe_command';
  if (warnMode && !isUnsafeCommand) {
    process.stderr.write(`[WARN] [aegis enforcement=warn] Gate falhou sem bloquear:\n${combined}\n`);
    return;
  }
  process.stderr.write(`${combined}\n`);
  const diag = diagnoseParallelIssueBlocker(cwd, combined, currentIssueId);
  if (diag.blockedByParallelIssue) process.stderr.write(`\n${diag.banner}\n`);
  process.exit(1);
}

function formatDurationSec(startedAt) {
  return `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
}

function loadBaselineFile(repoRoot) {
  const baselinePath = path.join(repoRoot, '.aegis-baseline.json');
  if (!fs.existsSync(baselinePath)) return { baselinePath, entries: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(baselinePath, 'utf8').replace(/^\uFEFF/, ''));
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

function collectPendingGates({ gates, cwd, useCache, cacheEntries, forceFullTests = false }) {
  const pending = [];
  for (let idx = 0; idx < gates.length; idx++) {
    const gate = gates[idx];
    if (!gate.command) {
      process.stderr.write('Gate sem comando\n');
      process.exit(1);
    }
    const label = gate.name || `Gate ${idx + 1}`;
    const cacheKey = `${label}::${gate.command}`;
    const cacheAllowed = useCache && !(forceFullTests && isTestSuiteGate(gate.command));
    const hash = cacheAllowed ? computeGateScopeHash(cwd, gate) : null;
    const isCacheHit = Boolean(hash && typeof cacheEntries[cacheKey] === 'string' && cacheEntries[cacheKey] === hash);
    if (isCacheHit) {
      process.stdout.write(`[audit-verify] ✔ ${label} (cached)\n`);
      continue;
    }
    pending.push({ gate, label, cacheKey, hash });
  }
  return pending;
}

async function executePartitionedWaves(pending, shared, { parallel, testWaveEnv }) {
  const { staticWave, testWave } = partitionGateWaves(pending);
  const perfWarnings = [];
  if (staticWave.length > 0) {
    const runner = parallel && staticWave.length > 1 ? runWaveParallel : runWaveSerial;
    perfWarnings.push(...await runner({ ...shared, waveGates: staticWave, waveLabel: 'Onda 1 (estáticos)' }));
  }
  if (testWave.length > 0) {
    perfWarnings.push(...await runWaveSerial({ ...shared, waveGates: testWave, waveLabel: 'Onda 2 (testes)', env: testWaveEnv }));
  }
  return perfWarnings;
}

function buildTestWaveEnv({ forceFullTests, compactFail }) {
  /** @type {Record<string, string>} */
  const env = {};
  if (forceFullTests) env.AEGIS_TEST_FULL = '1';
  if (compactFail) env.AEGIS_COMPACT_FAIL = '1';
  return Object.keys(env).length > 0 ? env : undefined;
}

async function processGates(gates, currentIssueId, options = {}) {
  const parallel = options.parallel !== false;
  const useCache = options.useCache !== false;
  const warnMode = options.warnMode === true;
  const forceFullTests = options.forceFullTests === true;
  const compactFail = options.compactFail === true;
  const cwd = options.repoRoot ?? process.cwd();
  const config = options.config ?? {};
  const baselineEntries = loadBaselineFile(cwd).entries;
  const cacheState = loadGateCache(cwd);
  const pending = collectPendingGates({ gates, cwd, useCache, cacheEntries: cacheState.entries, forceFullTests });
  if (pending.length === 0) return { perfWarnings: [], warnFailures: 0 };

  let warnFailures = 0;
  const shared = {
    cacheState, cwd, config, warnMode, saveCache: saveGateCache,
    canAcceptByBaseline: (p) => canAcceptByBaseline({ ...p, baselineEntries }),
    onFailure: (err) => {
      if (warnMode && err?.cause !== 'unsafe_command') warnFailures += 1;
      reportGateFailure(err, currentIssueId, { cwd, warnMode });
    },
  };
  const testWaveEnv = buildTestWaveEnv({ forceFullTests, compactFail });
  const perfWarnings = await executePartitionedWaves(pending, shared, { parallel, testWaveEnv });
  return { perfWarnings, warnFailures };
}

const AUTOSYNC_SUBDIRS = ['backend', 'frontend', 'api', 'web', 'server', 'client', 'app', 'mobile'];
const FLUTTER_MANIFEST_RE = /^\s*flutter\s*:/m;
const SIMPLE_MANIFEST_GATES = [
  ['Package.swift', 'Swift Test', 'swift test'],
  ['go.mod', 'Go Test', 'go test ./...'],
  ['Cargo.toml', 'Cargo Test', 'cargo test'],
  ['pom.xml', 'Java Test', 'mvn test'],
];
const AUTOSYNC_TOOL_EQUIV = {
  pytest: /\bpytest\b/,
  'npm test': /\b(?:npm|pnpm|yarn|vitest|jest)\b.*\btest\b|\bvitest\b|\bjest\b/,
  'gradle test': /\bgradlew?\b.*\btest\b/,
  'mvn test': /\bmvnw?\b.*\btest\b/,
  'dotnet test': /\bdotnet\s+test\b/,
  'flutter test': /\bflutter\s+test\b/,
  'dart test': /\bdart\s+test\b/,
  'swift test': /\bswift\s+test\b/,
  'go test ./...': /\bgo\s+test\b/,
  'cargo test': /\bcargo\s+test\b/,
  'vendor/bin/phpunit': /\b(?:phpunit|pest|composer\s+test)\b/,
};

function detectJsAndPyGates(dirPath, relPrefix, suffix) {
  const gates = [];
  const pkgPath = path.join(dirPath, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8').replace(/^\uFEFF/, ''));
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
  if (fs.existsSync(path.join(dirPath, 'phpunit.xml')) || fs.existsSync(path.join(dirPath, 'phpunit.xml.dist'))) {
    const phpCmd = relPrefix ? `vendor/bin/phpunit -c ${relPrefix}` : 'vendor/bin/phpunit';
    gates.push({ name: `PHPUnit Suite${suffix}`, command: phpCmd });
  }
  if (fs.existsSync(dirPath) && fs.readdirSync(dirPath).some((f) => f.endsWith('.csproj') || f.endsWith('.sln'))) {
    gates.push({ name: `Dotnet Test${suffix}`, command: relPrefix ? `dotnet test ${relPrefix}` : 'dotnet test' });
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
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
  if (config.autoSyncStacks === false) return [];
  const existing = Array.isArray(config.gates) ? config.gates : [];
  const existingCmds = existing.map((g) => (typeof g?.command === 'string' ? g.command.trim() : ''));
  const hasEquivalentGate = (cmd) => existingCmds.some((e) => e === cmd || e.startsWith(`${cmd} `) || Boolean(AUTOSYNC_TOOL_EQUIV[cmd]?.test(e)));
  const discovered = [...detectManifestGatesInDir(repoRoot, '')];
  for (const relSub of discoverWorkspaceDirs(repoRoot, { includeContainers: true, extraSubdirs: AUTOSYNC_SUBDIRS })) {
    discovered.push(...detectManifestGatesInDir(path.join(repoRoot, relSub), relSub));
  }
  const seenCmds = new Set(existingCmds);
  const added = discovered.filter((g) => {
    const cmd = g.command.trim();
    if (seenCmds.has(cmd) || hasEquivalentGate(cmd)) return false;
    seenCmds.add(cmd);
    return true;
  });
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
  const config = JSON.parse(fs.readFileSync(configPath, 'utf-8').replace(/^\uFEFF/, ''));
  const gates = Array.isArray(config.gates) ? config.gates : [];
  if (gates.length === 0) process.exit(1);
  return { config, gates };
}

function readCliFlagValue(argv, flagName) {
  const idx = argv.indexOf(flagName);
  if (idx < 0) return '';
  const next = argv[idx + 1];
  if (!next || next.startsWith('-')) return '';
  return String(next);
}

function hasCleanCodeScanGate(gates) {
  return Array.isArray(gates) && gates.some((g) => /scan-clean-code\.mjs/.test(String(g?.command ?? '')));
}

async function maybePrepareReviewDossier({ argv, repoRoot, stampRecorded, gates = [] }) {
  if (!argv.includes('--prepare-review') || !stampRecorded) return;
  const { generateReviewDossierAsync } = await import('./review.mjs');
  await generateReviewDossierAsync({
    issueId: readCliFlagValue(argv, '--issue') || undefined,
    planPath: readCliFlagValue(argv, '--plan') || undefined,
    files: readCliFlagValue(argv, '--files') || undefined,
    context: readCliFlagValue(argv, '--context') || undefined,
    rootDir: repoRoot,
    skipCleanCodeScan: hasCleanCodeScanGate(gates),
  });
  process.stdout.write('[audit-verify] ✔ Dossiê Goldfish preparado em scratch/review_prompt.md (--prepare-review)\n');
}

async function main() {
  const syncThreat = process.argv.includes('--sync-threat');
  const rootVal = readCliFlagValue(process.argv, '--root');
  const repoRoot = rootVal ? path.resolve(rootVal) : process.cwd();
  if (syncThreat || process.argv.includes('--check-threat')) return runThreatOnlyCli(repoRoot, syncThreat);

  const { config, gates } = loadVerifiedConfig(repoRoot);
  if (process.argv.includes('--baseline')) return runBaselineCapture(gates, repoRoot);

  const warnMode = resolveEnforcementMode(config) === 'warn';
  const sensors = runCrossCuttingSensors(repoRoot, config);
  const wave0Warns = assertWave0Sensors(sensors, { warnMode });

  const issueId = readCliFlagValue(process.argv, '--issue');
  const forceFullTests = process.argv.includes('--full') || process.env.CI === 'true' || process.env.AEGIS_TEST_FULL === '1';
  const compactFail = process.argv.includes('--compact-fail') || process.env.AEGIS_COMPACT_FAIL === '1';
  const gateOpts = {
    parallel: !process.argv.includes('--serial') && config.parallelGates !== false,
    useCache: !process.argv.includes('--no-cache') && config.gateCache !== false,
    forceFullTests,
    compactFail,
    warnMode,
    repoRoot,
    config,
  };
  const { perfWarnings, warnFailures } = await processGates(gates, issueId, gateOpts);
  const { mutationRes, probeRes } = await runPostGateSensors(repoRoot, config);
  const { stampRecorded } = assertPostGateChecks({
    repoRoot, sensors, mutationRes, probeRes, perfWarnings, warnMode, warnCount: wave0Warns + warnFailures,
  });
  await maybePrepareReviewDossier({ argv: process.argv, repoRoot, stampRecorded, gates });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
