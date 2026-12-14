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
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  appendAuditTrailEntry,
  consumeHotfixToken,
  readActiveWarnOverride,
  sanitizeAuditReason,
  validateHotfixToken,
} from './aegis-overrides.mjs';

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
const CLI_ARGS_OFFSET = 2;
const JSON_INDENT = 2;
const COST_DECIMALS = 2;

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

function applySingleOption(parsed, argv, index) {
  const token = argv[index];
  assertFlagAllowed(token);
  if (token === '--no-finops') return { nextIndex: index, patch: { noFinops: true } };
  if (token === '--no-auto-sync') return { nextIndex: index, patch: { noAutoSync: true } };
  if (token === '--strict-pricing') return { nextIndex: index, patch: { strictPricing: true } };
  if (token === '--hotfix') return { nextIndex: index, patch: { hotfix: true } };
  if (token === '--no-post-audit-issue') return { nextIndex: index, patch: { noPostAuditIssue: true } };
  if (token === '--json') return { nextIndex: index, patch: { json: true } };
  if (token === '-m' || token === '--message') return { nextIndex: index + 1, patch: { message: readNextFlagValue(argv, index, token) } };
  if (token === '--reason') return { nextIndex: index + 1, patch: { reason: readNextFlagValue(argv, index, token) } };
  if (token === '--scenario') return { nextIndex: index + 1, patch: { scenario: readNextFlagValue(argv, index, token) } };
  if (token === '--host') return { nextIndex: index + 1, patch: { host: readNextFlagValue(argv, index, token) } };
  if (token === '--brain-dir') return { nextIndex: index + 1, patch: { brainDir: path.resolve(readNextFlagValue(argv, index, token)) } };
  if (token.startsWith('-')) {
    throw new RangeError(`Flag desconhecida em aegis-commit: recebido "${token}", esperado -m/--scenario/--no-finops/--host/-- <arquivos>.`);
  }
  return { nextIndex: index, patch: { files: [...parsed.files, token] } };
}

/**
 * Faz o parse e validação estrita dos argumentos CLI de `aegis-commit.mjs` (GF-10).
 * @param {string[]} argv
 */
export function parseAegisCommitArgs(argv) {
  let state = {
    message: '', reason: '', scenario: 'issue', hotfix: false, noPostAuditIssue: false,
    noFinops: false, noAutoSync: false, strictPricing: false, json: false, host: undefined, brainDir: undefined, files: [],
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

function resolveHotfixContext(repoRoot, options) {
  if (options?.hotfix !== true) return { isHotfix: false, hotfixReason: '' };
  const tokenCheck = validateHotfixToken(repoRoot);
  if (!tokenCheck.valid) {
    throw new Error(`Hotfix bloqueado (fail-closed): ${tokenCheck.reason}`);
  }
  const hotfixReason = sanitizeAuditReason(options?.reason || tokenCheck.reason);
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

/**
 * Executa o fluxo completo de commit cirúrgico único com telemetria FinOps opcional e suporte a Hotfix Auditado (v2.5.0).
 * @param {{ repoRoot?: string; message: string; files: string[]; reason?: string; hotfix?: boolean; noPostAuditIssue?: boolean; scenario?: string; noFinops?: boolean; host?: string; brainDir?: string; claudeDir?: string; codexDir?: string; opencodeDir?: string; statePath?: string; historyDocPath?: string; jsonlPath?: string; conversationIds?: string[]; noAutoSync?: boolean; strictPricing?: boolean }} options
 */
export async function runAegisCommit(options) {
  const repoRoot = path.resolve(options?.repoRoot ?? process.cwd());
  const scenario = options?.scenario ?? 'issue';
  if (!ALLOWED_SCENARIOS.has(scenario)) {
    throw new RangeError(`Cenário inválido: recebido "${scenario}", esperado "issue" ou "epic".`);
  }
  const { trimmedMsg, validatedFiles } = validateCommitInputs({ repoRoot, message: options?.message, files: options?.files });
  const { isHotfix, hotfixReason } = resolveHotfixContext(repoRoot, options);
  const watermarkMod = await loadFinopsWatermarkModule();
  const targetDoc = path.resolve(options?.historyDocPath ?? path.join(repoRoot, 'docs', 'FINOPS_HISTORY.md'));
  const finopsOutcome = await collectOptionalFinopsDelta({ options, repoRoot, trimmedMsg, scenario, targetDoc, watermarkMod });
  const filesToStage = resolveStageList({ repoRoot, validatedFiles, finopsOutcome, targetDoc, watermarkMod });
  const finalMessage = buildFinalCommitMessage({ trimmedMsg, repoRoot, hotfix: isHotfix, hotfixReason });
  execGitSafe(repoRoot, ['add', '--', ...filesToStage]);
  const commitEnv = isHotfix ? { AEGIS_POST_COMMIT_ACTIVE: '1', AEGIS_HOTFIX_COMMIT: '1' } : { AEGIS_POST_COMMIT_ACTIVE: '1' };
  execGitSafe(repoRoot, ['commit', '-m', finalMessage], commitEnv);
  const head = (watermarkMod?.resolveHeadCommitInfo ?? fallbackResolveHeadInfo)(repoRoot);
  if (!options?.noFinops && head.hash && watermarkMod?.stampCommitHashInWatermark) {
    watermarkMod.stampCommitHashInWatermark({ repoRoot, statePath: options?.statePath, commitHash: head.hash });
  }
  const postAuditIssue = isHotfix
    ? finalizeHotfixPostCommit({ repoRoot, head, hotfixReason, filesToStage, noPostAuditIssue: options?.noPostAuditIssue })
    : null;
  return {
    committed: true, commitHash: head.hash, shortHash: head.shortHash, message: finalMessage,
    scenario, hotfix: isHotfix, postAuditIssue, stagedFiles: filesToStage, finops: finopsOutcome,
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
  process.stdout.write(`Commit ${outcome.shortHash} concluído (${outcome.stagedFiles.length} arquivo(s)) | ${finopsTag}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli().catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
