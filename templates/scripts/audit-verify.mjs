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
import {
  checkRuleFilesBudget,
  checkSkillsFrontmatterBudget,
  diagnoseParallelIssueBlocker,
  isBlastRadiusMetaExempt,
} from './aegis-hook-guard.mjs';
import { discoverWorkspaceDirs } from './aegis-project-topology.mjs';
import { isOptionalModuleEnabled, resolveEnforcementMode } from './aegis-modules.mjs';
import {
  listDirtyRelPaths,
  listPorcelainEntries,
  readGateStamp,
  recordGateStamp,
  resolveGitDir,
  writeJsonAtomic,
} from './aegis-runtime-core.mjs';
import { isSecuritySurfaceFile } from './blast-radius.mjs';
import { runDifferentialMutationCheck } from './aegis-diff-mutator.mjs';
import { checkUiDesignCompliance } from './ui-design-sensor.mjs';
import { checkLivingDocsHealth } from './living-docs-check.mjs';
import { auditMcpAndGovernanceConfigs } from './mcp-config-audit.mjs';
import { analyzeTestDiffIntegrity } from './test-integrity-guard.mjs';
import { recordFrictionEvent } from './aegis-lessons.mjs';
import { runRuntimeHealthProbes } from './runtime-health-probe.mjs';

export { checkLivingDocsHealth, isOptionalModuleEnabled };

const TIMEOUT_MS = 600000;
const SURFACE_HASH_LEN = 16;
const MIN_VACCINE_BYTES = 10;
const FRICTION_SIG_MAX_LEN = 200;
const FRICTION_MSG_MAX_LEN = 400;
const SURFACE_IGNORED_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', 'coverage', 'scratch', 'workspace',
  '.agents', '.agent', '.claude', '.cursor', '.opencode', '.gemini', '__pycache__', '.venv', 'vendor', 'fallback-cache',
]);
const CORE_TM_IDS = new Set(['TM-CORE-01', 'TM-CORE-02', 'TM-CORE-03', 'TM-CORE-04', 'TM-CORE-05']);
const SURFACE_HASH_RE = /<!--\s*aegis-surface-hash:\s*([a-z0-9_-]+)\s*-->/i;
const MONITORED_AGENT_SCRIPTS_RE = /^\.agents?\/scripts(?:\/|$)/;
const MONITORED_GOVERNANCE_DIRS_RE = /^(?:\.opencode\/plugins|\.husky|\.githooks)\/[^/]+/;
const MONITORED_EXACT_SURFACE_FILES = new Set(['.mcp.json', '.claude/settings.json']);
const CONTROLLED_HIDDEN_SURFACE_PARENTS = new Set(['.agents', '.agent', '.claude', '.opencode', '.husky', '.githooks']);
const AEGIS_SOURCE_SURFACE_RE = /^(?:bin\/(?:init-harness|mcp-setup)\.mjs|bin\/lib\/[^/]+\.mjs|templates\/scripts\/[^/]+\.mjs)$/;
const ALLOWED_VACCINE_PREFIX_RE = /^(?:rules|tests|scripts|\.agents?\/scripts)\//;
const VACCINE_ASSERT_RE = /\b(?:assert|expect|rule:|pattern:)/i;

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

function isAegisSourceRepository(rootDir) {
  return fs.existsSync(path.join(rootDir, 'sources.manifest.json')) && fs.existsSync(path.join(rootDir, 'templates', 'AGENTS.template.md'));
}

function isAllowedControlledHiddenPath(relPosix) {
  return MONITORED_AGENT_SCRIPTS_RE.test(relPosix)
    || MONITORED_GOVERNANCE_DIRS_RE.test(relPosix)
    || MONITORED_EXACT_SURFACE_FILES.has(relPosix);
}

function isIgnoredSurfacePath(relPosix) {
  const segments = relPosix.split('/');
  if (segments.includes('fallback-cache')) return true;
  const allowHiddenRoot = isAllowedControlledHiddenPath(relPosix);
  return segments.some((seg, idx) => {
    if (allowHiddenRoot && idx === 0) return false;
    return SURFACE_IGNORED_DIRS.has(seg);
  });
}

function isMonitoredSurfaceFile(relPosix, rootDir, isAegisSource = false) {
  if (isIgnoredSurfacePath(relPosix)) return false;
  if (MONITORED_EXACT_SURFACE_FILES.has(relPosix) || MONITORED_GOVERNANCE_DIRS_RE.test(relPosix)) return true;
  if (MONITORED_AGENT_SCRIPTS_RE.test(relPosix)) {
    return !/\.(test|spec|mcp)\.[^/]+$/i.test(relPosix);
  }
  if (isAegisSource && AEGIS_SOURCE_SURFACE_RE.test(relPosix)) return true;
  return isSecuritySurfaceFile(relPosix, rootDir);
}

function shouldDescendSurfaceDir(relPosix, dirName) {
  if (dirName === 'fallback-cache') return false;
  if (CONTROLLED_HIDDEN_SURFACE_PARENTS.has(relPosix) || relPosix === '.opencode/plugins') return true;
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

function collectSurfaceFilesFromDir(rootDir, currentDir, isAegisSource) {
  if (!fs.existsSync(currentDir)) return [];
  const collected = [];
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const absPath = path.join(currentDir, entry.name);
    const relPosix = path.relative(rootDir, absPath).replace(/\\/g, '/');
    if (entry.isDirectory() && shouldDescendSurfaceDir(relPosix, entry.name)) {
      collected.push(...collectSurfaceFilesFromDir(rootDir, absPath, isAegisSource));
    } else if (entry.isFile() && isMonitoredSurfaceFile(relPosix, rootDir, isAegisSource)) {
      collected.push(relPosix);
    }
  }
  return collected;
}

function collectSecuritySurfaceFiles(rootDir) {
  const isAegisSource = isAegisSourceRepository(rootDir);
  const gitFiles = listFilesViaGit(rootDir);
  if (gitFiles !== null) {
    return gitFiles
      .map((rel) => rel.replace(/\\/g, '/'))
      .filter((relPosix) => fs.existsSync(path.join(rootDir, relPosix)) && isMonitoredSurfaceFile(relPosix, rootDir, isAegisSource));
  }
  return collectSurfaceFilesFromDir(rootDir, rootDir, isAegisSource);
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

function emitRemediationList(eventName, violations, { warnMode = false } = {}) {
  const prefix = warnMode ? '[WARN] [aegis enforcement=warn] ' : '';
  process.stderr.write(`${prefix}${JSON.stringify({ event: eventName, count: violations.length, ...(warnMode ? { enforcement: 'warn' } : {}) })}\n`);
  for (const v of violations) {
    const loc = v.line ? `${v.file}:${v.line}` : v.file;
    const msg = v.message ?? v.reason ?? 'Violação detectada';
    process.stderr.write(`  - ${loc} — ${msg}\n`);
    if (v.remediation && !String(msg).includes('Como corrigir:')) {
      process.stderr.write(`    → Como corrigir: ${v.remediation}\n`);
    }
  }
  if (!warnMode) process.exit(1);
}

function reportRuleBudgetFailure(ruleBudget, warnMode) {
  const violations = (ruleBudget.violations ?? []).map((v) => ({
    file: v.file,
    message: v.message ?? `Arquivo excede orçamento constitucional (${v.size} bytes).`,
  }));
  emitRemediationList('rules_budget_exceeded', violations.length > 0 ? violations : [{ file: 'AGENTS.md', message: ruleBudget.error ?? 'Rule files exceed constitutional budget' }], { warnMode });
}

function collectGitTouchedRelPaths(repoRoot) {
  if (!fs.existsSync(path.join(repoRoot, '.git'))) return [];
  return listDirtyRelPaths(repoRoot);
}

const SKIPPED_SENSOR_RESULT = Object.freeze({ ok: true, skipped: true, violations: [], warnings: [] });
const BLAST_SCOPE_REMEDIATION =
  'Re-execute blast-radius.mjs incluindo este arquivo (--new se for arquivo novo do Refactor) antes do 2º Goldfish, ou remova/adicione ao .gitignore se for artefato temporário.';

function normalizeScopeRelPath(relPath) {
  return String(relPath ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Valida na Onda 0 se todos os arquivos alterados no working tree estão cobertos pelo blast-radius do HEAD atual.
 * Exemplo: checkBlastRadiusScopeAlignment(process.cwd(), ['src/app.mjs'])
 * @param {string} repoRoot
 * @param {string[]} touchedFiles
 */
export function checkBlastRadiusScopeAlignment(repoRoot, touchedFiles) {
  if (!fs.existsSync(path.join(repoRoot, '.git')) || touchedFiles.length === 0) return SKIPPED_SENSOR_RESULT;
  const stamp = readGateStamp(repoRoot);
  const evaluated = stamp?.blastRadiusEvaluation?.evaluatedFiles;
  if (!Array.isArray(evaluated) || evaluated.length === 0) return SKIPPED_SENSOR_RESULT;
  const allowedSet = new Set(evaluated.map(normalizeScopeRelPath));
  const violations = touchedFiles
    .map(normalizeScopeRelPath)
    .filter((rel) => rel && !/^scratch\//.test(rel) && !isBlastRadiusMetaExempt(rel) && !allowedSet.has(rel))
    .map((rel) => ({
      file: rel,
      message: `Arquivo "${rel}" fora do escopo avaliado no blast-radius do HEAD atual.`,
      remediation: BLAST_SCOPE_REMEDIATION,
    }));
  return { ok: violations.length === 0, skipped: false, violations, warnings: [] };
}

function runCrossCuttingSensors(repoRoot, config = {}) {
  const touchedFiles = collectGitTouchedRelPaths(repoRoot);
  return {
    ruleBudget: checkRuleFilesBudget(repoRoot),
    threatRes: verifyThreatSurfaceAndVaccines(repoRoot),
    blastScopeRes: checkBlastRadiusScopeAlignment(repoRoot, touchedFiles),
    skillsBudget: checkSkillsFrontmatterBudget(repoRoot),
    livingDocsRes: isOptionalModuleEnabled(config, 'livingDocs')
      ? checkLivingDocsHealth(repoRoot, { touchedFiles })
      : SKIPPED_SENSOR_RESULT,
    testIntegrityRes: analyzeTestDiffIntegrity({ repoRoot }),
    mcpRes: auditMcpAndGovernanceConfigs(repoRoot, { touchedFiles }),
    uiDesignRes: isOptionalModuleEnabled(config, 'uiDesign')
      ? checkUiDesignCompliance(repoRoot)
      : SKIPPED_SENSOR_RESULT,
  };
}

function assertWave0Sensors(sensors, { warnMode = false } = {}) {
  let warnCount = 0;
  if (!sensors.ruleBudget.ok) {
    reportRuleBudgetFailure(sensors.ruleBudget, warnMode);
    warnCount += 1;
  }
  if (!sensors.threatRes.ok) {
    const prefix = warnMode ? '[WARN] [aegis enforcement=warn] ' : '';
    process.stderr.write(`${prefix}${JSON.stringify({ event: 'threat_surface_failed', ...sensors.threatRes })}\n`);
    if (!warnMode) process.exit(1);
    warnCount += 1;
  }
  const listChecks = [
    ['blast_radius_scope_drift', sensors.blastScopeRes],
    ['living_docs_failed', sensors.livingDocsRes],
    ['test_integrity_failed', sensors.testIntegrityRes],
    ['mcp_config_audit_failed', sensors.mcpRes],
    ['ui_design_failed', sensors.uiDesignRes],
  ];
  for (const [eventName, res] of listChecks) {
    if (!res.ok) {
      emitRemediationList(String(eventName), res.violations, { warnMode });
      warnCount += 1;
    }
  }
  return warnCount;
}

function buildProbeFailureViolations(probeRes) {
  if (probeRes.securityViolation) {
    return (probeRes.violations ?? []).map((msg) => ({
      file: 'harness.config.json',
      message: String(msg),
      remediation: 'Use apenas URLs loopback (127.0.0.1/localhost/::1) e comandos sem metacaracteres ou flags eval (-e/--eval/-c/-p).',
    }));
  }
  const failed = (probeRes.results ?? []).filter((r) => !r.ok).map((r) => ({
    file: 'harness.config.json',
    message: `Probe ${r.url} falhou (HTTP ${r.status}, esperado ${r.expectedStatus}): ${r.error ?? 'erro desconhecido'}`,
    remediation: probeRes.stderr ? `Stderr do servidor: ${probeRes.stderr.slice(0, 300)}` : 'Verifique se o servidor inicia na porta esperada e responde HTTP 200.',
  }));
  return failed.length > 0 ? failed : [{ file: 'harness.config.json', message: 'Runtime health probe falhou.' }];
}

function assertPostGateChecks({ repoRoot, sensors, mutationRes, probeRes = SKIPPED_SENSOR_RESULT, perfWarnings = [], warnMode = false, warnCount = 0 }) {
  let totalWarnDeviations = warnCount;
  if (!mutationRes.ok) {
    emitRemediationList('differential_mutation_failed', mutationRes.violations, { warnMode });
    totalWarnDeviations += 1;
  }
  if (!probeRes.ok) {
    const isSecViolation = probeRes.securityViolation === true;
    const eventName = isSecViolation ? 'runtime_health_probe_security_violation' : 'runtime_health_probe_failed';
    emitRemediationList(eventName, buildProbeFailureViolations(probeRes), { warnMode: isSecViolation ? false : warnMode });
    totalWarnDeviations += 1;
  }

  const allWarnings = [
    ...(sensors.livingDocsRes.warnings ?? []),
    ...(sensors.testIntegrityRes.warnings ?? []),
    ...(sensors.mcpRes.warnings ?? []),
    ...(sensors.uiDesignRes.warnings ?? []),
    ...(mutationRes.warnings ?? []),
    ...perfWarnings,
  ];
  for (const warn of allWarnings) process.stderr.write(`[WARN] ${warn}\n`);
  if (sensors.skillsBudget.warn === true) process.stderr.write('[WARN] Limite de skills excedido\n');
  if (warnMode && totalWarnDeviations > 0) {
    process.stderr.write(`[WARN] [aegis enforcement=warn] ${totalWarnDeviations} desvio(s) reportado(s) sem bloquear (exit 0). Carimbo auditVerifyPassedAt não gravado.\n`);
    return { stampRecorded: false };
  }
  recordGateStamp(repoRoot, 'auditVerifyPassedAt', { mcpConfigHashes: sensors.mcpRes.mcpConfigHashes });
  return { stampRecorded: true };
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
  const mutationRes = isOptionalModuleEnabled(config, 'mutation')
    ? runDifferentialMutationCheck({ repoRoot })
    : SKIPPED_SENSOR_RESULT;
  const probeRes = config?.healthProbes
    ? await runRuntimeHealthProbes(repoRoot, config)
    : SKIPPED_SENSOR_RESULT;
  const { stampRecorded } = assertPostGateChecks({
    repoRoot, sensors, mutationRes, probeRes, perfWarnings, warnMode, warnCount: wave0Warns + warnFailures,
  });
  await maybePrepareReviewDossier({ argv: process.argv, repoRoot, stampRecorded, gates });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
