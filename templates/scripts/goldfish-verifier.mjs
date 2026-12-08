/**
 * templates/scripts/goldfish-verifier.mjs
 *
 * Auditor determinístico de costura (exports test-only, UI Smoke) e verificador
 * criptográfico do 2º Portão Goldfish (`--verify-goldfish` -> `goldfishApprovedAt`).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { recordGateStamp } from './aegis-hook-guard.mjs';

const CLOCK_SKEW_TOLERANCE_MS = 2000;
const MIN_SYMBOL_LEN = 3;
const MAX_UI_PREVIEW_ITEMS = 8;
const UI_FILE_REGEX = /\.(?:tsx|jsx|html|vue|svelte|css|scss)$/i;
const PROD_CODE_FILE_REGEX = /\.(?:ts|tsx|js|jsx|mjs|cjs|py)$/i;
const TEST_OR_SPEC_PATH_REGEX = /(?:^|\/)(?:tests?|__tests__|spec)(?:\/|$)|\.(?:test|spec)\.[^.]+$/i;
const ENTRYPOINT_BASENAME_REGEX = /^(?:index|main|page|layout|route|loading|error|__init__)\.[^.]+$/i;
const FAST_TIER_MODEL_REGEX = /\b(?:flash_lite|flash-lite|flash|haiku|codex-mini)\b/i;
const SAFE_SUBAGENT_ID_REGEX = /^[A-Za-z0-9._-]+$/;
const IGNORED_SCAN_DIRS = new Set([
  '.git', 'node_modules', '.next', 'dist', 'build', '.venv', 'venv', 'scratch', 'workspace', 'coverage', '__pycache__',
]);

function isEligibleProductionFile(relFile) {
  const norm = relFile.replace(/\\/g, '/');
  if (!PROD_CODE_FILE_REGEX.test(norm) || TEST_OR_SPEC_PATH_REGEX.test(norm)) return false;
  return !ENTRYPOINT_BASENAME_REGEX.test(path.basename(norm));
}

function matchExportSymbol(line, currentFile) {
  const jsMatch = line.match(/^\+\s*export\s+(?:async\s+)?(?:function|const|class)\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
  if (jsMatch) return jsMatch[1];
  if (!currentFile.endsWith('.py')) return '';
  const pyMatch = line.match(/^\+(?:async\s+)?(?:def|class)\s+([A-Za-z][A-Za-z0-9_]*)\b/);
  return pyMatch?.[1] ?? '';
}

function extractAddedExportSymbols(diffContent) {
  const added = [];
  let currentFile = '';
  for (const line of String(diffContent ?? '').split(/\r?\n/)) {
    const fileMatch = line.match(/^\+\+\+\s+b\/(.+)$/);
    if (fileMatch) {
      currentFile = fileMatch[1].trim();
      continue;
    }
    if (!currentFile || !isEligibleProductionFile(currentFile) || !line.startsWith('+') || line.startsWith('+++')) continue;
    const symbol = matchExportSymbol(line, currentFile);
    if (symbol.length >= MIN_SYMBOL_LEN && !symbol.startsWith('_')) added.push({ file: currentFile, symbol });
  }
  return added;
}

function collectProductionSourceFiles(dirPath, rootDir, acc = []) {
  if (!fs.existsSync(dirPath)) return acc;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const absPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED_SCAN_DIRS.has(entry.name)) collectProductionSourceFiles(absPath, rootDir, acc);
      continue;
    }
    const relPath = path.relative(rootDir, absPath).replace(/\\/g, '/');
    if (PROD_CODE_FILE_REGEX.test(relPath) && !TEST_OR_SPEC_PATH_REGEX.test(relPath)) acc.push({ relPath, absPath });
  }
  return acc;
}

function readProductionCorpus(root) {
  const contentByRel = new Map();
  for (const prodFile of collectProductionSourceFiles(root, root)) {
    try {
      contentByRel.set(prodFile.relPath, fs.readFileSync(prodFile.absPath, 'utf8'));
    } catch {
      // ignora arquivo ilegível
    }
  }
  return contentByRel;
}

function hasExternalProductionReference(item, contentByRel) {
  const symRegex = new RegExp(`\\b${item.symbol}\\b`);
  for (const [relPath, text] of contentByRel.entries()) {
    if (relPath !== item.file && symRegex.test(text)) return true;
  }
  return false;
}

/**
 * Detecta novos símbolos exportados no diff que possuem 0 consumidores em arquivos de produção.
 * @param {string} root
 * @param {string} diffContent
 * @returns {Array<{ file: string; symbol: string }>}
 */
export function detectTestOnlyExports(root, diffContent) {
  const candidates = extractAddedExportSymbols(diffContent);
  if (candidates.length === 0) return [];
  const contentByRel = readProductionCorpus(root);
  const seen = new Set();
  const orphans = [];
  for (const item of candidates) {
    const key = `${item.file}::${item.symbol}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!hasExternalProductionReference(item, contentByRel)) orphans.push(item);
  }
  return orphans;
}

/**
 * Detecta arquivos de UI alterados no status ou diff para cobrar validação em navegador real.
 * @param {string} statusContent
 * @param {string} diffContent
 * @returns {string[]}
 */
export function detectUiFilesTouched(statusContent, diffContent) {
  const uiFiles = new Set();
  for (const line of String(statusContent ?? '').split(/\r?\n/)) {
    const trimmed = line.trim().replace(/^[A-Z?]{1,2}\s+/, '');
    if (trimmed && UI_FILE_REGEX.test(trimmed) && !TEST_OR_SPEC_PATH_REGEX.test(trimmed)) uiFiles.add(trimmed);
  }
  for (const line of String(diffContent ?? '').split(/\r?\n/)) {
    const match = line.match(/^\+\+\+\s+b\/(.+)$/);
    if (match && UI_FILE_REGEX.test(match[1]) && !TEST_OR_SPEC_PATH_REGEX.test(match[1])) uiFiles.add(match[1].trim());
  }
  return Array.from(uiFiles);
}

/**
 * Formata a seção determinística de auditoria de costura e UI Smoke para `scratch/review_prompt.md`.
 * @param {string} root
 * @param {string} statusContent
 * @param {string} diffContent
 * @returns {string}
 */
export function buildWiringAndUiAuditSection(root, statusContent, diffContent) {
  const orphans = detectTestOnlyExports(root, diffContent);
  const uiFiles = detectUiFilesTouched(statusContent, diffContent);
  const lines = orphans.length > 0
    ? [
        '⚠️ **ALERTA `ORPHAN_PRODUCTION_EXPORT` (Símbolos novos sem consumidor em produção — apenas em testes):**',
        ...orphans.map((orphan) => `- \`${orphan.symbol}\` em \`${orphan.file}\` (0 importadores em produção — verifique costura/wiring!)`),
      ]
    : ['- Wiring de exports novos: OK (0 exports test-only detectados no diff).'];
  if (uiFiles.length > 0) {
    lines.push(`⚠️ **UI SMOKE OBRIGATÓRIO (${uiFiles.length} arquivo(s) de UI alterado(s)):** ${uiFiles.slice(0, MAX_UI_PREVIEW_ITEMS).join(', ')}`);
    lines.push('- Exigir evidência de validação em navegador real (`chrome-devtools-mcp` clicando nos fluxos principais com 0 erros de console ou teste E2E).');
  }
  return lines.join('\n');
}

function parseTimestampMs(raw) {
  if (typeof raw === 'number') return raw;
  const parsed = Date.parse(String(raw ?? ''));
  return Number.isNaN(parsed) ? 0 : parsed;
}

function resolveGitDirSafe(root) {
  const dotGit = path.join(root, '.git');
  if (!fs.existsSync(dotGit)) return null;
  if (fs.statSync(dotGit).isDirectory()) return dotGit;
  const match = fs.readFileSync(dotGit, 'utf8').match(/^gitdir:\s*(.+)$/im);
  return match ? path.resolve(root, match[1].trim()) : null;
}

function decodeMessageArg(rawVal) {
  const str = String(rawVal ?? '');
  try {
    const parsed = JSON.parse(str);
    return typeof parsed === 'string' ? parsed : str;
  } catch {
    return str;
  }
}

function inspectToolCallsForDossierAndVerdict(toolCalls) {
  let readDossier = false;
  let sendMessageVerdict = '';
  for (const call of Array.isArray(toolCalls) ? toolCalls : []) {
    const name = String(call?.name ?? '');
    const argsJson = JSON.stringify(call?.args ?? {});
    if (name !== 'send_message' && /review_prompt/i.test(argsJson)) readDossier = true;
    if (name === 'send_message') {
      const msg = decodeMessageArg(call?.args?.Message ?? call?.args?.message ?? '');
      if (msg.trim()) sendMessageVerdict = msg;
    }
  }
  return { readDossier, sendMessageVerdict };
}

function isAssistantNarrativeEntry(entry) {
  if (entry.type === 'GENERIC' || entry.source === 'SYSTEM' || entry.type === 'SYSTEM_MESSAGE') return false;
  return entry.type === 'PLANNER_RESPONSE' || entry.role === 'assistant' || entry.source === 'MODEL';
}

function inspectTranscriptEntries(transcriptPath) {
  let readDossier = false;
  let lastModel = '';
  let lastAssistantText = '';
  let lastSendMessage = '';
  for (const line of fs.readFileSync(transcriptPath, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.source === 'SYSTEM' || entry.type === 'SYSTEM_MESSAGE') continue;
    if (entry.model) lastModel = String(entry.model);
    const tcInfo = inspectToolCallsForDossierAndVerdict(entry.tool_calls);
    if (tcInfo.readDossier) readDossier = true;
    if (tcInfo.sendMessageVerdict) lastSendMessage = tcInfo.sendMessageVerdict;
    if (isAssistantNarrativeEntry(entry) && typeof entry.content === 'string' && entry.content.trim()) {
      lastAssistantText = entry.content;
      if (/review_prompt/i.test(entry.content)) readDossier = true;
    }
  }
  return { readDossier, lastModel, verdictText: lastSendMessage || lastAssistantText };
}

function hasCleanApprovedVerdict(text) {
  const upper = String(text ?? '').toUpperCase();
  return /\bAPROVADO\b/.test(upper) && !/\bREPROVADO\b/.test(upper);
}

function resolveTranscriptPath(baseBrain, subagentId) {
  const logsDir = path.join(baseBrain, subagentId, '.system_generated', 'logs');
  const fullPath = path.join(logsDir, 'transcript_full.jsonl');
  return fs.existsSync(fullPath) ? fullPath : path.join(logsDir, 'transcript.jsonl');
}

function verifySubagentTranscript(subagentId, brainDir, dossierTs) {
  if (!SAFE_SUBAGENT_ID_REGEX.test(subagentId) || subagentId.includes('..')) {
    return { ok: false, reason: `Identificador de subagente inválido (path traversal bloqueado): ${subagentId}` };
  }
  const baseBrain = brainDir ? path.resolve(brainDir) : path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
  const transcriptPath = resolveTranscriptPath(baseBrain, subagentId);
  if (!fs.existsSync(transcriptPath)) return { ok: false, reason: `Transcript do subagente Goldfish não encontrado: ${transcriptPath}` };
  if (fs.statSync(transcriptPath).mtimeMs < dossierTs - CLOCK_SKEW_TOLERANCE_MS) {
    return { ok: false, reason: 'Transcript do subagente Goldfish é anterior ao dossiê atual.' };
  }
  const { readDossier, lastModel, verdictText } = inspectTranscriptEntries(transcriptPath);
  if (!readDossier) return { ok: false, reason: 'Subagente Goldfish não leu scratch/review_prompt.md.' };
  if (lastModel && FAST_TIER_MODEL_REGEX.test(lastModel)) {
    return { ok: false, reason: `2º Goldfish bloqueado em modelo rápido (${lastModel}). Use perfil reasoning (pro/inherit).` };
  }
  if (!hasCleanApprovedVerdict(verdictText)) {
    return { ok: false, reason: 'Veredito final do subagente Goldfish não está APROVADO (ou contém REPROVADO).' };
  }
  return { ok: true, verifier: `subagent:${subagentId}`, model: lastModel };
}

function verifyExternalVerdictFile(verdictFile, root, dossierTs) {
  const absPath = path.isAbsolute(verdictFile) ? verdictFile : path.resolve(root, verdictFile);
  if (!fs.existsSync(absPath)) return { ok: false, reason: `Arquivo de veredito Goldfish não encontrado: ${absPath}` };
  if (fs.statSync(absPath).mtimeMs < dossierTs - CLOCK_SKEW_TOLERANCE_MS) {
    return { ok: false, reason: 'Arquivo de veredito Goldfish é anterior ao dossiê atual.' };
  }
  if (!hasCleanApprovedVerdict(fs.readFileSync(absPath, 'utf8'))) {
    return { ok: false, reason: 'Arquivo de veredito Goldfish não contém APROVADO limpo (sem REPROVADO).' };
  }
  return { ok: true, verifier: `verdict-file:${path.basename(absPath)}`, model: 'external' };
}

function dispatchGoldfishCheck({ root, subagentId, verdictFile, brainDir, dossierTs }) {
  if (subagentId) return verifySubagentTranscript(subagentId, brainDir, dossierTs);
  if (verdictFile) return verifyExternalVerdictFile(verdictFile, root, dossierTs);
  return { ok: false, reason: 'Informe --verify-goldfish <subagent-id> ou --verdict-file <path>.' };
}

/**
 * Verifica a execução real do 2º Portão Goldfish e grava `goldfishApprovedAt` no carimbo.
 * @param {{ rootDir?: string; subagentId?: string; verdictFile?: string; brainDir?: string }} options
 * @returns {{ ok: boolean; reason?: string; verifier?: string; model?: string }}
 */
export function verifyGoldfishVerdict({ rootDir, subagentId, verdictFile, brainDir }) {
  const root = rootDir ?? process.cwd();
  const gitDir = resolveGitDirSafe(root);
  if (!gitDir) return { ok: false, reason: 'Repositório .git não encontrado.' };
  const stampPath = path.join(gitDir, 'aegis-gate-stamp.json');
  if (!fs.existsSync(stampPath)) return { ok: false, reason: 'Carimbo ausente: rode audit-verify e review antes de --verify-goldfish.' };
  const stamp = JSON.parse(fs.readFileSync(stampPath, 'utf8'));
  const dossierTs = parseTimestampMs(stamp.reviewDossierGeneratedAt);
  if (!dossierTs) return { ok: false, reason: 'Carimbo reviewDossierGeneratedAt ausente.' };

  const check = dispatchGoldfishCheck({ root, subagentId, verdictFile, brainDir, dossierTs });
  if (!check.ok) return check;

  recordGateStamp(root, 'goldfishApprovedAt');
  const refreshed = JSON.parse(fs.readFileSync(stampPath, 'utf8'));
  refreshed.goldfishVerifier = check.verifier;
  fs.writeFileSync(stampPath, JSON.stringify(refreshed, null, 2), 'utf8');
  return check;
}
