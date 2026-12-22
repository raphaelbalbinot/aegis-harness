// @ts-check
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { MAX_GATE_BUFFER } from './aegis-gate-runner.mjs';
import {
  checkRuleFilesBudget,
  checkSkillsFrontmatterBudget,
  isBlastRadiusMetaExempt,
} from './aegis-hook-guard.mjs';
import { isOptionalModuleEnabled } from './aegis-modules.mjs';
import { listDirtyRelPaths, readGateStamp, recordGateStamp } from './aegis-runtime-core.mjs';
import { isSecuritySurfaceFile } from './blast-radius.mjs';
import { runDifferentialMutationCheck } from './aegis-diff-mutator.mjs';
import { checkUiDesignCompliance } from './ui-design-sensor.mjs';
import { checkLivingDocsHealth } from './living-docs-check.mjs';
import { auditMcpAndGovernanceConfigs } from './mcp-config-audit.mjs';
import { analyzeTestDiffIntegrity } from './test-integrity-guard.mjs';
import { runRuntimeHealthProbes } from './runtime-health-probe.mjs';

export { checkLivingDocsHealth, isOptionalModuleEnabled };

const SURFACE_HASH_LEN = 16;
const MIN_VACCINE_BYTES = 10;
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

export const SKIPPED_SENSOR_RESULT = Object.freeze({ ok: true, skipped: true, violations: [], warnings: [] });
const BLAST_SCOPE_REMEDIATION =
  'Re-execute blast-radius.mjs incluindo este arquivo (--new se for arquivo novo do Refactor) antes do 2º Goldfish, ou remova/adicione ao .gitignore se for artefato temporário.';

function isAegisSourceRepository(rootDir) {
  return fs.existsSync(path.join(rootDir, 'sources.manifest.json'))
    && fs.existsSync(path.join(rootDir, 'templates', 'AGENTS.template.md'));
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
      shell: false,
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
    const err = validateVaccineArtifact(repoRoot, cols[0] ?? '', cols[4] ?? '');
    if (err) errors.push(err);
  }
  return errors;
}

function writeSyncedThreatHash(tmPath, tmContent, expectedHash) {
  const hasTag = SURFACE_HASH_RE.test(tmContent);
  const updated = hasTag
    ? tmContent.replace(SURFACE_HASH_RE, `<!-- aegis-surface-hash: ${expectedHash} -->`)
    : `<!-- aegis-surface-hash: ${expectedHash} -->\n${tmContent}`;
  fs.writeFileSync(tmPath, updated, 'utf8');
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

  if (options.sync) {
    writeSyncedThreatHash(tmPath, tmContent, expectedHash);
    return { ok: true, synced: true, surfaceFiles, expectedHash, errors: [] };
  }
  const recordedHash = (SURFACE_HASH_RE.exec(tmContent)?.[1] ?? '').toLowerCase();
  const bootstrapValid = recordedHash === 'bootstrap' && surfaceFiles.length === 0;
  if (!bootstrapValid && recordedHash !== expectedHash) {
    const shown = recordedHash.length > 0 ? recordedHash : 'ausente';
    return {
      ok: false, synced: false, surfaceFiles, expectedHash,
      errors: [`Alarme de Porta Nova: aegis-surface-hash='${shown}' != '${expectedHash}'. Revise THREAT_MODEL.md (mantis-advise) e rode --sync-threat.`],
    };
  }
  return { ok: true, synced: false, surfaceFiles, expectedHash, errors: [] };
}

/**
 * Executa verificação CLI isolada de superfície de ameaça (--check-threat / --sync-threat).
 * @param {string} repoRoot
 * @param {boolean} syncThreat
 */
export function runThreatOnlyCli(repoRoot, syncThreat) {
  const threatRes = verifyThreatSurfaceAndVaccines(repoRoot, { sync: syncThreat });
  const stream = threatRes.ok ? process.stdout : process.stderr;
  stream.write(`${JSON.stringify({ event: threatRes.ok ? 'threat_surface_ok' : 'threat_surface_failed', ...threatRes })}\n`);
  if (!threatRes.ok) process.exit(1);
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
  const fallback = [{ file: 'AGENTS.md', message: ruleBudget.error ?? 'Rule files exceed constitutional budget' }];
  emitRemediationList('rules_budget_exceeded', violations.length > 0 ? violations : fallback, { warnMode });
}

function collectGitTouchedRelPaths(repoRoot) {
  if (!fs.existsSync(path.join(repoRoot, '.git'))) return [];
  return listDirtyRelPaths(repoRoot);
}

function normalizeScopeRelPath(relPath) {
  return String(relPath ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Valida na Onda 0 se todos os arquivos alterados no working tree estão cobertos pelo blast-radius do HEAD atual.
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

/**
 * Executa todos os sensores transversais da Onda 0.
 * @param {string} repoRoot
 * @param {Record<string, any>} [config]
 */
export function runCrossCuttingSensors(repoRoot, config = {}) {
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

/**
 * Valida resultados dos sensores da Onda 0, encerrando com exit(1) fora de warnMode.
 * @param {ReturnType<typeof runCrossCuttingSensors>} sensors
 * @param {{ warnMode?: boolean }} [options]
 */
export function assertWave0Sensors(sensors, { warnMode = false } = {}) {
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

/**
 * Executa sensores pós-gate (mutação diferencial e runtime health probes).
 * @param {string} repoRoot
 * @param {Record<string, any>} config
 */
export async function runPostGateSensors(repoRoot, config) {
  const mutationRes = isOptionalModuleEnabled(config, 'mutation')
    ? runDifferentialMutationCheck({ repoRoot })
    : SKIPPED_SENSOR_RESULT;
  const probeRes = config?.healthProbes
    ? await runRuntimeHealthProbes(repoRoot, config)
    : SKIPPED_SENSOR_RESULT;
  return { mutationRes, probeRes };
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

function collectSensorWarnings(sensors, mutationRes, perfWarnings) {
  return [
    ...(sensors.livingDocsRes.warnings ?? []),
    ...(sensors.testIntegrityRes.warnings ?? []),
    ...(sensors.mcpRes.warnings ?? []),
    ...(sensors.uiDesignRes.warnings ?? []),
    ...(mutationRes.warnings ?? []),
    ...perfWarnings,
  ];
}

/**
 * Valida sensores pós-gate, emite warnings e grava o carimbo auditVerifyPassedAt.
 * @param {{ repoRoot: string, sensors: any, mutationRes: any, probeRes?: any, perfWarnings?: string[], warnMode?: boolean, warnCount?: number }} params
 */
export function assertPostGateChecks({ repoRoot, sensors, mutationRes, probeRes = SKIPPED_SENSOR_RESULT, perfWarnings = [], warnMode = false, warnCount = 0 }) {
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
  for (const warn of collectSensorWarnings(sensors, mutationRes, perfWarnings)) {
    process.stderr.write(`[WARN] ${warn}\n`);
  }
  if (sensors.skillsBudget.warn === true) process.stderr.write('[WARN] Limite de skills excedido\n');
  if (warnMode && totalWarnDeviations > 0) {
    process.stderr.write(`[WARN] [aegis enforcement=warn] ${totalWarnDeviations} desvio(s) reportado(s) sem bloquear (exit 0). Carimbo auditVerifyPassedAt não gravado.\n`);
    return { stampRecorded: false };
  }
  recordGateStamp(repoRoot, 'auditVerifyPassedAt', { mcpConfigHashes: sensors.mcpRes.mcpConfigHashes });
  return { stampRecorded: true };
}
