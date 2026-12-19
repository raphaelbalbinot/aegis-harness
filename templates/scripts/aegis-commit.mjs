#!/usr/bin/env node
// @ts-check
/**
 * scripts/aegis-commit.mjs — Wrapper Cirúrgico de Commit Único + FinOps Pré-Commit (BDD-04, GF-10)
 *
 * Executa o fluxo determinístico em 4 etapas sem jamais usar `git commit --amend`:
 *  (a) Calcula delta FinOps pré-commit usando `<message>` como rótulo (se não houver `--no-finops`);
 *  (b) Faz `git add -- <files>` cirúrgico (+ `docs/FINOPS_HISTORY.md` apenas se atualizado e não ignorado);
 *  (c) Executa 1 único `git commit -m <message>` (SHA imutável, zero `--amend`, zero `--no-verify`);
 *  (d) Carimba o SHA de `HEAD` no arquivo de watermark sem tocar no histórico Git.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  appendAuditTrailEntry,
  consumeHotfixToken,
  readActiveWarnOverride,
  sanitizeAuditReason,
  validateHotfixToken,
} from './aegis-overrides.mjs';
import { findBlockedHotfixFile } from './aegis-hook-guard.mjs';
import { resolveOrchestrationConfig } from './aegis-modules.mjs';
import { readJsonSafe } from './aegis-runtime-core.mjs';
import { detectAntigravityModel31Bug, isFastExecutionModel, readActiveSessionContextWindow } from './finops-ide-adapters.mjs';
import { verifyGoldfishVerdict } from './goldfish-verifier.mjs';
import { releasePlanScope } from './plan-collision.mjs';

let cachedFinopsWatermarkModule;

async function loadFinopsWatermarkModule() {
  if (cachedFinopsWatermarkModule !== undefined) return cachedFinopsWatermarkModule;
  cachedFinopsWatermarkModule = await import('./finops-watermark.mjs').catch(() => null);
  return cachedFinopsWatermarkModule;
}

function fallbackIsPathGitIgnored(repoRoot, relPath) {
  try {
    execFileSync('git', ['check-ignore', '-q', '--', relPath], { cwd: repoRoot, shell: false, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function fallbackResolveHeadInfo(repoRoot) {
  try {
    const hash = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, shell: false, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return { hash, shortHash: hash.slice(0, 7) };
  } catch {
    return { hash: '', shortHash: '' };
  }
}

const BANNED_FLAGS = new Set(['-a', '--all', '--no-verify', '-n']);
const COMBINED_BANNED_SHORT_FLAG = /^-[a-zA-Z]*[an][a-zA-Z]*$/;
const ALLOWED_SCENARIOS = new Set(['issue', 'epic']);
const RESERVED_ISSUE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CLI_ARGS_OFFSET = 2;
const JSON_INDENT = 2;
const COST_DECIMALS = 2;
const PATH_RESOLVED_FLAGS = new Set(['--brain-dir', '--claude-dir', '--codex-dir', '--opencode-dir', '--verdict-file']);
const BOOL_FLAG_MAP = Object.freeze({
  '--no-finops': 'noFinops',
  '--no-auto-sync': 'noAutoSync',
  '--strict-pricing': 'strictPricing',
  '--hotfix': 'hotfix',
  '--no-post-audit-issue': 'noPostAuditIssue',
  '--json': 'json',
});
const VALUE_FLAG_MAP = Object.freeze({
  '-m': 'message',
  '--message': 'message',
  '--reason': 'reason',
  '--scenario': 'scenario',
  '--issue': 'issue',
  '--host': 'host',
  '--brain-dir': 'brainDir',
  '--claude-dir': 'claudeDir',
  '--codex-dir': 'codexDir',
  '--opencode-dir': 'opencodeDir',
  '--verdict-file': 'verdictFile',
});

function assertFlagAllowed(token) {
  if (BANNED_FLAGS.has(token) || COMBINED_BANNED_SHORT_FLAG.test(token)) {
    throw new RangeError(`Flag proibida em aegis-commit (GF-10): recebido "${token}", proibido usar -a/--all/--no-verify/-n.`);
  }
}

function readNextFlagValue(argv, index, flagName) {
  const nextValue = argv[index + 1];
  if (nextValue === undefined || nextValue.startsWith('-')) {
    throw new RangeError(`Flag ${flagName} requer um valor subsequente; recebido: ${JSON.stringify(nextValue)}.`);
  }
  return nextValue;
}

function parseVerifyGoldfishFlag(argv, index) {
  const nextValue = argv[index + 1];
  if (nextValue !== undefined && !nextValue.startsWith('-')) {
    return { nextIndex: index + 1, patch: { verifyGoldfish: true, subagentId: nextValue } };
  }
  return { nextIndex: index, patch: { verifyGoldfish: true } };
}

function applySingleOption(parsed, argv, index) {
  const token = argv[index];
  assertFlagAllowed(token);
  if (token === '--verify-goldfish') return parseVerifyGoldfishFlag(argv, index);
  if (Object.hasOwn(BOOL_FLAG_MAP, token)) return { nextIndex: index, patch: { [BOOL_FLAG_MAP[token]]: true } };
  if (Object.hasOwn(VALUE_FLAG_MAP, token)) {
    const rawFlagValue = readNextFlagValue(argv, index, token);
    const resolvedFlagValue = PATH_RESOLVED_FLAGS.has(token) ? path.resolve(rawFlagValue) : rawFlagValue;
    return { nextIndex: index + 1, patch: { [VALUE_FLAG_MAP[token]]: resolvedFlagValue } };
  }
  if (token.startsWith('-')) {
    throw new RangeError(`Flag desconhecida em aegis-commit: recebido "${token}", esperado -m/--issue/--verify-goldfish/--verdict-file/--no-finops/--host/-- <arquivos>.`);
  }
  return { nextIndex: index, patch: { files: [...parsed.files, token] } };
}

/**
 * Faz o parse e validação estrita dos argumentos CLI de `aegis-commit.mjs` (GF-10).
 * @param {string[]} argv
 */
export function parseAegisCommitArgs(argv) {
  let state = {
    message: '', reason: '', issue: '', scenario: 'issue', hotfix: false, noPostAuditIssue: false,
    noFinops: false, noAutoSync: false, strictPricing: false, json: false, verifyGoldfish: false,
    subagentId: undefined, verdictFile: undefined, host: undefined, brainDir: undefined,
    claudeDir: undefined, codexDir: undefined, opencodeDir: undefined, files: [],
  };
  let afterSeparator = false;
  for (let idx = 0; idx < argv.length; idx += 1) {
    const token = argv[idx];
    if (afterSeparator) {
      state = { ...state, files: [...state.files, token] };
      continue;
    }
    if (token === '--') { afterSeparator = true; continue; }
    const { nextIndex, patch } = applySingleOption(state, argv, idx);
    state = { ...state, ...patch };
    idx = nextIndex;
  }
  if (!ALLOWED_SCENARIOS.has(state.scenario)) {
    throw new RangeError(`Cenário inválido para --scenario: recebido "${state.scenario}", esperado "issue" ou "epic".`);
  }
  return state;
}

function validateTargetFilePath(repoRoot, rawFile) {
  const trimmed = String(rawFile ?? '').trim();
  if (!trimmed) {
    throw new RangeError(`Caminho de arquivo vazio recebido para stage cirúrgico: recebido ${JSON.stringify(rawFile)}, esperado caminho relativo não-vazio.`);
  }
  const normalizedRaw = trimmed.replace(/\\/g, '/').replace(/^\.\//, '');
  const resolvedAbs = path.resolve(repoRoot, trimmed);
  const relPath = path.relative(repoRoot, resolvedAbs).replace(/\\/g, '/');
  if (!relPath || relPath.startsWith('..') || path.isAbsolute(relPath)) {
    throw new RangeError(`Caminho fora da raiz do repositório recusado: recebido "${rawFile}", esperado caminho relativo dentro de ${repoRoot}.`);
  }
  if (/(?:^|\/)scratch(?:\/|$)/i.test(relPath) || /(?:^|\/)scratch(?:\/|$)/i.test(normalizedRaw)) {
    throw new RangeError(`Staging em scratch/ é estritamente proibido (GF-10): recebido "${rawFile}".`);
  }
  return relPath;
}

function validateCommitInputs({ repoRoot, message, files }) {
  const trimmedMsg = String(message ?? '').trim();
  if (!trimmedMsg) {
    throw new RangeError(`Mensagem de commit obrigatória (-m "<mensagem>"); recebido: ${JSON.stringify(message)}.`);
  }
  if (!Array.isArray(files) || files.length === 0) {
    throw new RangeError(`Pelo menos um arquivo deve ser informado após "--" para stage cirúrgico; recebido: ${JSON.stringify(files)}.`);
  }
  const validatedFiles = Array.from(new Set(files.map((filePath) => validateTargetFilePath(repoRoot, filePath))));
  return { trimmedMsg, validatedFiles };
}

function execGitSafe(repoRoot, gitArgs, extraEnv = {}) {
  return execFileSync('git', gitArgs, {
    cwd: repoRoot,
    shell: false,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...extraEnv },
  }).trim();
}

function resolveStageList({ repoRoot, validatedFiles, finopsOutcome, targetDoc, watermarkMod }) {
  const filesToStage = [...validatedFiles];
  if (!finopsOutcome?.docUpdated) return filesToStage;
  const relHistoryDoc = path.relative(repoRoot, targetDoc).replace(/\\/g, '/');
  const checkIgnored = watermarkMod?.isPathGitIgnored ?? fallbackIsPathGitIgnored;
  if (!checkIgnored(repoRoot, relHistoryDoc) && !filesToStage.includes(relHistoryDoc)) {
    filesToStage.push(relHistoryDoc);
  }
  return filesToStage;
}

function buildFinalCommitMessage({ trimmedMsg, repoRoot, hotfix, hotfixReason }) {
  if (hotfix) {
    const cleanReason = sanitizeAuditReason(hotfixReason);
    return `${trimmedMsg}\n\nAegis-Hotfix-Bypass: ${cleanReason}`;
  }
  const warnOverride = readActiveWarnOverride(repoRoot);
  if (warnOverride.active) {
    return `${trimmedMsg}\n\nAegis-Enforcement: warn (${warnOverride.reason})`;
  }
  return trimmedMsg;
}

function tryOpenPostAuditIssue({ repoRoot, shortHash, reason, files, skip }) {
  if (skip) return { opened: false, reason: 'skipped' };
  const title = `chore(audit): revisão pós-hotfix ${shortHash} (${reason.slice(0, 60)})`;
  const body = `Commit emergencial \`${shortHash}\` realizado via Hotfix Auditado.\n- **Motivo:** ${reason}\n- **Arquivos:** ${files.join(', ')}\n- **Ação requerida:** executar \`audit-verify\` completo e 2º Portão Goldfish.`;
  try {
    const out = execFileSync('gh', ['issue', 'create', '--title', title, '--body', body], {
      cwd: repoRoot, shell: false, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return { opened: true, url: out };
  } catch {
    return { opened: false, reason: 'gh-unavailable-or-offline' };
  }
}

async function collectOptionalFinopsDelta({ options, repoRoot, trimmedMsg, scenario, targetDoc, watermarkMod }) {
  if (options?.noFinops) return { skipped: true, reason: 'no-finops-flag', docUpdated: false };
  if (!watermarkMod?.recordPreCommitFinOpsDelta) return { skipped: true, reason: 'finops-module-absent', docUpdated: false };
  return watermarkMod.recordPreCommitFinOpsDelta({
    repoRoot, label: trimmedMsg, scenario, host: options?.host, brainDir: options?.brainDir,
    claudeDir: options?.claudeDir, codexDir: options?.codexDir, opencodeDir: options?.opencodeDir,
    statePath: options?.statePath, historyDocPath: targetDoc, jsonlPath: options?.jsonlPath,
    conversationIds: options?.conversationIds, noAutoSync: options?.noAutoSync,
    strictPricing: options?.strictPricing,
  });
}

function listPreStagedRelPaths(repoRoot) {
  try {
    const raw = execFileSync('git', ['diff', '--cached', '--name-only', '-z'], {
      cwd: repoRoot, shell: false, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    });
    return raw.split('\0').map((entry) => entry.replace(/\\/g, '/').trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function assertHotfixFilesAllowed(repoRoot, relFiles) {
  const blocked = findBlockedHotfixFile(repoRoot, relFiles);
  if (blocked) {
    throw new Error(blocked.reason);
  }
}

function resolveHotfixContext(repoRoot, options) {
  if (options?.hotfix !== true) return { isHotfix: false, hotfixReason: '' };
  const tokenCheck = validateHotfixToken(repoRoot);
  if (!tokenCheck.valid) {
    throw new Error(`Hotfix bloqueado (fail-closed): ${tokenCheck.reason}`);
  }
  const candidateReason = options?.reason ? options.reason : tokenCheck.reason;
  const hotfixReason = sanitizeAuditReason(candidateReason);
  if (!hotfixReason) {
    throw new RangeError(`Hotfix exige motivo não-vazio (--reason): recebido ${JSON.stringify(options?.reason ?? '')}.`);
  }
  return { isHotfix: true, hotfixReason };
}

function finalizeHotfixPostCommit({ repoRoot, head, hotfixReason, filesToStage, noPostAuditIssue }) {
  consumeHotfixToken(repoRoot);
  const postAuditIssue = tryOpenPostAuditIssue({
    repoRoot, shortHash: head.shortHash, reason: hotfixReason, files: filesToStage, skip: Boolean(noPostAuditIssue),
  });
  appendAuditTrailEntry(repoRoot, {
    event: 'hotfix_commit_completed', commitHash: head.hash, reason: hotfixReason, files: filesToStage, postAuditIssue,
  });
  return postAuditIssue;
}

function maybeReleasePlanAfterCommit({ repoRoot, issue }) {
  const cleanIssue = String(issue ?? '').trim().replace(/^#/, '');
  if (!cleanIssue) return { planReleased: false };
  if (RESERVED_ISSUE_KEYS.has(cleanIssue)) {
    process.stderr.write(`[WARN] aegis-commit: issue reservada ignorada no release (${cleanIssue}).\n`);
    return { planReleased: false };
  }
  try {
    releasePlanScope({ issue: cleanIssue, rootDir: repoRoot });
    return { planReleased: true };
  } catch (err) {
    const planReleaseError = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[WARN] aegis-commit: falha pós-commit ao liberar plano #${cleanIssue}: ${planReleaseError}\n`);
    return { planReleased: false, planReleaseError };
  }
}

function captureFinopsSnapshots(filePaths) {
  return filePaths.filter(Boolean).map((filePath) => {
    const existed = fs.existsSync(filePath);
    return { filePath, existed, content: existed ? fs.readFileSync(filePath) : null };
  });
}

function tryRemoveFileQuiet(filePath) {
  try {
    if (fs.existsSync(filePath)) fs.rmSync(filePath, { force: true });
    return true;
  } catch {
    return false;
  }
}

function restoreSingleSnapshot({ filePath, existed, content }) {
  if (!existed) {
    tryRemoveFileQuiet(filePath);
    return;
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const stagingPath = `${filePath}.${process.pid}.rollback`;
  try {
    fs.writeFileSync(stagingPath, content);
    fs.renameSync(stagingPath, filePath);
  } catch {
    tryRemoveFileQuiet(stagingPath);
    fs.writeFileSync(filePath, content);
  }
}

function unstageDocBestEffort(repoRoot, relHistoryDoc) {
  try {
    execGitSafe(repoRoot, ['reset', '--', relHistoryDoc]);
    return true;
  } catch {
    try {
      execGitSafe(repoRoot, ['rm', '--cached', '--', relHistoryDoc]);
      return true;
    } catch {
      return false;
    }
  }
}

function rollbackPreCommitFinops({ snapshots, repoRoot, relHistoryDoc, shouldUnstageDoc }) {
  for (const snap of snapshots) {
    try {
      restoreSingleSnapshot(snap);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`[WARN] aegis-commit: falha no rollback de ${snap.filePath}: ${msg}\n`);
    }
  }
  if (shouldUnstageDoc) unstageDocBestEffort(repoRoot, relHistoryDoc);
}

async function recordPostCommitIgnoredFinops({ options, repoRoot, trimmedMsg, scenario, targetDoc, watermarkMod }) {
  if (options?.noFinops) return { skipped: true, reason: 'no-finops-flag', docUpdated: false, shouldStageDoc: false, docWritten: false };
  if (!watermarkMod?.runPostCommitFinOpsRecorder) return { skipped: true, reason: 'finops-module-absent', docUpdated: false, shouldStageDoc: false, docWritten: false };
  try {
    return await watermarkMod.runPostCommitFinOpsRecorder({
      repoRoot, label: trimmedMsg, scenario, host: options?.host, brainDir: options?.brainDir,
      claudeDir: options?.claudeDir, codexDir: options?.codexDir, opencodeDir: options?.opencodeDir,
      statePath: options?.statePath, historyDocPath: targetDoc, jsonlPath: options?.jsonlPath,
      conversationIds: options?.conversationIds, noAutoSync: options?.noAutoSync,
      strictPricing: options?.strictPricing, writeDoc: fs.existsSync(targetDoc),
      skipInitialCutoff: true, bypassReentrantGuard: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[WARN] aegis-commit: falha pós-commit ao registrar FinOps local: ${msg}\n`);
    return { skipped: true, reason: 'post-commit-error', docUpdated: false, shouldStageDoc: false, docWritten: false, error: msg };
  }
}

function finalizeCommitAndRelease({ repoRoot, options, watermarkMod, head, isHotfix, hotfixReason, filesToStage, skipStampWatermark = false }) {
  if (!skipStampWatermark && !options?.noFinops && head.hash && watermarkMod?.stampCommitHashInWatermark) {
    watermarkMod.stampCommitHashInWatermark({ repoRoot, statePath: options?.statePath, commitHash: head.hash });
  }
  const postAuditIssue = isHotfix
    ? finalizeHotfixPostCommit({ repoRoot, head, hotfixReason, filesToStage, noPostAuditIssue: options?.noPostAuditIssue })
    : null;
  const planRelease = maybeReleasePlanAfterCommit({ repoRoot, issue: options?.issue });
  return { postAuditIssue, planRelease };
}

async function executeTrackedPreCommit({ options, repoRoot, trimmedMsg, scenario, targetDoc, relHistoryDoc, validatedFiles, preStagedPaths, watermarkMod, isHotfix, hotfixReason, commitEnv }) {
  const statePath = options?.statePath ?? watermarkMod?.resolveDefaultWatermarkPath?.(repoRoot);
  const jsonlPath = options?.jsonlPath ?? path.join(repoRoot, 'scratch', 'finops_history.jsonl');
  const snapshots = options?.noFinops ? [] : captureFinopsSnapshots([statePath, jsonlPath, targetDoc]);
  let finopsOutcome = { skipped: true, reason: 'not-started', docUpdated: false };
  try {
    finopsOutcome = await collectOptionalFinopsDelta({ options, repoRoot, trimmedMsg, scenario, targetDoc, watermarkMod });
    const filesToStage = resolveStageList({ repoRoot, validatedFiles, finopsOutcome, targetDoc, watermarkMod });
    if (isHotfix) assertHotfixFilesAllowed(repoRoot, filesToStage);
    const finalMessage = buildFinalCommitMessage({ trimmedMsg, repoRoot, hotfix: isHotfix, hotfixReason });
    execGitSafe(repoRoot, ['add', '--', ...filesToStage]);
    execGitSafe(repoRoot, ['commit', '-m', finalMessage], commitEnv);
    return { finopsOutcome, filesToStage, finalMessage };
  } catch (err) {
    if (snapshots.length > 0) {
      const shouldUnstageDoc = Boolean(finopsOutcome?.docUpdated) && !validatedFiles.includes(relHistoryDoc) && !preStagedPaths.includes(relHistoryDoc);
      rollbackPreCommitFinops({ snapshots, repoRoot, relHistoryDoc, shouldUnstageDoc });
    }
    throw err;
  }
}

async function executeIgnoredPostCommit({ options, repoRoot, trimmedMsg, scenario, targetDoc, validatedFiles, watermarkMod, isHotfix, hotfixReason, commitEnv }) {
  const filesToStage = [...validatedFiles];
  if (isHotfix) assertHotfixFilesAllowed(repoRoot, filesToStage);
  const finalMessage = buildFinalCommitMessage({ trimmedMsg, repoRoot, hotfix: isHotfix, hotfixReason });
  execGitSafe(repoRoot, ['add', '--', ...filesToStage]);
  execGitSafe(repoRoot, ['commit', '-m', finalMessage], commitEnv);
  const finopsOutcome = await recordPostCommitIgnoredFinops({ options, repoRoot, trimmedMsg, scenario, targetDoc, watermarkMod });
  return { finopsOutcome, filesToStage, finalMessage };
}

function runStepZeroGoldfishVerification(repoRoot, options) {
  const requested = Boolean(options?.verifyGoldfish || options?.subagentId || options?.verdictFile);
  if (!requested) return null;
  const res = verifyGoldfishVerdict({
    rootDir: repoRoot,
    subagentId: options?.subagentId,
    verdictFile: options?.verdictFile,
    host: options?.host,
    brainDir: options?.brainDir,
    claudeDir: options?.claudeDir,
    codexDir: options?.codexDir,
    opencodeDir: options?.opencodeDir,
  });
  if (!res.ok) {
    throw new Error(`Passo 0 --verify-goldfish bloqueado: ${res.reason ?? 'veredito inválido ou reprovado.'}`);
  }
  return res;
}

function resolveConfiguredContextLimit(repoRoot, modelName) {
  const cfg = readJsonSafe(path.join(repoRoot, 'harness.config.json'), null);
  const orch = resolveOrchestrationConfig(cfg);
  return isFastExecutionModel(modelName) ? orch.flashContextLimitTokens : orch.contextLimitTokens;
}

function computeCommitContextTelemetry(repoRoot, options, goldfishCheck) {
  const windowInfo = readActiveSessionContextWindow({
    repoRoot,
    host: options?.host,
    brainDir: options?.brainDir,
    claudeDir: options?.claudeDir,
    codexDir: options?.codexDir,
    opencodeDir: options?.opencodeDir,
  });
  const contextLimitTokens = resolveConfiguredContextLimit(repoRoot, windowInfo.model);
  const gfBug = goldfishCheck?.model ? detectAntigravityModel31Bug(goldfishCheck.model) : { detected: false, offendingModels: [], recommendation: '' };
  const antigravityModel31Bug = windowInfo.antigravityModel31Bug.detected ? windowInfo.antigravityModel31Bug : gfBug;
  return {
    contextTokens: windowInfo.contextTokens,
    contextLimitTokens,
    rotateSessionRecommended: windowInfo.contextTokens >= contextLimitTokens,
    antigravityModel31Bug,
  };
}

/**
 * Executa o fluxo completo de commit cirúrgico único com Passo 0 `--verify-goldfish`, sensor `80K`, FinOps opcional e Hotfix Auditado (v2.4.0).
 * @param {{ repoRoot?: string; message: string; files: string[]; issue?: string; reason?: string; hotfix?: boolean; noPostAuditIssue?: boolean; scenario?: string; noFinops?: boolean; verifyGoldfish?: boolean; subagentId?: string; verdictFile?: string; host?: string; brainDir?: string; claudeDir?: string; codexDir?: string; opencodeDir?: string; statePath?: string; historyDocPath?: string; jsonlPath?: string; conversationIds?: string[]; noAutoSync?: boolean; strictPricing?: boolean }} options
 */
export async function runAegisCommit(options) {
  const repoRoot = path.resolve(options?.repoRoot ?? process.cwd());
  const scenario = options?.scenario ?? 'issue';
  if (!ALLOWED_SCENARIOS.has(scenario)) throw new RangeError(`Cenário inválido: recebido "${scenario}", esperado "issue" ou "epic".`);
  const { trimmedMsg, validatedFiles } = validateCommitInputs({ repoRoot, message: options?.message, files: options?.files });
  const goldfishCheck = runStepZeroGoldfishVerification(repoRoot, options);
  const { isHotfix, hotfixReason } = resolveHotfixContext(repoRoot, options);
  const preStagedPaths = listPreStagedRelPaths(repoRoot);
  if (isHotfix) assertHotfixFilesAllowed(repoRoot, Array.from(new Set([...validatedFiles, ...preStagedPaths])));
  const watermarkMod = await loadFinopsWatermarkModule();
  const targetDoc = path.resolve(options?.historyDocPath ?? path.join(repoRoot, 'docs', 'FINOPS_HISTORY.md'));
  const relHistoryDoc = path.relative(repoRoot, targetDoc).replace(/\\/g, '/');
  const isHistoryDocIgnored = !options?.noFinops && (watermarkMod?.isPathGitIgnored ?? fallbackIsPathGitIgnored)(repoRoot, relHistoryDoc);
  const commitEnv = isHotfix ? { AEGIS_POST_COMMIT_ACTIVE: '1', AEGIS_HOTFIX_COMMIT: '1' } : { AEGIS_POST_COMMIT_ACTIVE: '1' };
  const execCtx = { options, repoRoot, trimmedMsg, scenario, targetDoc, relHistoryDoc, validatedFiles, preStagedPaths, watermarkMod, isHotfix, hotfixReason, commitEnv };
  const { finopsOutcome, filesToStage, finalMessage } = isHistoryDocIgnored
    ? await executeIgnoredPostCommit(execCtx)
    : await executeTrackedPreCommit(execCtx);
  const head = (watermarkMod?.resolveHeadCommitInfo ?? fallbackResolveHeadInfo)(repoRoot);
  const { postAuditIssue, planRelease } = finalizeCommitAndRelease({
    repoRoot, options, watermarkMod, head, isHotfix, hotfixReason, filesToStage, skipStampWatermark: isHistoryDocIgnored,
  });
  const contextTelemetry = computeCommitContextTelemetry(repoRoot, options, goldfishCheck);
  return {
    committed: true, headSha: head.hash, commitHash: head.hash, shortHash: head.shortHash, message: finalMessage,
    scenario, hotfix: isHotfix, postAuditIssue, stagedFiles: filesToStage, finops: finopsOutcome,
    ...(goldfishCheck ? { goldfishVerified: goldfishCheck } : {}), ...contextTelemetry, ...planRelease,
  };
}

async function runCli() {
  const parsed = parseAegisCommitArgs(process.argv.slice(CLI_ARGS_OFFSET));
  const outcome = await runAegisCommit({ ...parsed, repoRoot: process.cwd() });
  if (parsed.json) {
    process.stdout.write(`${JSON.stringify(outcome, null, JSON_INDENT)}\n`);
    return;
  }
  const finopsTag = outcome.finops?.skipped ? `FinOps: ${outcome.finops.reason}` : `FinOps: US$ ${outcome.finops.metrics.realUsd.toFixed(COST_DECIMALS)}`;
  const ctxTag = `contextTokens=${outcome.contextTokens}/${outcome.contextLimitTokens} | rotateSessionRecommended=${outcome.rotateSessionRecommended}`;
  process.stdout.write(`Commit ${outcome.shortHash} (headSha=${outcome.headSha}) concluído (${outcome.stagedFiles.length} arquivo(s)) | ${finopsTag} | ${ctxTag}\n`);
  if (outcome.antigravityModel31Bug?.detected) {
    process.stderr.write(`[WARN] ${outcome.antigravityModel31Bug.recommendation}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli().catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
