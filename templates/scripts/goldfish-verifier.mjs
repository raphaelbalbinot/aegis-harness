/**
 * templates/scripts/goldfish-verifier.mjs
 *
 * Auditor determinístico poliglota de costura (exports/símbolos públicos test-only nas 10 stacks,
 * UI Smoke, sinais contextuais BDD/mutantes/assinaturas) e verificador síncrono Multi-IDE do
 * 2º Portão Goldfish (`--verify-goldfish` -> `goldfishApprovedAt`).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readGoldfishStrictSchema } from './aegis-modules.mjs';
import { appendAuditTrailEntry } from './aegis-overrides.mjs';
import { classifyRepoFile } from './aegis-project-topology.mjs';
import {
  readGateStamp,
  readHeadShaOrUnborn,
  readJsonSafe,
  recordGateStamp,
  resolveGitDir,
} from './aegis-runtime-core.mjs';
import { verifyHostReviewSession } from './finops-ide-adapters.mjs';
import { analyzeTestDiffIntegrity, formatTestIntegrityDossierSection } from './test-integrity-guard.mjs';

const CLOCK_SKEW_TOLERANCE_MS = 2000;
const MIN_SYMBOL_LEN = 3;
const MAX_UI_PREVIEW_ITEMS = 8;
const MIN_DOSSIER_HASH_PREFIX_LEN = 16;
const MAX_DOSSIER_HASH_HEX_LEN = 64;
const DEFAULT_MIN_DIFF_LINES_FOR_SIGNATURES = 400;
const MAX_SIGNATURE_FILES = 12;
const MAX_SIGNATURES_PER_FILE = 12;

const UI_FILE_REGEX = /\.(?:tsx|jsx|html|vue|svelte|css|scss)$/i;
const PROD_CODE_FILE_REGEX = /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|cs|dart|swift|php)$/i;
const TEST_DIR_OR_SPEC_REGEX = /(?:^|\/)(?:tests?|__tests__|spec|e2e)(?:\/|$)|\.(?:test|spec)\.[^.]+$|(?<=^|\/)test_[^/]+\.py$|_test\.(?:py|go|rs|dart)$/i;
const PASCAL_TEST_FILE_REGEX = /Tests?\.(?:java|kt|cs|swift|php)$/;
const ENTRYPOINT_BASENAME_REGEX = /^(?:index|main|lib|page|layout|route|loading|error|__init__|Program|Startup|Application)\.[^.]+$/i;
const GO_SKIP_SYMBOL_REGEX = /^(?:Test|Benchmark|Example|Fuzz|Main$)/;
const APPROVED_VERDICT_REGEX = /\b(?:APROVADO|APPROVED)\b/i;
const REJECTED_VERDICT_REGEX = /\b(?:REPROVADO|REJECTED)\b/i;
const SCRATCH_REL_PREFIX_REGEX = /^scratch(?:\/|$)/i;
const DOSSIER_HEX_TOKEN_REGEX = /(?<![0-9a-f])[0-9a-f]{16,64}(?![0-9a-f])/gi;
const SESSION_NOT_FOUND_REGEX = /^Sessão de revisão não encontrada/i;
const STATUS_ENTRY_RE = /^\s*(?:\?\?|[MADRCU?!]{1,2})\s+(.+)$/;
const PUBLIC_SIG_RE = new RegExp(
  [
    '^\\s*export\\s+(?:async\\s+)?(?:function|class|const|interface|type)\\s+[A-Za-z0-9_$]+[^\\n{;]*',
    '^\\s*(?:async\\s+)?def\\s+[A-Za-z0-9_]+\\s*\\([^)]*\\)',
    '^\\s*(?:public\\s+|open\\s+)?(?:final\\s+|abstract\\s+|sealed\\s+|data\\s+)?(?:class|interface|struct|enum|record|func|fun)\\s+[A-Za-z0-9_]+[^\\n{:]*',
    '^\\s*func\\s+[A-Za-z0-9_]+\\s*\\([^)]*\\)',
    '^\\s*pub\\s+(?:async\\s+)?(?:fn|struct|enum)\\s+[A-Za-z0-9_]+',
  ].join('|'),
  'gm',
);

const JS_TS_EXTS = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx']);
const JVM_CS_EXTS = new Set(['.java', '.kt', '.cs']);
const DART_KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'assert', 'main', 'void']);
const FALLBACK_DISCOVERY_HOSTS = ['claude', 'codex', 'opencode'];
const IGNORED_SCAN_DIRS = new Set([
  '.git', 'node_modules', '.next', 'dist', 'build', '.venv', 'venv', 'scratch',
  'workspace', 'coverage', '__pycache__', 'target', 'vendor', 'bin', 'obj', '.gradle', '.dart_tool',
]);

const EXPORT_PATTERNS = {
  js: /^\s*export\s+(?:async\s+)?(?:function|const|class|enum)\s+([A-Za-z_][A-Za-z0-9_]*)\b/,
  '.py': /^(?:async\s+)?(?:def|class)\s+([A-Za-z][A-Za-z0-9_]*)\b/,
  '.rs': /^\s*pub\s+(?:async\s+|unsafe\s+|const\s+)*(?:fn|struct|enum|trait)\s+([A-Za-z_][A-Za-z0-9_]*)\b/,
  '.go': /^(?:func|type)\s+([A-Z][A-Za-z0-9_]*)\b/,
  jvmCs: /^\s*public\s+(?:static\s+|final\s+|abstract\s+|sealed\s+|partial\s+|data\s+|open\s+)*(?:class|interface|enum|record|struct|fun)\s+([A-Za-z_][A-Za-z0-9_]*)\b/,
  ktTop: /^(?:(?:data|sealed|enum|open)\s+)*(?:class|interface|object|fun)\s+([A-Za-z_][A-Za-z0-9_]*)\b/,
  '.swift': /^\s*(?:public|open)\s+(?:final\s+)?(?:func|struct|class|enum|protocol|actor)\s+([A-Za-z_][A-Za-z0-9_]*)\b/,
  '.php': /^(?:(?:final|abstract|readonly)\s+)*(?:class|interface|trait|enum|function)\s+([A-Za-z_][A-Za-z0-9_]*)\b/,
  dartType: /^(?:(?:abstract|base|final|interface|sealed)\s+)*(?:class|mixin|enum)\s+([A-Za-z][A-Za-z0-9_]*)\b/,
  dartFn: /^(?:[A-Za-z_][A-Za-z0-9_<>?,\s]*\s+)([a-z][A-Za-z0-9_]*)\s*\(/,
};

function isTestOrSpecRelPath(normPath) {
  return classifyRepoFile(normPath).isTest || TEST_DIR_OR_SPEC_REGEX.test(normPath) || PASCAL_TEST_FILE_REGEX.test(normPath);
}

function isEligibleProductionFile(relFile) {
  const norm = relFile.replace(/\\/g, '/');
  if (!PROD_CODE_FILE_REGEX.test(norm) || isTestOrSpecRelPath(norm)) return false;
  return !ENTRYPOINT_BASENAME_REGEX.test(path.basename(norm));
}

function matchDartSymbol(code) {
  const typeHit = EXPORT_PATTERNS.dartType.exec(code)?.[1];
  if (typeHit) return typeHit;
  const fnHit = EXPORT_PATTERNS.dartFn.exec(code)?.[1] ?? '';
  return DART_KEYWORDS.has(fnHit) ? '' : fnHit;
}

function matchJvmCsSymbol(code, ext) {
  const pubHit = EXPORT_PATTERNS.jvmCs.exec(code)?.[1];
  if (pubHit) return pubHit;
  if (ext === '.kt') return EXPORT_PATTERNS.ktTop.exec(code)?.[1] ?? '';
  return '';
}

function matchExportSymbol(line, currentFile) {
  const code = line.slice(1);
  const ext = path.extname(currentFile).toLowerCase();
  if (JS_TS_EXTS.has(ext)) return EXPORT_PATTERNS.js.exec(code)?.[1] ?? '';
  if (JVM_CS_EXTS.has(ext)) return matchJvmCsSymbol(code, ext);
  if (ext === '.go') {
    const goSym = EXPORT_PATTERNS['.go'].exec(code)?.[1] ?? '';
    return GO_SKIP_SYMBOL_REGEX.test(goSym) ? '' : goSym;
  }
  if (ext === '.dart') return matchDartSymbol(code);
  return EXPORT_PATTERNS[ext]?.exec(code)?.[1] ?? '';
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
    if (PROD_CODE_FILE_REGEX.test(relPath) && !isTestOrSpecRelPath(relPath)) acc.push({ relPath, absPath });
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
 * Detecta novos símbolos exportados/públicos nas 10 stacks que possuem 0 consumidores em produção.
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
    if (trimmed && UI_FILE_REGEX.test(trimmed) && !isTestOrSpecRelPath(trimmed)) uiFiles.add(trimmed);
  }
  for (const line of String(diffContent ?? '').split(/\r?\n/)) {
    const match = line.match(/^\+\+\+\s+b\/(.+)$/);
    if (match && UI_FILE_REGEX.test(match[1]) && !isTestOrSpecRelPath(match[1])) uiFiles.add(match[1].trim());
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

function formatMutationSurvivorsSection(repoRoot) {
  let gitDir;
  try {
    gitDir = resolveGitDir(repoRoot);
  } catch {
    return '';
  }
  const report = readJsonSafe(path.join(gitDir, 'aegis-mutation-report.json'));
  if (!report || report.headSha !== readHeadShaOrUnborn(repoRoot)) return '';
  const survivors = Array.isArray(report.survivors) ? report.survivors : [];
  if (survivors.length === 0) return '';
  return [
    `### 🧬 Mutantes Sobreviventes para Avaliação Semântica (Score: ${report.scorePct}% — ${report.killed}/${report.total} mortos)`,
    ...survivors.map((s) => `- ⚠️ \`${s.file}:${s.line}\` — mutação \`${s.original}\` → \`${s.mutated}\` sobreviveu em \`${s.testFile}\`. Julgue se representa lacuna real de borda ou mutante equivalente.`),
  ].join('\n');
}

function extractTouchedSourceFiles(statusContent) {
  const files = [];
  for (const raw of String(statusContent ?? '').split(/\r?\n/)) {
    const match = STATUS_ENTRY_RE.exec(raw);
    if (!match) continue;
    const cleaned = match[1].trim().replace(/^"+|"+$/g, '').replace(/\\/g, '/');
    const rel = cleaned.includes(' -> ') ? cleaned.split(' -> ').pop()?.trim() ?? '' : cleaned;
    if (rel && PROD_CODE_FILE_REGEX.test(rel)) files.push(rel);
  }
  return files.slice(0, MAX_SIGNATURE_FILES);
}

function extractFilePublicSignatures(absPath) {
  if (!fs.existsSync(absPath)) return [];
  try {
    const matches = fs.readFileSync(absPath, 'utf8').match(PUBLIC_SIG_RE) ?? [];
    return matches.slice(0, MAX_SIGNATURES_PER_FILE).map((sig) => sig.trim().replace(/\s+/g, ' '));
  } catch {
    return [];
  }
}

function buildCompressedSignatureIndex({ repoRoot, statusContent, diffContent, minDiffLines = DEFAULT_MIN_DIFF_LINES_FOR_SIGNATURES }) {
  if (String(diffContent ?? '').split(/\r?\n/).length < minDiffLines) return '';
  const blocks = [];
  for (const relFile of extractTouchedSourceFiles(statusContent)) {
    const sigs = extractFilePublicSignatures(path.join(repoRoot, relFile));
    if (sigs.length > 0) blocks.push(`- \`${relFile}\`: ${sigs.map((s) => `\`${s}\``).join(' | ')}`);
  }
  return blocks.length > 0 ? ['### 🗺️ Índice Comprimido de Assinaturas Públicas (Diff Extenso)', ...blocks].join('\n') : '';
}

/**
 * Consolida sinais de integridade de testes (`BDD-ID`), mutantes sobreviventes e assinaturas para o `review.mjs`.
 * @param {{ root: string; statusContent: string; diffContent: string; planContent?: string; minDiffLinesForSignatures?: number }} options
 */
export function buildReviewContextSignalsSection(options) {
  const testReport = analyzeTestDiffIntegrity({
    repoRoot: options.root,
    diffText: options.diffContent,
    planText: options.planContent ?? '',
  });
  const testSection = formatTestIntegrityDossierSection(testReport);
  const mutationSection = formatMutationSurvivorsSection(options.root);
  const sigSection = buildCompressedSignatureIndex({
    repoRoot: options.root,
    statusContent: options.statusContent,
    diffContent: options.diffContent,
    minDiffLines: options.minDiffLinesForSignatures,
  });
  return [testSection, mutationSection, sigSection].filter(Boolean).join('\n\n');
}

function parseTimestampMs(raw) {
  if (typeof raw === 'number') return raw;
  const parsed = Date.parse(String(raw ?? ''));
  return Number.isNaN(parsed) ? 0 : parsed;
}

function hasCleanApprovedVerdict(text) {
  const normalized = String(text ?? '');
  return APPROVED_VERDICT_REGEX.test(normalized) && !REJECTED_VERDICT_REGEX.test(normalized);
}

function isInsideScratchDir(root, absTarget) {
  const resolvedRoot = path.resolve(root);
  const relPosix = path.relative(resolvedRoot, absTarget).replace(/\\/g, '/');
  if (SCRATCH_REL_PREFIX_REGEX.test(relPosix)) return true;
  if (!fs.existsSync(absTarget)) return false;
  try {
    const realRel = path.relative(fs.realpathSync(resolvedRoot), fs.realpathSync(absTarget)).replace(/\\/g, '/');
    return SCRATCH_REL_PREFIX_REGEX.test(realRel);
  } catch {
    return false;
  }
}

function verifyDossierHashEmbedded(root, verdictContent) {
  const dossierPath = path.join(root, 'scratch', 'review_prompt.md');
  if (!fs.existsSync(dossierPath)) {
    return { ok: false, reason: 'Dossiê scratch/review_prompt.md ausente: gere o dossiê com review.mjs antes de validar --verdict-file.' };
  }
  const fullSha256 = crypto.createHash('sha256').update(fs.readFileSync(dossierPath)).digest('hex');
  const tokens = verdictContent.match(DOSSIER_HEX_TOKEN_REGEX) ?? [];
  const matched = tokens.some((tok) => tok.length >= MIN_DOSSIER_HASH_PREFIX_LEN && tok.length <= MAX_DOSSIER_HASH_HEX_LEN && fullSha256.startsWith(tok.toLowerCase()));
  if (!matched) {
    return { ok: false, reason: `Arquivo de veredito externo não contém o SHA-256 de scratch/review_prompt.md (esperado >=16 hex de ${fullSha256.slice(0, MIN_DOSSIER_HASH_PREFIX_LEN)}...).` };
  }
  return { ok: true, dossierHash: fullSha256.slice(0, MIN_DOSSIER_HASH_PREFIX_LEN) };
}

function verifyExternalVerdictFile(verdictFile, root, dossierTs) {
  const absPath = path.isAbsolute(verdictFile) ? path.resolve(verdictFile) : path.resolve(root, verdictFile);
  if (isInsideScratchDir(root, absPath)) {
    return { ok: false, reason: 'Arquivo de veredito em scratch/ bloqueado (anti-autoaprovação): salve o veredito fora de scratch/ com o SHA-256 de scratch/review_prompt.md.' };
  }
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
    return { ok: false, reason: `Arquivo de veredito Goldfish não encontrado: ${absPath}` };
  }
  if (fs.statSync(absPath).mtimeMs < dossierTs - CLOCK_SKEW_TOLERANCE_MS) {
    return { ok: false, reason: 'Arquivo de veredito Goldfish é anterior ao dossiê atual.' };
  }
  const content = fs.readFileSync(absPath, 'utf8');
  const hashCheck = verifyDossierHashEmbedded(root, content);
  if (!hashCheck.ok) return hashCheck;
  if (!hasCleanApprovedVerdict(content)) {
    return { ok: false, reason: 'Arquivo de veredito Goldfish não contém APROVADO/APPROVED limpo (sem REPROVADO/REJECTED).' };
  }
  return { ok: true, verifier: `verdict-file:${path.basename(absPath)}`, model: 'external', dossierHash: hashCheck.dossierHash };
}

function verifySessionWithAutoDiscovery(sessionOpts) {
  const explicitHost = String(sessionOpts.host ?? '').trim().toLowerCase();
  if (explicitHost && explicitHost !== 'antigravity') {
    return verifyHostReviewSession({ ...sessionOpts, host: explicitHost });
  }
  const agRes = verifyHostReviewSession({ ...sessionOpts, host: 'antigravity' });
  if (agRes.ok || !SESSION_NOT_FOUND_REGEX.test(agRes.reason ?? '')) return agRes;
  for (const altHost of FALLBACK_DISCOVERY_HOSTS) {
    const altRes = verifyHostReviewSession({ ...sessionOpts, host: altHost });
    if (altRes.ok || !SESSION_NOT_FOUND_REGEX.test(altRes.reason ?? '')) return altRes;
  }
  return agRes;
}

function resolveSchemaIncompatibleFallback(opts, sessionRes) {
  if (readGoldfishStrictSchema(opts.root)) {
    return { ok: false, reason: `${sessionRes.reason} Bloqueado por goldfish.strictSchema: true em harness.config.json.` };
  }
  if (!opts.verdictFile) {
    return {
      ok: false,
      schemaIncompatible: true,
      reason: `${sessionRes.reason} Forneça --verdict-file <path> fora de scratch/ com SHA-256 do dossiê para fallback degradado.`,
    };
  }
  const verdictRes = verifyExternalVerdictFile(opts.verdictFile, opts.root, opts.dossierTs);
  if (!verdictRes.ok) return verdictRes;
  const warning = `Formato de log da IDE (${opts.host || 'auto'}) não reconhecido — Goldfish validado em fallback degradado via --verdict-file SHA-256. Atualize o Aegis Harness.`;
  process.stderr.write(`[WARN] ${warning}\n`);
  appendAuditTrailEntry(opts.root, {
    event: 'goldfish_schema_degraded_fallback',
    host: opts.host || 'auto',
    sessionId: opts.subagentId,
    verifier: verdictRes.verifier,
    dossierHash: verdictRes.dossierHash,
  });
  return { ...verdictRes, degradedSchemaFallback: true, warning };
}

function dispatchGoldfishCheck(opts) {
  if (opts.subagentId) {
    const sessionRes = verifySessionWithAutoDiscovery({
      host: opts.host,
      sessionId: opts.subagentId,
      rootDir: opts.root,
      parentModel: opts.parentModel,
      dossierTs: opts.dossierTs,
      brainDir: opts.brainDir,
      claudeDir: opts.claudeDir,
      codexDir: opts.codexDir,
      opencodeDir: opts.opencodeDir,
    });
    if (sessionRes.ok || !sessionRes.schemaIncompatible) return sessionRes;
    return resolveSchemaIncompatibleFallback(opts, sessionRes);
  }
  if (opts.verdictFile) return verifyExternalVerdictFile(opts.verdictFile, opts.root, opts.dossierTs);
  return { ok: false, reason: 'Informe --verify-goldfish <session-id> [--host <host>] ou --verdict-file <path>.' };
}

/**
 * Verifica de forma 100% síncrona a execução real do 2º Portão Goldfish e grava `goldfishApprovedAt` no carimbo (BDD-08, BDD-08b, GF-02).
 * @param {{ rootDir?: string; subagentId?: string; host?: string; parentModel?: string; verdictFile?: string; brainDir?: string; claudeDir?: string; codexDir?: string; opencodeDir?: string }} [options]
 * @returns {{ ok: boolean; reason?: string; verifier?: string; model?: string; dossierHash?: string }}
 */
export function verifyGoldfishVerdict(options = {}) {
  const root = path.resolve(options.rootDir ?? process.cwd());
  let stamp;
  try {
    stamp = readGateStamp(root);
  } catch {
    return { ok: false, reason: 'Repositório .git não encontrado.' };
  }
  if (!stamp) return { ok: false, reason: 'Carimbo ausente: rode audit-verify e review antes de --verify-goldfish.' };
  const dossierTs = parseTimestampMs(stamp.reviewDossierGeneratedAt);
  if (!dossierTs) return { ok: false, reason: 'Carimbo reviewDossierGeneratedAt ausente.' };

  const check = dispatchGoldfishCheck({ ...options, root, dossierTs });
  if (!check.ok) return check;
  recordGateStamp(root, 'goldfishApprovedAt', {
    goldfishVerifier: check.verifier,
    goldfishModel: check.model,
    ...(check.degradedSchemaFallback ? { degradedSchemaFallback: true } : {}),
  });
  return check;
}
