#!/usr/bin/env node
// @ts-check
/**
 * templates/scripts/aegis-doctor.mjs — Diagnóstico Instantâneo em 1 Tela (`aegis doctor` / `status`)
 *
 * Motor autocontido (zero imports de `bin/`) que inspeciona hooks Git/Husky, validade dos carimbos
 * (`.git/aegis-gate-stamp.json`), IDE/host detectado, módulos opt-in (`aegis-modules.mjs`),
 * modo de enforcement (`warn`/`enforce`), orçamento de regras (`< 22 KB`) e retorna o comando
 * exato de remediação para cada bloqueio ativo.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_ENFORCEMENT_MODE,
  isOptionalModuleEnabled,
  readEnforcementMode,
  resolveEnforcementMode,
} from './aegis-modules.mjs';
import {
  inspectBaselineStatus,
  readActiveWarnOverride,
  readOnboardingState,
} from './aegis-overrides.mjs';
import { MAX_RULE_FILE_BYTES, MAX_SINGLE_RULE_FILE_BYTES, checkRuleFilesBudget } from './aegis-hook-guard.mjs';
import {
  computeWorkspaceBlobMap,
  listDirtyRelPaths,
  readGateStamp,
  readHeadShaOrUnborn,
  readJsonSafe,
  resolveGitDirs,
  resolveRepoRoot,
} from './aegis-runtime-core.mjs';

const BYTES_PER_KB = 1024;
const SHORT_SHA_LEN = 8;

const IDE_HOST_MARKERS = [
  ['claude', ['.claude', 'CLAUDE.md'], 'CLAUDE_CODE'],
  ['opencode', ['.opencode', 'opencode.json'], 'OPENCODE'],
  ['antigravity', ['.gemini', '.agents', '.agent'], ''],
  ['codex', [], 'CODEX_CLI'],
];

function isExistingDir(absPath) {
  try {
    return fs.existsSync(absPath) && fs.statSync(absPath).isDirectory();
  } catch {
    return false;
  }
}

function resolveAgentDir(repoRoot) {
  if (isExistingDir(path.join(repoRoot, '.agents'))) return '.agents';
  if (isExistingDir(path.join(repoRoot, '.agent'))) return '.agent';
  return '.agents';
}

function resolveScriptsPrefix(repoRoot) {
  const candidates = ['.agents/scripts', '.agent/scripts', 'templates/scripts'];
  for (const rel of candidates) {
    if (fs.existsSync(path.join(repoRoot, rel, 'audit-verify.mjs'))) return rel;
  }
  return `${resolveAgentDir(repoRoot)}/scripts`;
}

function inspectHarnessConfig(repoRoot) {
  const cfgPath = path.join(repoRoot, 'harness.config.json');
  if (!fs.existsSync(cfgPath)) {
    return {
      found: false,
      parseError: false,
      raw: null,
      version: '',
      language: '',
      agentHost: '',
      enforcement: DEFAULT_ENFORCEMENT_MODE,
    };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, ''));
    const validObj = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    if (!validObj) {
      return { found: true, parseError: true, raw: null, version: '', language: '', agentHost: '', enforcement: DEFAULT_ENFORCEMENT_MODE };
    }
    return {
      found: true,
      parseError: false,
      raw: validObj,
      version: String(validObj.version ?? ''),
      language: String(validObj.language ?? ''),
      agentHost: String(validObj.agentHost ?? ''),
      enforcement: resolveEnforcementMode(validObj),
    };
  } catch {
    return { found: true, parseError: true, raw: null, version: '', language: '', agentHost: '', enforcement: DEFAULT_ENFORCEMENT_MODE };
  }
}

function inspectIdeHost(repoRoot, configuredHost, env = process.env) {
  let detectedHost = 'unknown';
  for (const [hostName, markers, envVar] of IDE_HOST_MARKERS) {
    const hasMarker = markers.some((rel) => fs.existsSync(path.join(repoRoot, rel)));
    const hasEnv = Boolean(envVar && env[String(envVar)]);
    if (hasMarker || hasEnv) {
      detectedHost = String(hostName);
      break;
    }
  }
  const agentDir = resolveAgentDir(repoRoot);
  return {
    configuredHost: configuredHost || 'auto',
    detectedHost,
    hooks: {
      antigravity: fs.existsSync(path.join(repoRoot, agentDir, 'hooks.json')),
      claude: fs.existsSync(path.join(repoRoot, '.claude', 'settings.json')),
      opencode: isExistingDir(path.join(repoRoot, '.opencode', 'plugins')),
    },
  };
}

function readGitConfigValue(repoRoot, key) {
  try {
    return execFileSync('git', ['config', '--get', key], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
    }).trim();
  } catch {
    return '';
  }
}

function normalizeComparePath(absPath) {
  const resolved = path.resolve(absPath).replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function hookContainsMarker(hookPath, marker) {
  if (!fs.existsSync(hookPath)) return false;
  try {
    return fs.readFileSync(hookPath, 'utf8').includes(marker);
  } catch {
    return false;
  }
}

function inspectGitHooks(repoRoot) {
  let gitDirs;
  try {
    gitDirs = resolveGitDirs(repoRoot);
  } catch {
    return { isGitRepo: false, hooksDir: '', isHusky: false, preCommitInstalled: false, postCommitInstalled: false, gitDirs: null };
  }
  const customHooksPath = readGitConfigValue(repoRoot, 'core.hooksPath');
  let hooksDir = path.join(gitDirs.commonGitDir, 'hooks');
  let isHusky = false;
  if (customHooksPath) {
    const resolvedHooks = path.resolve(repoRoot, customHooksPath);
    const normHooks = normalizeComparePath(resolvedHooks);
    const huskyDir = path.resolve(repoRoot, '.husky');
    const huskyInternal = path.resolve(repoRoot, '.husky', '_');
    if (normHooks === normalizeComparePath(huskyDir) || normHooks === normalizeComparePath(huskyInternal)) {
      hooksDir = huskyDir;
      isHusky = true;
    } else {
      hooksDir = resolvedHooks;
    }
  }
  return {
    isGitRepo: true,
    hooksDir,
    isHusky,
    preCommitInstalled: hookContainsMarker(path.join(hooksDir, 'pre-commit'), 'aegis-hook-guard'),
    postCommitInstalled: hookContainsMarker(path.join(hooksDir, 'post-commit'), 'compare-roi.mjs'),
    gitDirs,
  };
}

function isLegacyPlanEntry(key, planEntry) {
  if (key === 'plans' || key === 'slices') return false;
  return Boolean(planEntry && typeof planEntry === 'object' && Array.isArray(planEntry.files));
}

function countActivePlans(gitDir) {
  const raw = readJsonSafe(path.join(gitDir, 'active-plans.json'), null);
  if (!raw || typeof raw !== 'object') return 0;
  const nestedCount = raw.plans && typeof raw.plans === 'object' ? Object.keys(raw.plans).length : 0;
  const legacyCount = Object.entries(raw).filter(([key, entry]) => isLegacyPlanEntry(key, entry)).length;
  return nestedCount + legacyCount;
}

function compareVerifiedBlobs(repoRoot, stamp) {
  const dirtyPaths = listDirtyRelPaths(repoRoot);
  if (dirtyPaths.length === 0) return { dirtyCount: 0, blobsMatch: true };
  const verified = stamp?.verifiedBlobs;
  if (!verified || typeof verified !== 'object') return { dirtyCount: dirtyPaths.length, blobsMatch: false };
  const current = computeWorkspaceBlobMap(repoRoot);
  const allMatched = Object.entries(current).every(([rel, sha]) => verified[rel] === sha);
  return { dirtyCount: dirtyPaths.length, blobsMatch: allMatched };
}

function buildEmptyStamps() {
  return {
    status: 'missing', headSha: '', stampHeadSha: '', dirtyFilesCount: 0, blobsMatch: true,
    planValidatedAt: null, blastRadiusTier: null, evaluatedFilesCount: 0,
    auditVerifyPassedAt: null, reviewDossierGeneratedAt: null,
    goldfishApprovedAt: null, goldfishHost: null, activePlansCount: 0,
  };
}

function resolveStampStatus(activeStamp, rawLocal) {
  if (activeStamp) return 'valid';
  return rawLocal ? 'stale' : 'missing';
}

function inspectStamps(repoRoot, gitDirs) {
  if (!gitDirs) return buildEmptyStamps();
  const headSha = readHeadShaOrUnborn(repoRoot);
  const rawLocal = readJsonSafe(path.join(gitDirs.gitDir, 'aegis-gate-stamp.json'), null);
  const activeStamp = readGateStamp(repoRoot);
  const stamp = activeStamp ?? rawLocal ?? {};
  const { dirtyCount, blobsMatch } = compareVerifiedBlobs(repoRoot, activeStamp);
  const blast = stamp.blastRadiusEvaluation ?? null;
  return {
    status: resolveStampStatus(activeStamp, rawLocal),
    headSha,
    stampHeadSha: String(stamp.headSha ?? ''),
    dirtyFilesCount: dirtyCount,
    blobsMatch,
    planValidatedAt: activeStamp?.planValidatedAt ?? null,
    blastRadiusTier: blast?.ceremonyTier ?? null,
    evaluatedFilesCount: Array.isArray(blast?.evaluatedFiles) ? blast.evaluatedFiles.length : 0,
    auditVerifyPassedAt: activeStamp?.auditVerifyPassedAt ?? null,
    reviewDossierGeneratedAt: activeStamp?.reviewDossierGeneratedAt ?? null,
    goldfishApprovedAt: activeStamp?.goldfishApprovedAt ?? null,
    goldfishHost: activeStamp?.goldfishVerifier?.host ?? null,
    activePlansCount: countActivePlans(gitDirs.gitDir),
  };
}

function collectConfigAndHookRemediations({ harnessConfig, gitHooks, modules, ruleBudget, scriptsPrefix }) {
  /** @type {Array<{ code: string; severity: 'blocker' | 'warn' | 'info'; message: string; command: string }>} */
  const list = [];
  if (!harnessConfig.found) {
    list.push({ code: 'MISSING_HARNESS_CONFIG', severity: 'blocker', message: 'harness.config.json ausente no repositório.', command: 'npx aegis-engineering-harness' });
  } else if (harnessConfig.parseError) {
    list.push({ code: 'INVALID_HARNESS_CONFIG', severity: 'blocker', message: 'harness.config.json contém JSON inválido (fail-closed em enforce).', command: 'npx aegis-engineering-harness --upgrade' });
  }
  if (gitHooks.isGitRepo && !gitHooks.preCommitInstalled) {
    list.push({ code: 'MISSING_PRE_COMMIT_HOOK', severity: 'blocker', message: 'Hook Git pre-commit do Aegis não instalado.', command: 'npx aegis-engineering-harness --upgrade' });
  }
  if (gitHooks.isGitRepo && modules.finops && !gitHooks.postCommitInstalled) {
    list.push({ code: 'MISSING_POST_COMMIT_HOOK', severity: 'warn', message: 'Módulo FinOps ativo sem hook Git post-commit instalado.', command: 'npx aegis-engineering-harness --upgrade --with-finops' });
  }
  if (!ruleBudget.ok) {
    list.push({
      code: 'RULE_BUDGET_EXCEEDED',
      severity: 'blocker',
      message: ruleBudget.error ?? 'Orçamento de regras excedido (teto 22 KB cumulativo / 6 KB por arquivo).',
      command: `node ${scriptsPrefix}/aegis-hook-guard.mjs --check-rules`,
    });
  }
  return list;
}

function collectStampRemediations({ stamps, ide, scriptsPrefix, enforcement }) {
  /** @type {Array<{ code: string; severity: 'blocker' | 'warn' | 'info'; message: string; command: string }>} */
  const list = [];
  const hostFlag = ide.detectedHost !== 'unknown' ? ide.detectedHost : 'antigravity';
  if (stamps.status === 'stale') {
    list.push({ code: 'STALE_STAMPS', severity: 'warn', message: 'Carimbos expirados (HEAD mudou desde a última validação).', command: `node ${scriptsPrefix}/audit-verify.mjs` });
  }
  if (!stamps.planValidatedAt && stamps.dirtyFilesCount > 0) {
    list.push({ code: 'MISSING_PLAN_STAMP', severity: 'blocker', message: 'Alterações sem carimbo planValidatedAt (Plan-Before-Code Gate).', command: `node ${scriptsPrefix}/blast-radius.mjs <arquivos> --json` });
  }
  if (!stamps.auditVerifyPassedAt || !stamps.blobsMatch) {
    const msg = !stamps.auditVerifyPassedAt ? 'Carimbo auditVerifyPassedAt ausente para o HEAD atual.' : 'Blobs alterados após o último audit-verify.';
    list.push({ code: 'MISSING_OR_STALE_AUDIT_STAMP', severity: 'blocker', message: msg, command: `node ${scriptsPrefix}/audit-verify.mjs` });
  }
  if (!stamps.reviewDossierGeneratedAt) {
    list.push({ code: 'MISSING_REVIEW_STAMP', severity: 'warn', message: 'Dossiê de revisão (reviewDossierGeneratedAt) pendente para commit de código.', command: `node ${scriptsPrefix}/review.mjs` });
  }
  if (!stamps.goldfishApprovedAt) {
    list.push({
      code: 'MISSING_GOLDFISH_STAMP',
      severity: 'warn',
      message: '2º Portão Goldfish (goldfishApprovedAt) ainda não verificado.',
      command: `node ${scriptsPrefix}/review.mjs --verify-goldfish --host ${hostFlag} --verdict-file <veredito.md>`,
    });
  }
  if (enforcement === 'warn') {
    list.push({
      code: 'ENFORCEMENT_WARN_MODE',
      severity: 'info',
      message: 'Modo observação (enforcement: "warn") ativo — desvios de fluxo não bloqueiam commits.',
      command: 'Altere "enforcement": "enforce" em harness.config.json quando estiver pronto.',
    });
  }
  return list;
}

function resolveActiveModulesMap(rawConfig) {
  return {
    finops: isOptionalModuleEnabled(rawConfig, 'finops'),
    hallmark: isOptionalModuleEnabled(rawConfig, 'hallmark'),
    mutation: isOptionalModuleEnabled(rawConfig, 'mutation'),
    livingDocs: isOptionalModuleEnabled(rawConfig, 'livingDocs'),
  };
}

function buildPublicHarnessConfig(cfg) {
  return {
    found: cfg.found, parseError: cfg.parseError, version: cfg.version,
    language: cfg.language, agentHost: cfg.agentHost, enforcement: cfg.enforcement,
  };
}

function buildPublicGitHooks(raw) {
  return {
    isGitRepo: raw.isGitRepo, hooksDir: raw.hooksDir, isHusky: raw.isHusky,
    preCommitInstalled: raw.preCommitInstalled, postCommitInstalled: raw.postCommitInstalled,
  };
}

function inspectRuleBudget(repoRoot) {
  const budgetRaw = checkRuleFilesBudget(repoRoot);
  return {
    ok: budgetRaw.ok,
    totalBytes: budgetRaw.bytes,
    maxBytes: MAX_RULE_FILE_BYTES,
    maxFileBytes: MAX_SINGLE_RULE_FILE_BYTES,
    violations: budgetRaw.violations,
    error: budgetRaw.error ?? null,
  };
}

/**
 * Executa diagnóstico completo do Aegis Harness no repositório alvo.
 * Exemplo: const report = runDoctor(process.cwd());
 * @param {string} [targetDir]
 */
export function runDoctor(targetDir = process.cwd()) {
  const repoRoot = resolveRepoRoot(targetDir);
  const scriptsPrefix = resolveScriptsPrefix(repoRoot);
  const harnessConfig = inspectHarnessConfig(repoRoot);
  const modules = resolveActiveModulesMap(harnessConfig.raw);
  const ide = inspectIdeHost(repoRoot, harnessConfig.agentHost);
  const gitHooksRaw = inspectGitHooks(repoRoot);
  const gitHooks = buildPublicGitHooks(gitHooksRaw);
  const stamps = inspectStamps(repoRoot, gitHooksRaw.gitDirs);
  const ruleBudget = inspectRuleBudget(repoRoot);
  const effectiveEnforcement = readEnforcementMode(repoRoot);
  const remediations = [
    ...collectConfigAndHookRemediations({ harnessConfig, gitHooks, modules, ruleBudget, scriptsPrefix }),
    ...(gitHooks.isGitRepo ? collectStampRemediations({ stamps, ide, scriptsPrefix, enforcement: effectiveEnforcement }) : []),
  ];
  return {
    repoRoot, agentDir: resolveAgentDir(repoRoot), scriptsPrefix,
    healthy: !remediations.some((r) => r.severity === 'blocker'),
    harnessConfig: { ...buildPublicHarnessConfig(harnessConfig), enforcement: effectiveEnforcement },
    ide, gitHooks, stamps, modules, ruleBudget,
    warnOverride: readActiveWarnOverride(repoRoot),
    baseline: inspectBaselineStatus(repoRoot),
    onboarding: readOnboardingState(repoRoot),
    remediations,
  };
}

function formatStampBadge(label, value) {
  return `${label}: ${value ? '✔' : '✖'}`;
}

function formatRemediationIcon(severity) {
  if (severity === 'blocker') return '✖';
  if (severity === 'warn') return '⚠';
  return 'ℹ';
}

function formatConfigStatusLabel(cfg) {
  if (!cfg.found) return '✖ ausente';
  return cfg.parseError ? '✖ JSON inválido' : '✔ OK';
}

function formatRemediationLines(remediations) {
  if (remediations.length === 0) return [];
  const lines = ['   Ações para destravar:'];
  for (const item of remediations) {
    lines.push(`     ${formatRemediationIcon(item.severity)} [${item.code}] ${item.message}`);
    lines.push(`       → ${item.command}`);
  }
  return lines;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function formatOperationalStatusLines(report) {
  const extra = [];
  if (report.warnOverride?.active) {
    const daysLeft = Math.max(1, Math.ceil((report.warnOverride.remainingMs ?? 0) / MS_PER_DAY));
    extra.push(`   Modo Observação Temporário: ⚠ ATIVO até ${report.warnOverride.expiresAt} (~${daysLeft}d) — ${report.warnOverride.reason}`);
  }
  const baseLabel = report.baseline?.exists
    ? `✔ ATIVO (${report.baseline.totalFrozen} linha(s) congeladas em ${report.baseline.gateCount} gate(s))`
    : '— inativo (rigor total)';
  extra.push(`   Baseline (.aegis-baseline.json): ${baseLabel}`);
  if (report.onboarding?.pending) {
    extra.push('   Onboarding Brownfield: ⚠ PENDENTE (oferecer Modo Observação + Baseline na 1ª conversa)');
  }
  return extra;
}

/**
 * Formata o diagnóstico do `runDoctor` em 1 tela compacta legível no terminal.
 * Exemplo: process.stdout.write(formatDoctorReport(runDoctor()));
 * @param {ReturnType<typeof runDoctor>} report
 */
export function formatDoctorReport(report) {
  const statusIcon = report.healthy ? '✔ SAUDÁVEL' : '⚠ ATENÇÃO / BLOQUEIOS ATIVOS';
  const shortHead = report.stamps.headSha ? report.stamps.headSha.slice(0, SHORT_SHA_LEN) : 'n/a';
  const budgetKb = (report.ruleBudget.totalBytes / BYTES_PER_KB).toFixed(1);
  const maxKb = (report.ruleBudget.maxBytes / BYTES_PER_KB).toFixed(0);
  const maxFileKb = ((report.ruleBudget.maxFileBytes ?? MAX_SINGLE_RULE_FILE_BYTES) / BYTES_PER_KB).toFixed(0);
  const hookMode = report.gitHooks.isHusky ? 'Husky' : 'Git';
  const activeModules = Object.entries(report.modules).map(([k, v]) => `${k}=${v ? 'ON' : 'OFF'}`).join(' | ');
  const stampSummary = [
    formatStampBadge('plan', report.stamps.planValidatedAt),
    formatStampBadge('audit', report.stamps.auditVerifyPassedAt && report.stamps.blobsMatch),
    formatStampBadge('review', report.stamps.reviewDossierGeneratedAt),
    formatStampBadge('goldfish', report.stamps.goldfishApprovedAt),
  ].join('  ');
  const tierSuffix = report.stamps.blastRadiusTier ? `  [tier=${report.stamps.blastRadiusTier}]` : '';

  const lines = [
    `🛡️  Aegis Doctor — ${statusIcon}`,
    `   Repo: ${report.repoRoot}  |  enforcement: ${report.harnessConfig.enforcement}  |  HEAD: ${shortHead}`,
    `   IDE: detectada=${report.ide.detectedHost} (config=${report.ide.configuredHost})  |  Config: ${formatConfigStatusLabel(report.harnessConfig)}`,
    `   Hooks Git (${hookMode}): pre-commit=${report.gitHooks.preCommitInstalled ? '✔' : '✖'}  post-commit=${report.gitHooks.postCommitInstalled ? '✔' : '—'}`,
    `   Carimbos (${report.stamps.status}): ${stampSummary}${tierSuffix}`,
    `   Módulos Opt-in: ${activeModules}`,
    ...formatOperationalStatusLines(report),
    `   Orçamento de Regras: ${report.ruleBudget.ok ? '✔' : '✖'} ${budgetKb} KB / teto ${maxKb} KB (AGENTS/regras <= ${maxFileKb} KB/arq)`,
    ...formatRemediationLines(report.remediations),
  ];
  return `${lines.join('\n')}\n`;
}

function parseDoctorCliArgs(argv) {
  let json = false;
  let targetDir = process.cwd();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') json = true;
    else if ((arg === '--root' || arg === '--target') && argv[i + 1]) targetDir = path.resolve(argv[++i]);
  }
  return { json, targetDir };
}

/**
 * Interface CLI do `aegis doctor` / `status` (`--json`, `--root <dir>`, `--target <dir>`).
 * Exemplo: runDoctorCli(['--json']);
 * @param {string[]} [argv]
 */
export function runDoctorCli(argv = process.argv.slice(2)) {
  const { json, targetDir } = parseDoctorCliArgs(argv);
  if (!fs.existsSync(targetDir)) {
    process.stderr.write(`❌ [Aegis Doctor] Diretório não encontrado: ${targetDir}\n`);
    process.exit(1);
  }
  const report = runDoctor(targetDir);
  if (json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else process.stdout.write(formatDoctorReport(report));
  return report;
}

function normalizeEntryPath(filePath) {
  try {
    const real = typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native(filePath) : fs.realpathSync(filePath);
    return process.platform === 'win32' ? real.toLowerCase() : real;
  } catch {
    const resolved = path.resolve(filePath);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  }
}

const isDirectMain = Boolean(
  process.argv[1] && normalizeEntryPath(process.argv[1]) === normalizeEntryPath(fileURLToPath(import.meta.url)),
);
if (isDirectMain) {
  runDoctorCli();
}
