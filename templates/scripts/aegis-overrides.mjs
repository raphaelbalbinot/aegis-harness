#!/usr/bin/env node
// @ts-check
/**
 * templates/scripts/aegis-overrides.mjs — Motor de Overrides Auditados, Baseline & Onboarding Brownfield (v2.4.0)
 *
 * Centraliza estado local fora de `harness.config.json` (preservando trava F-07):
 *  - `commonGitDir/aegis-warn-override.json` (Modo Observação temporário com `expiresAt` <= 90d)
 *  - `gitDir/aegis-hotfix-token.json` (token de hotfix de uso único, TTL 15 min, ancorado em HEAD)
 *  - `commonGitDir/aegis-onboarding.json` (marcador de onboarding brownfield na 1ª conversa)
 *  - `.aegis-baseline.json` (inspeção e remoção com contagem prévia)
 *  - `scratch/aegis-audit-trail.jsonl` (trilha append-only de auditoria)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  readHeadShaOrUnborn,
  readJsonSafe,
  resolveGitDirs,
  writeJsonAtomic,
} from './aegis-runtime-core.mjs';

const MS_PER_MINUTE = 60 * 1000;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;
const MAX_REASON_LEN = 200;
const SCHEMA_VERSION = 1;

export const MAX_WARN_OVERRIDE_DAYS = 90;
export const HOTFIX_TOKEN_TTL_MS = 15 * MS_PER_MINUTE;
export const WARN_OVERRIDE_FILENAME = 'aegis-warn-override.json';
export const HOTFIX_TOKEN_FILENAME = 'aegis-hotfix-token.json';
export const ONBOARDING_FILENAME = 'aegis-onboarding.json';
export const AUDIT_TRAIL_REL_PATH = path.join('scratch', 'aegis-audit-trail.jsonl');

function parseFiniteIsoMs(rawIso) {
  if (typeof rawIso !== 'string' || !rawIso.trim()) return Number.NaN;
  return Date.parse(rawIso);
}

/**
 * Sanitiza motivo de auditoria removendo quebras de linha (previne injeção de trailers Git).
 * @param {string} rawReason
 * @returns {string}
 */
export function sanitizeAuditReason(rawReason) {
  return String(rawReason ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_REASON_LEN);
}

function isAutomatedSubagentEnv(env = process.env) {
  return env.AEGIS_SUBAGENT === '1' || env.AEGIS_NON_INTERACTIVE === '1';
}

function resolveOverrideFilePath(repoRoot, fileName, useCommonDir) {
  try {
    const dirs = resolveGitDirs(repoRoot);
    return path.join(useCommonDir ? dirs.commonGitDir : dirs.gitDir, fileName);
  } catch {
    return null;
  }
}

/**
 * Registra evento append-only em `scratch/aegis-audit-trail.jsonl`.
 * @param {string} repoRoot
 * @param {Record<string, any>} entry
 */
export function appendAuditTrailEntry(repoRoot, entry) {
  if (!repoRoot) return;
  const trailPath = path.join(path.resolve(repoRoot), AUDIT_TRAIL_REL_PATH);
  fs.mkdirSync(path.dirname(trailPath), { recursive: true });
  const payload = Object.assign(Object.create(null), {
    timestamp: new Date().toISOString(),
    ...entry,
  });
  fs.appendFileSync(trailPath, `${JSON.stringify(payload)}\n`, 'utf8');
}

/**
 * Lê `commonGitDir/aegis-warn-override.json` e valida expiração e teto máximo de 90 dias (fail-closed).
 * @param {string} repoRoot
 * @param {{ nowMs?: number }} [options]
 */
export function readActiveWarnOverride(repoRoot, options = {}) {
  const filePath = resolveOverrideFilePath(repoRoot, WARN_OVERRIDE_FILENAME, true);
  if (!filePath || !fs.existsSync(filePath)) return { active: false, expired: false };
  const parsed = readJsonSafe(filePath);
  if (!parsed || typeof parsed !== 'object') return { active: false, expired: false, invalid: true };
  const reason = sanitizeAuditReason(parsed.reason);
  const createdMs = parseFiniteIsoMs(parsed.createdAt);
  const expiresMs = parseFiniteIsoMs(parsed.expiresAt);
  const nowMs = options.nowMs ?? Date.now();
  if (!reason || !Number.isFinite(createdMs) || !Number.isFinite(expiresMs)) {
    return { active: false, expired: false, invalid: true };
  }
  const spanMs = expiresMs - createdMs;
  if (spanMs <= 0 || spanMs > MAX_WARN_OVERRIDE_DAYS * MS_PER_DAY) {
    return { active: false, expired: false, invalid: true };
  }
  if (nowMs >= expiresMs) {
    return { active: false, expired: true, reason, createdAt: parsed.createdAt, expiresAt: parsed.expiresAt };
  }
  return {
    active: true,
    expired: false,
    reason,
    createdAt: parsed.createdAt,
    expiresAt: parsed.expiresAt,
    remainingMs: expiresMs - nowMs,
    baselineCapturedAt: typeof parsed.baselineCapturedAt === 'string' ? parsed.baselineCapturedAt : null,
  };
}

/**
 * Grava override temporário de Modo Observação (`warn`) em `commonGitDir/aegis-warn-override.json`.
 * @param {{ repoRoot: string; reason: string; days: number; confirmHuman: boolean; baselineCapturedAt?: string | null; nowMs?: number; env?: NodeJS.ProcessEnv }} params
 */
export function setWarnOverride(params) {
  if (!params?.confirmHuman) {
    return { ok: false, reason: 'Confirmação humana explícita (--confirm-human) obrigatória para ativar Modo Observação temporário.' };
  }
  if (isAutomatedSubagentEnv(params.env)) {
    return { ok: false, reason: 'Emissão autônoma de Modo Observação bloqueada em subagente/ambiente não-interativo.' };
  }
  const cleanReason = sanitizeAuditReason(params.reason);
  if (!cleanReason) return { ok: false, reason: 'Informe um motivo não-vazio (--reason) para auditoria.' };
  const daysNum = Number(params.days);
  if (!Number.isFinite(daysNum) || daysNum <= 0 || daysNum > MAX_WARN_OVERRIDE_DAYS) {
    return { ok: false, reason: `Duração inválida: esperado entre 1 e ${MAX_WARN_OVERRIDE_DAYS} dias.` };
  }
  const filePath = resolveOverrideFilePath(params.repoRoot, WARN_OVERRIDE_FILENAME, true);
  if (!filePath) return { ok: false, reason: 'Repositório Git não encontrado.' };

  const nowMs = params.nowMs ?? Date.now();
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + daysNum * MS_PER_DAY).toISOString();
  const payload = {
    schemaVersion: SCHEMA_VERSION,
    mode: 'warn',
    reason: cleanReason,
    requestedVia: 'user_chat',
    createdAt,
    expiresAt,
    baselineCapturedAt: params.baselineCapturedAt ?? null,
  };
  writeJsonAtomic(filePath, payload);
  appendAuditTrailEntry(params.repoRoot, { event: 'warn_override_enabled', days: daysNum, reason: cleanReason, expiresAt });
  return { ok: true, filePath, ...payload };
}

/**
 * Encerra antecipadamente o Modo Observação temporário removendo `aegis-warn-override.json`.
 * @param {{ repoRoot: string; reason?: string }} params
 */
export function clearWarnOverride({ repoRoot, reason = 'encerrado manualmente' }) {
  const filePath = resolveOverrideFilePath(repoRoot, WARN_OVERRIDE_FILENAME, true);
  if (!filePath || !fs.existsSync(filePath)) return { ok: true, cleared: false };
  fs.unlinkSync(filePath);
  appendAuditTrailEntry(repoRoot, { event: 'warn_override_cleared', reason: sanitizeAuditReason(reason) || 'manual' });
  return { ok: true, cleared: true };
}

/**
 * Emite token de hotfix de uso único ancorado em `HEAD` (proibido em UNBORN e subagentes).
 * @param {{ repoRoot: string; reason: string; confirmHuman: boolean; ttlMs?: number; nowMs?: number; env?: NodeJS.ProcessEnv }} params
 */
export function issueHotfixToken(params) {
  if (!params?.confirmHuman) {
    return { ok: false, reason: 'Confirmação humana explícita (--confirm-human) obrigatória para hotfix emergencial.' };
  }
  if (isAutomatedSubagentEnv(params.env)) {
    return { ok: false, reason: 'Emissão autônoma de hotfix bloqueada em subagente/ambiente não-interativo (/goal).' };
  }
  const cleanReason = sanitizeAuditReason(params.reason);
  if (!cleanReason) return { ok: false, reason: 'Informe um motivo/incidente (--reason) para auditoria do hotfix.' };
  const headSha = readHeadShaOrUnborn(params.repoRoot);
  if (!headSha || headSha === 'UNBORN') {
    return { ok: false, reason: 'Hotfix emergencial recusado em repositório sem commit inicial (HEAD UNBORN).' };
  }
  const filePath = resolveOverrideFilePath(params.repoRoot, HOTFIX_TOKEN_FILENAME, false);
  if (!filePath) return { ok: false, reason: 'Repositório Git não encontrado.' };

  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = typeof params.ttlMs === 'number' && params.ttlMs > 0 && params.ttlMs <= HOTFIX_TOKEN_TTL_MS
    ? params.ttlMs
    : HOTFIX_TOKEN_TTL_MS;
  const payload = {
    schemaVersion: SCHEMA_VERSION,
    headSha,
    reason: cleanReason,
    confirmedByHuman: true,
    createdAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + ttlMs).toISOString(),
  };
  writeJsonAtomic(filePath, payload);
  appendAuditTrailEntry(params.repoRoot, { event: 'hotfix_token_issued', headSha, reason: cleanReason, expiresAt: payload.expiresAt });
  return { ok: true, filePath, ...payload };
}

/**
 * Valida token de hotfix em modo somente leitura (usado por PreToolUse e --pre-commit).
 * @param {string} repoRoot
 * @param {{ nowMs?: number }} [options]
 */
export function validateHotfixToken(repoRoot, options = {}) {
  const filePath = resolveOverrideFilePath(repoRoot, HOTFIX_TOKEN_FILENAME, false);
  if (!filePath || !fs.existsSync(filePath)) return { valid: false, reason: 'Token de hotfix ausente.' };
  const parsed = readJsonSafe(filePath);
  if (!parsed || typeof parsed !== 'object' || parsed.confirmedByHuman !== true) {
    return { valid: false, reason: 'Token de hotfix inválido ou sem confirmação humana.' };
  }
  const reason = sanitizeAuditReason(parsed.reason);
  const currentHead = readHeadShaOrUnborn(repoRoot);
  if (!reason || !currentHead || currentHead === 'UNBORN' || parsed.headSha !== currentHead) {
    return { valid: false, reason: 'Token de hotfix não corresponde ao HEAD atual.' };
  }
  const expiresMs = parseFiniteIsoMs(parsed.expiresAt);
  const nowMs = options.nowMs ?? Date.now();
  if (!Number.isFinite(expiresMs) || nowMs >= expiresMs) {
    return { valid: false, reason: 'Token de hotfix expirado.' };
  }
  return { valid: true, reason, headSha: parsed.headSha, createdAt: parsed.createdAt, expiresAt: parsed.expiresAt };
}

/**
 * Consome atomicamente o token de hotfix após commit bem-sucedido (`renameSync` -> `unlinkSync`).
 * @param {string} repoRoot
 */
export function consumeHotfixToken(repoRoot) {
  const filePath = resolveOverrideFilePath(repoRoot, HOTFIX_TOKEN_FILENAME, false);
  if (!filePath || !fs.existsSync(filePath)) return { consumed: false, token: null };
  const claimedPath = `${filePath}.consumed-${process.pid}-${Date.now()}`;
  try {
    fs.renameSync(filePath, claimedPath);
  } catch {
    return { consumed: false, token: null };
  }
  const token = readJsonSafe(claimedPath);
  try { fs.unlinkSync(claimedPath); } catch { /* limpeza best-effort */ }
  appendAuditTrailEntry(repoRoot, {
    event: 'hotfix_token_consumed',
    headSha: token?.headSha ?? '',
    reason: sanitizeAuditReason(token?.reason ?? ''),
  });
  return { consumed: true, token };
}

/**
 * Lê o marcador de onboarding brownfield em `commonGitDir/aegis-onboarding.json`.
 * @param {string} repoRoot
 */
export function readOnboardingState(repoRoot) {
  const filePath = resolveOverrideFilePath(repoRoot, ONBOARDING_FILENAME, true);
  if (!filePath || !fs.existsSync(filePath)) return { exists: false, brownfield: false, pending: false };
  const parsed = readJsonSafe(filePath);
  if (!parsed || typeof parsed !== 'object') return { exists: false, brownfield: false, pending: false };
  return {
    exists: true,
    brownfield: parsed.brownfield === true,
    pending: parsed.pending === true,
    installedAt: typeof parsed.installedAt === 'string' ? parsed.installedAt : null,
    completedAt: typeof parsed.completedAt === 'string' ? parsed.completedAt : null,
    chosenPreset: typeof parsed.chosenPreset === 'string' ? parsed.chosenPreset : null,
  };
}

/**
 * Grava o marcador inicial de onboarding brownfield (`commonGitDir/aegis-onboarding.json`).
 * @param {string} repoRoot
 * @param {{ brownfield?: boolean; pending?: boolean }} [state]
 */
export function writeOnboardingState(repoRoot, state = {}) {
  const filePath = resolveOverrideFilePath(repoRoot, ONBOARDING_FILENAME, true);
  if (!filePath) return { ok: false };
  const payload = {
    schemaVersion: SCHEMA_VERSION,
    brownfield: state.brownfield !== false,
    pending: state.pending !== false,
    installedAt: new Date().toISOString(),
    completedAt: null,
    chosenPreset: null,
  };
  writeJsonAtomic(filePath, payload);
  return { ok: true, filePath, ...payload };
}

/**
 * Marca o onboarding brownfield como concluído após escolha do usuário na 1ª conversa.
 * @param {{ repoRoot: string; chosenPreset: string }} params
 */
export function completeOnboarding({ repoRoot, chosenPreset }) {
  const filePath = resolveOverrideFilePath(repoRoot, ONBOARDING_FILENAME, true);
  if (!filePath) return { ok: false, reason: 'Repositório Git não encontrado.' };
  const current = readOnboardingState(repoRoot);
  const payload = {
    schemaVersion: SCHEMA_VERSION,
    brownfield: current.exists ? current.brownfield : true,
    pending: false,
    installedAt: current.installedAt ?? new Date().toISOString(),
    completedAt: new Date().toISOString(),
    chosenPreset: sanitizeAuditReason(chosenPreset) || 'enforce',
  };
  writeJsonAtomic(filePath, payload);
  appendAuditTrailEntry(repoRoot, { event: 'onboarding_completed', chosenPreset: payload.chosenPreset });
  return { ok: true, ...payload };
}

/**
 * Inspeciona `.aegis-baseline.json` no schema canônico de `audit-verify.mjs` (`{ schemaVersion, updatedAt, gates }`).
 * @param {string} repoRoot
 */
export function inspectBaselineStatus(repoRoot) {
  const baselinePath = path.join(path.resolve(repoRoot), '.aegis-baseline.json');
  if (!fs.existsSync(baselinePath)) {
    return { exists: false, updatedAt: null, totalFrozen: 0, gateCount: 0, gates: {} };
  }
  const parsed = readJsonSafe(baselinePath);
  const rawGates = parsed?.gates && typeof parsed.gates === 'object' ? parsed.gates : {};
  const gates = Object.create(null);
  let totalFrozen = 0;
  let gateCount = 0;
  for (const [key, val] of Object.entries(rawGates)) {
    if (typeof val === 'number' && Number.isInteger(val) && Number.isFinite(val) && val > 0) {
      gates[key] = val;
      totalFrozen += val;
      gateCount += 1;
    }
  }
  return {
    exists: true,
    updatedAt: typeof parsed?.updatedAt === 'string' ? parsed.updatedAt : null,
    totalFrozen,
    gateCount,
    gates,
  };
}

/**
 * Remove `.aegis-baseline.json` retornando a contagem prévia de violações congeladas.
 * @param {{ repoRoot: string; reason?: string }} params
 */
export function removeBaselineFile({ repoRoot, reason = 'removido pelo usuário' }) {
  const status = inspectBaselineStatus(repoRoot);
  const baselinePath = path.join(path.resolve(repoRoot), '.aegis-baseline.json');
  if (!status.exists) return { ok: true, removed: false, previousTotalFrozen: 0, previousGateCount: 0 };
  fs.unlinkSync(baselinePath);
  appendAuditTrailEntry(repoRoot, {
    event: 'baseline_removed',
    previousTotalFrozen: status.totalFrozen,
    previousGateCount: status.gateCount,
    reason: sanitizeAuditReason(reason) || 'manual',
  });
  return { ok: true, removed: true, previousTotalFrozen: status.totalFrozen, previousGateCount: status.gateCount };
}

function readCliFlagValue(argv, flag) {
  const idx = argv.indexOf(flag);
  return idx >= 0 && argv[idx + 1] && !argv[idx + 1].startsWith('--') ? argv[idx + 1] : '';
}

function dispatchOverridesSubcommand(cmd, argv, repoRoot) {
  const confirmHuman = argv.includes('--confirm-human');
  const reason = readCliFlagValue(argv, '--reason');
  if (cmd === 'warn-on') {
    const days = Number(readCliFlagValue(argv, '--days') || '14');
    return setWarnOverride({ repoRoot, reason, days, confirmHuman, baselineCapturedAt: readCliFlagValue(argv, '--baseline-at') || null });
  }
  if (cmd === 'warn-off') return clearWarnOverride({ repoRoot, reason: reason || 'encerrado via CLI' });
  if (cmd === 'hotfix-issue') return issueHotfixToken({ repoRoot, reason, confirmHuman });
  if (cmd === 'baseline-status') return { ok: true, ...inspectBaselineStatus(repoRoot) };
  if (cmd === 'baseline-remove') return removeBaselineFile({ repoRoot, reason: reason || 'removido via CLI' });
  if (cmd === 'onboarding-complete') return completeOnboarding({ repoRoot, chosenPreset: readCliFlagValue(argv, '--preset') || 'enforce' });
  return { ok: false, reason: `Subcomando desconhecido: ${cmd || '<vazio>'}. Use warn-on|warn-off|hotfix-issue|baseline-status|baseline-remove|onboarding-complete.` };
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

if (process.argv[1] && normalizeEntryPath(process.argv[1]) === normalizeEntryPath(fileURLToPath(import.meta.url))) {
  const argv = process.argv.slice(2);
  const rootFlag = readCliFlagValue(argv, '--root');
  const repoRoot = rootFlag ? path.resolve(rootFlag) : process.cwd();
  const res = dispatchOverridesSubcommand(argv[0] ?? '', argv, repoRoot);
  process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
  if (!res.ok) process.exit(1);
}
