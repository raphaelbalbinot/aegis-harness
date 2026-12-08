#!/usr/bin/env node
/**
 * templates/scripts/aegis-hook-guard.mjs — Fiscal Determinístico Multi-IDE do Aegis Harness
 *
 * Protege `PreToolUse` (Antigravity, Claude Code, Cursor), `--pre-commit` e `--check-rules`
 * com política fail-closed, Goldfish universal (I-01) e verificação criptográfica de blobs (GF-01/GF-06).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BYTES_PER_KB = 1024;
const RULE_BUDGET_KB = 22;
const SKILLS_WARN_TOKEN_THRESHOLD = 16000;
const DRAFT_HEADER_LINES = 5;
const MIN_CONFIDENCE_PCT = 95;
const MIN_MULTI_SLICE_COUNT = 2;
const MIN_DAG_SLICES_FOR_BDD_CHECK = 3;
const BLOB_SHA_HEX_LEN = 40;

export const MAX_RULE_FILE_BYTES = RULE_BUDGET_KB * BYTES_PER_KB;
export const DELETED_BLOB_SHA = '0'.repeat(BLOB_SHA_HEX_LEN);

const PROTECTED_GUARDRAIL_SUFFIXES = [
  '.git/aegis-gate-stamp.json',
  '.git/hooks/',
  '.agents/hooks.json',
  '.agent/hooks.json',
  '.agents/scripts/',
  '.agent/scripts/',
  '.claude/settings.json',
  '.cursor/hooks.json',
  'harness.config.json',
  'scripts/aegis-hook-guard.',
  'scripts/audit-verify.',
  'scripts/review.',
  'scripts/goldfish-verifier.',
  'scripts/goldfish_verifier.',
  'scripts/living-docs-check.',
  'scripts/test-integrity-guard.',
  'scripts/mcp-config-audit.',
  'scripts/aegis-diff-mutator.',
  'scripts/review-context-signals.',
];
const CONFIDENCE_GATE_HEADING_RE = /^##\s+(?:[^\p{L}\p{N}]*\s*)?(?:Confidence Gate|Grau de Confian[cç]a)/imu;
const COLD_SPEC_HEADING_RE = /^##\s+(?:[^\p{L}\p{N}]*\s*)?(?:Relat[oó]rio\s+)?Cold Spec Review/imu;
const DEPENDENCY_GRAPH_HEADING_RE = /^##\s+(?:[^\p{L}\p{N}]*\s*)?(?:Grafo de Depend[eê]ncias|Dependency Graph)/imu;
const COLD_SPEC_EVIDENCE_RE = /GF-01|\b(?:APROVADO|APPROVED)\b/i;
const HUMAN_DECISION_BLOCKER_RE = /(?:❓\s*)?Requer decis[aã]o humana|Requires human decision/i;
const FINOPS_HISTORY_REL_PATH = 'docs/FINOPS_HISTORY.md';
const FINOPS_ADDED_ROW_RE = /^\+\|\s*\d{4}-\d{2}-\d{2}\s*\|/;
const DOC_OR_CHORE_STAGED_RE = /^(?:docs\/.+|\.agents?\/rules\/.+|README[^/]*\.md|CHANGELOG\.md|LICENSE(?:\.[^/]+)?|\.gitignore|\.editorconfig|.*\.md)$/i;
const GOVERNANCE_STAGED_RE = /^(?:AGENTS\.md|CLAUDE\.md|harness\.config\.json|\.github\/workflows\/.*|\.agents?\/(?:hooks\.json|scripts\/.*)|\.claude\/settings\.json|\.cursor\/hooks\.json|scripts\/.*)$/i;
const WRITE_TOOL_NAMES = new Set([
  'write_file',
  'edit_file',
  'multi_edit_file',
  'Write',
  'Edit',
  'MultiEdit',
]);
const PRE_PLAN_ALLOWED_DIR_RE = /^(?:docs|scratch|workspace|\.agents?|\.claude|\.cursor|\.opencode|\.kiro|\.github)\//i;
const PRE_PLAN_ALLOWED_FILE_RE = /^(?:implementation_plan\.md|README[^/]*\.md|CHANGELOG\.md|\.gitignore)$/i;

function runGitSafe(args, cwd, inputText) {
  try {
    return execFileSync('git', args, {
      cwd,
      input: inputText,
      encoding: 'utf8',
      stdio: [inputText !== undefined ? 'pipe' : 'ignore', 'pipe', 'ignore'],
      shell: false,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`Falha ao executar git ${args[0]} em ${cwd}: ${detail}`, { cause: err });
  }
}

function readJsonOrNull(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'json_parse_warn', filePath, error: String(err) })}\n`);
    }
    return null;
  }
}

/**
 * Resolve o diretório raiz do repositório Git a partir de um diretório inicial.
 * Exemplo: const root = resolveRepoRoot(process.cwd());
 * @param {string} [startDir]
 */
export function resolveRepoRoot(startDir = process.cwd()) {
  const resolvedStart = path.resolve(startDir);
  if (fs.existsSync(path.join(resolvedStart, '.git'))) return resolvedStart;
  try {
    return runGitSafe(['rev-parse', '--show-toplevel'], resolvedStart).trim();
  } catch (err) {
    if (err instanceof Error && process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'repo_root_fallback', startDir: resolvedStart })}\n`);
    }
    return resolvedStart;
  }
}

/**
 * Resolve com contenção de segurança o diretório `.git` (incluindo Git worktrees `gitdir:`).
 * Exemplo: const gitDir = resolveGitDir(repoRoot);
 * @param {string} repoRoot
 */
export function resolveGitDir(repoRoot) {
  const gitPath = path.join(repoRoot, '.git');
  if (!fs.existsSync(gitPath)) {
    throw new Error(`Diretório .git ausente: recebido repoRoot=${repoRoot}, esperado repositório Git inicializado.`);
  }
  if (fs.statSync(gitPath).isDirectory()) return gitPath;

  const pointerText = fs.readFileSync(gitPath, 'utf8').trim();
  if (!pointerText.startsWith('gitdir:')) {
    throw new Error(`Ponteiro .git inválido em ${gitPath}: recebido "${pointerText.slice(0, 32)}", esperado prefixo "gitdir:".`);
  }
  const resolvedTarget = path.resolve(repoRoot, pointerText.slice('gitdir:'.length).trim());
  const normTarget = resolvedTarget.replace(/\\/g, '/');
  const normRoot = path.resolve(repoRoot).replace(/\\/g, '/');
  const insideRepoOrWorktree = normTarget.startsWith(`${normRoot}/`) || normTarget.includes('/.git/worktrees/');
  if (!insideRepoOrWorktree) {
    throw new Error(`Traversal inseguro em gitdir: recebido ${resolvedTarget}, esperado caminho contido em ${repoRoot} ou .git/worktrees.`);
  }
  return resolvedTarget;
}

function parsePorcelainStatusEntries(statusOut, repoRoot) {
  const existingPaths = [];
  /** @type {Record<string, string>} */
  const blobMap = {};
  const unquote = (raw) => (raw.startsWith('"') ? JSON.parse(raw) : raw).replace(/\\/g, '/');
  for (const line of statusOut.split(/\r?\n/)) {
    if (line.length < 4) continue;
    const statusXY = line.slice(0, 2);
    const rawRel = line.slice(3);
    if (statusXY.includes('R') && rawRel.includes(' -> ')) {
      const [oldRaw, newRaw] = rawRel.split(' -> ');
      blobMap[unquote(oldRaw)] = DELETED_BLOB_SHA;
      const newClean = unquote(newRaw);
      if (fs.existsSync(path.join(repoRoot, newClean))) existingPaths.push(newClean);
      continue;
    }
    const cleanRel = unquote(rawRel);
    if (statusXY.includes('D') || !fs.existsSync(path.join(repoRoot, cleanRel))) {
      blobMap[cleanRel] = DELETED_BLOB_SHA;
    } else {
      existingPaths.push(cleanRel);
    }
  }
  return { existingPaths, blobMap };
}

/**
 * Computa o mapa `{ [relPath]: blobSha }` via `git hash-object --stdin-paths` (GF-01 / GF-06).
 * Exemplo: const blobs = computeWorkspaceBlobMap(process.cwd());
 * @param {string} repoRoot
 */
export function computeWorkspaceBlobMap(repoRoot) {
  let statusOut = '';
  try {
    statusOut = runGitSafe(['status', '--porcelain', '-uall'], repoRoot);
  } catch (err) {
    if (err instanceof Error && process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'porcelain_skip', repoRoot })}\n`);
    }
    return {};
  }
  const { existingPaths, blobMap } = parsePorcelainStatusEntries(statusOut, repoRoot);
  if (existingPaths.length === 0) return blobMap;

  try {
    const hashOut = runGitSafe(['hash-object', '--stdin-paths'], repoRoot, `${existingPaths.join('\n')}\n`);
    const hashes = hashOut.trim().split(/\r?\n/);
    existingPaths.forEach((relFile, idx) => {
      if (hashes[idx]) blobMap[relFile] = hashes[idx].trim();
    });
  } catch (err) {
    if (err instanceof Error && process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'hash_object_warn', error: err.message })}\n`);
    }
  }
  return blobMap;
}

function readHeadShaOrUnborn(repoRoot) {
  try {
    return runGitSafe(['rev-parse', 'HEAD'], repoRoot).trim();
  } catch (err) {
    if (err instanceof Error && process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'unborn_head', repoRoot })}\n`);
    }
    return 'UNBORN';
  }
}

/**
 * Grava carimbo determinístico (`auditVerifyPassedAt` ou `reviewDossierGeneratedAt`) com `verifiedBlobs`.
 * Exemplo: recordGateStamp(process.cwd(), 'auditVerifyPassedAt');
 * @param {string} repoRoot
 * @param {'auditVerifyPassedAt' | 'reviewDossierGeneratedAt' | string} stampField
 */
export function recordGateStamp(repoRoot, stampField, extraFields = undefined) {
  const gitDir = resolveGitDir(repoRoot);
  const stampPath = path.join(gitDir, 'aegis-gate-stamp.json');
  const headSha = readHeadShaOrUnborn(repoRoot);
  const verifiedBlobs = computeWorkspaceBlobMap(repoRoot);
  const previous = readJsonOrNull(stampPath);
  const baseStamp = previous && previous.headSha === headSha ? { ...previous } : {};

  baseStamp.headSha = headSha;
  baseStamp[stampField] = new Date().toISOString();
  if (extraFields && typeof extraFields === 'object') Object.assign(baseStamp, extraFields);
  if (stampField === 'auditVerifyPassedAt' || stampField === 'reviewDossierGeneratedAt') {
    baseStamp.verifiedBlobs = verifiedBlobs;
  }
  if (stampField === 'auditVerifyPassedAt') baseStamp.auditVerifyBlobs = verifiedBlobs;
  if (stampField === 'reviewDossierGeneratedAt') {
    baseStamp.reviewVerifiedBlobs = verifiedBlobs;
    delete baseStamp.goldfishApprovedAt;
    delete baseStamp.goldfishVerifier;
  }
  fs.writeFileSync(stampPath, JSON.stringify(baseStamp, null, 2), 'utf8');
}

function isLegacyTopLevelPlanEntry(key, entry) {
  if (key === 'plans' || key === 'slices') return false;
  return Boolean(entry && typeof entry === 'object' && Array.isArray(entry.files));
}

function extractActiveIssueEntries(rawRegistry) {
  /** @type {Record<string, { files?: string[] }>} */
  const merged = { ...(rawRegistry.plans ?? {}) };
  for (const [key, entry] of Object.entries(rawRegistry)) {
    if (isLegacyTopLevelPlanEntry(key, entry)) merged[key] = entry;
  }
  return merged;
}

function findMatchedFilesInSpec(specFiles, errorOutput) {
  return (specFiles ?? []).filter((relFile) => {
    const posixFile = relFile.replace(/\\/g, '/');
    return errorOutput.includes(posixFile) || errorOutput.includes(path.basename(posixFile));
  });
}

function collectMatchingParallelFiles(issueMap, errorOutput, currentIssueId) {
  const conflictingIssues = new Set();
  const matchedFiles = new Set();
  for (const [issueId, spec] of Object.entries(issueMap)) {
    if (currentIssueId && String(issueId) === String(currentIssueId)) continue;
    for (const relFile of findMatchedFilesInSpec(spec.files, errorOutput)) {
      conflictingIssues.add(issueId);
      matchedFiles.add(relFile);
    }
  }
  return { conflictingIssues: Array.from(conflictingIssues), matchedFiles: Array.from(matchedFiles) };
}

/**
 * Diagnostica se uma falha de gate tem interseção com arquivos de outra Issue paralela ativa.
 * Exemplo: const diag = diagnoseParallelIssueBlocker(root, stderrText, '42');
 * @param {string} repoRoot
 * @param {string} [errorOutput]
 * @param {string} [currentIssueId]
 */
export function diagnoseParallelIssueBlocker(repoRoot, errorOutput = '', currentIssueId = '') {
  if (!errorOutput) return { blockedByParallelIssue: false };
  const gitDir = fs.existsSync(path.join(repoRoot, '.git')) ? resolveGitDir(repoRoot) : path.join(repoRoot, '.git');
  const rawRegistry = readJsonOrNull(path.join(gitDir, 'active-plans.json'));
  if (!rawRegistry) return { blockedByParallelIssue: false };

  const issueMap = extractActiveIssueEntries(rawRegistry);
  if (Object.keys(issueMap).length <= 1 && !currentIssueId) return { blockedByParallelIssue: false };
  const { conflictingIssues, matchedFiles } = collectMatchingParallelFiles(issueMap, errorOutput, currentIssueId);
  if (conflictingIssues.length === 0) return { blockedByParallelIssue: false };
  return {
    blockedByParallelIssue: true,
    conflictingIssues,
    matchedFiles,
    banner: `BLOQUEIO POR ISSUE PARALELA EM ANDAMENTO (${conflictingIssues.join(', ')})`,
  };
}

function listMarkdownRuleFiles(absFolder) {
  if (!fs.existsSync(absFolder)) return [];
  return fs.readdirSync(absFolder).filter((name) => name.endsWith('.md')).map((name) => path.join(absFolder, name));
}

/**
 * Verifica se `AGENTS.md` e `.agents/rules/*.md` respeitam o teto de 22 KB por arquivo.
 * Exemplo: const res = checkRuleFilesBudget(process.cwd());
 * @param {string} repoRoot
 * @param {number} [maxBytes]
 */
export function checkRuleFilesBudget(repoRoot, maxBytes = MAX_RULE_FILE_BYTES) {
  /** @type {Array<{ file: string; size: number }>} */
  const violations = [];
  let totalBytes = 0;
  const candidateFiles = [
    path.join(repoRoot, 'AGENTS.md'),
    path.join(repoRoot, 'docs', 'rules.md'),
    ...listMarkdownRuleFiles(path.join(repoRoot, '.agents/rules')),
    ...listMarkdownRuleFiles(path.join(repoRoot, '.agent/rules')),
  ];
  for (const filePath of candidateFiles) {
    if (!fs.existsSync(filePath)) continue;
    const size = fs.statSync(filePath).size;
    totalBytes += size;
    if (size > maxBytes) violations.push({ file: filePath, size });
  }
  if (violations.length > 0) return { ok: false, bytes: totalBytes, violations, error: 'Rule files exceed 22 KB budget' };
  return { ok: true, bytes: totalBytes, violations: [] };
}

function addSubdirEntries(dirPath, targetSet) {
  if (!fs.existsSync(dirPath)) return;
  for (const entry of fs.readdirSync(dirPath)) targetSet.add(entry);
}

function collectGlobalSkillNames(globalConfigDir) {
  const names = new Set();
  addSubdirEntries(path.join(globalConfigDir, 'skills'), names);
  const pluginsDir = path.join(globalConfigDir, 'plugins');
  if (!fs.existsSync(pluginsDir)) return names;
  for (const plug of fs.readdirSync(pluginsDir)) {
    addSubdirEntries(path.join(pluginsDir, plug, 'skills'), names);
  }
  return names;
}

/**
 * Estima de forma consultiva (não-bloqueante) os tokens de frontmatter YAML de skills e duplicatas globais.
 * Exemplo: const report = checkSkillsFrontmatterBudget(process.cwd());
 * @param {string} repoRoot
 * @param {{ globalConfigDir?: string }} [options]
 */
export function checkSkillsFrontmatterBudget(repoRoot, options = {}) {
  const globalDir = options.globalConfigDir ?? path.join(os.homedir(), '.gemini', 'config');
  const globalNames = collectGlobalSkillNames(globalDir);
  let totalChars = 0;
  /** @type {string[]} */
  const globalDuplicates = [];

  for (const rel of ['.agents/skills', '.agent/skills']) {
    const dir = path.join(repoRoot, rel);
    if (!fs.existsSync(dir)) continue;
    for (const skillName of fs.readdirSync(dir)) {
      const mdPath = path.join(dir, skillName, 'SKILL.md');
      if (!fs.existsSync(mdPath)) continue;
      if (globalNames.has(skillName)) globalDuplicates.push(skillName);
      const fmMatch = fs.readFileSync(mdPath, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (fmMatch) totalChars += fmMatch[1].length;
    }
  }
  const estimatedTokens = Math.round(totalChars / 4);
  const warn = estimatedTokens > SKILLS_WARN_TOKEN_THRESHOLD;
  return { ok: true, warn, estimatedTokens, globalDuplicates, message: `Skills frontmatter ~${estimatedTokens} tokens` };
}

function buildDenyDecision(reason, host = 'antigravity') {
  if (host === 'claude') {
    return { decision: 'deny', reason, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } };
  }
  if (host === 'cursor') {
    return { decision: 'deny', reason, permission: 'deny', user_message: reason, agent_message: reason };
  }
  return { decision: 'deny', reason };
}

function buildAllowDecision(host = 'antigravity') {
  if (host === 'claude') {
    return { decision: 'allow', hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' } };
  }
  if (host === 'cursor') {
    return { decision: 'allow', permission: 'allow' };
  }
  return { decision: 'allow' };
}

function formatDecisionForHost(res, host) {
  return res.decision === 'deny' ? buildDenyDecision(res.reason ?? 'Bloqueado pelo Aegis Hook Guard.', host) : buildAllowDecision(host);
}

function normAntigravityPayload(payload) {
  const args = payload.toolCall.args ?? {};
  return {
    host: 'antigravity',
    cwd: payload.cwd ?? process.cwd(),
    tool: String(payload.toolCall.name ?? ''),
    filePath: String(args.Path ?? ''),
    content: String(args.Content ?? args.Replacement ?? ''),
    targetText: String(args.Target ?? ''),
    edits: Array.isArray(args.Edits) ? args.Edits : [],
    requestFeedback: args.ArtifactMetadata?.RequestFeedback,
    command: String(args.CommandLine ?? ''),
  };
}

function normClaudePayload(payload) {
  const input = payload.tool_input ?? {};
  return {
    host: 'claude',
    cwd: payload.cwd ?? process.cwd(),
    tool: String(payload.tool_name),
    filePath: String(input.file_path ?? ''),
    content: String(input.content ?? input.new_string ?? ''),
    targetText: String(input.old_string ?? ''),
    edits: Array.isArray(input.edits) ? input.edits : [],
    requestFeedback: undefined,
    command: String(input.command ?? ''),
  };
}

function normalizeHookPayload(payload) {
  if (!payload || typeof payload !== 'object') return null;
  if (payload.toolCall && typeof payload.toolCall === 'object') return normAntigravityPayload(payload);
  if (typeof payload.tool_name === 'string') return normClaudePayload(payload);
  const cursorBox = payload.beforeShellExecution ?? payload;
  if (typeof cursorBox.command !== 'string') return null;
  return {
    host: 'cursor',
    cwd: cursorBox.cwd ?? payload.cwd ?? process.cwd(),
    tool: 'run_command',
    filePath: '',
    content: '',
    targetText: '',
    edits: [],
    requestFeedback: undefined,
    command: cursorBox.command,
  };
}

function isProtectedGuardrailPath(filePath) {
  if (process.env.AEGIS_ALLOW_GUARDRAIL_EDIT === '1') return false;
  const norm = filePath.replace(/\\/g, '/');
  if (norm.includes('/templates/') || norm.startsWith('templates/')) return false;
  return PROTECTED_GUARDRAIL_SUFFIXES.some(
    (suffix) => norm === suffix || norm.startsWith(suffix) || norm.endsWith(`/${suffix}`) || norm.includes(`/${suffix}`)
  );
}

function simulatePlanContent(normReq) {
  if (normReq.tool === 'edit_file' || normReq.tool === 'Edit') {
    const original = fs.existsSync(normReq.filePath) ? fs.readFileSync(normReq.filePath, 'utf8') : '';
    return normReq.targetText ? original.replaceAll(normReq.targetText, normReq.content) : normReq.content;
  }
  if (normReq.tool === 'multi_edit_file' || normReq.tool === 'MultiEdit') {
    let acc = fs.existsSync(normReq.filePath) ? fs.readFileSync(normReq.filePath, 'utf8') : '';
    for (const chunk of normReq.edits) {
      const oldStr = String(chunk.Target ?? chunk.old_string ?? '');
      const newStr = String(chunk.Replacement ?? chunk.new_string ?? '');
      if (oldStr) acc = acc.replaceAll(oldStr, newStr);
    }
    return acc;
  }
  return normReq.content;
}

function isDraftPlanHeader(planText) {
  const header = planText.split(/\r?\n/).slice(0, DRAFT_HEADER_LINES).join('\n');
  return /(?:Status:\s*DRAFT\b|RequestFeedback:\s*false\b|<!--\s*(?:aegis-)?draft\s*-->)/i.test(header);
}

function hasBddGherkinClauses(planText) {
  const hasPt = /\bDado\b/i.test(planText) && /\bQuando\b/i.test(planText) && /\bEnt[aã]o\b/i.test(planText);
  const hasEn = /\bGiven\b/i.test(planText) && /\bWhen\b/i.test(planText) && /\bThen\b/i.test(planText);
  return hasPt || hasEn;
}

function extractMarkdownSection(planText, headingRegex) {
  const match = headingRegex.exec(planText);
  if (!match || match.index === undefined) return null;
  const rest = planText.slice(match.index);
  const nextHeading = rest.slice(match[0].length).search(/\r?\n##\s/);
  return nextHeading === -1 ? rest : rest.slice(0, match[0].length + nextHeading);
}

function validateDagStructure(dagSection) {
  if (!/```mermaid\b/i.test(dagSection)) {
    return { ok: false, reason: 'Seção de Grafo de Dependências exige diagrama ```mermaid de Ondas paralelas (dag-slice-orchestrator).' };
  }
  if (!/\b(?:Onda|Wave)\b/i.test(dagSection) || !/\bdepends_on\b/i.test(dagSection)) {
    return { ok: false, reason: 'Tabela DAG exige colunas "Onda"/"Wave" e "depends_on" para habilitar despacho paralelo por onda.' };
  }
  return { ok: true, reason: '' };
}

function validateDagSliceBddRatio(dagSection, planText) {
  const sliceRows = dagSection.match(/^\|\s*(?:\*\*|__)?(?:Fatia\s+\d+|Slice\s+\d+|S\d+[A-Z]?)\b/gim) ?? [];
  if (sliceRows.length < MIN_DAG_SLICES_FOR_BDD_CHECK) return { ok: true, reason: '' };
  const bddIds = new Set((planText.match(/\bBDD-\d+\b/gi) ?? []).map((id) => id.toUpperCase()));
  const scenarioHeaders = planText.match(/^\s*(?:#{1,6}\s+|[-*]\s+)?(?:\*\*|__)?(?:Cen[aá]rio|Scenario)\b/gim) ?? [];
  const effectiveScenarios = Math.max(bddIds.size, scenarioHeaders.length);
  if (effectiveScenarios < sliceRows.length) {
    return {
      ok: false,
      reason: `Cobertura BDD insuficiente: plano possui ${sliceRows.length} fatias no DAG mas apenas ${effectiveScenarios} cenários Gherkin/BDD-IDs (exigido >= 1 por fatia funcional).`,
    };
  }
  return { ok: true, reason: '' };
}

function validateDagBddCoverage(planText) {
  const dagSection = extractMarkdownSection(planText, DEPENDENCY_GRAPH_HEADING_RE);
  const sliceHeadings = planText.match(/^#{2,4}\s+(?:(?:Fatia|Slice)\s+\d+|S\d+[A-Z]?)\b/gim) ?? [];
  const requiresDag = Boolean(dagSection) || /\bFULL_EGM_DAG\b/.test(planText) || sliceHeadings.length >= MIN_MULTI_SLICE_COUNT;
  if (!requiresDag) return { ok: true, reason: '' };
  if (!dagSection) {
    return {
      ok: false,
      reason: 'Plano multi-fatia (FULL_EGM_DAG) exige seção "## Grafo de Dependências" / "## Dependency Graph" com diagrama Mermaid de Ondas e tabela DAG (Onda | depends_on | BDD-IDs | Model).',
    };
  }
  const structCheck = validateDagStructure(dagSection);
  return structCheck.ok ? validateDagSliceBddRatio(dagSection, planText) : structCheck;
}

function validateAcervoDocumentalStep(planText) {
  if (/\bXS_EXPRESS\b/.test(planText)) return { ok: true, reason: '' };
  if (/Acervo Documental|Document(?:ation)? Inventory/i.test(planText)) return { ok: true, reason: '' };
  return {
    ok: false,
    reason: 'Plano (fora XS_EXPRESS) exige avaliação explícita do "Acervo Documental" antes de RequestFeedback: true.',
  };
}

function isXsExpressPlan(planText, stamp) {
  if (/\bFULL_EGM_DAG\b/.test(planText)) return false;
  if (stamp?.blastRadiusEvaluation?.ceremonyTier === 'XS_EXPRESS') return true;
  return /\bXS_EXPRESS\b/.test(planText);
}

function validateConfidenceGateSection(planText) {
  const section = extractMarkdownSection(planText, CONFIDENCE_GATE_HEADING_RE);
  if (!section) {
    return { ok: false, reason: 'Plano requer Confidence Gate (>= 95%), cenários BDD Gherkin e validação de Cold Spec Review (em FULL_EGM_DAG).' };
  }
  if (section.includes('< 95%')) return { ok: false, reason: 'Confidence Gate bloqueado: contém item explícito < 95%.' };
  const percentages = section.match(/\b(\d{1,3})%/g) ?? [];
  for (const token of percentages) {
    if (Number.parseInt(token, 10) < MIN_CONFIDENCE_PCT) {
      return { ok: false, reason: `Confidence Gate bloqueado: item abaixo de 95% (${token}).` };
    }
  }
  return { ok: true, reason: '' };
}

function validateColdSpecSection(planText) {
  const coldSpec = extractMarkdownSection(planText, COLD_SPEC_HEADING_RE);
  if (!coldSpec || !COLD_SPEC_EVIDENCE_RE.test(coldSpec)) {
    return { ok: false, reason: '1º Portão Goldfish (FULL_EGM_DAG): plano requer seção Cold Spec Review (GF-01 ou APROVADO/APPROVED).' };
  }
  if (HUMAN_DECISION_BLOCKER_RE.test(coldSpec)) {
    return {
      ok: false,
      reason: '1º Portão Goldfish bloqueado: há item marcado como "❓ Requer decisão humana" / "Requires human decision". Rode interview-me com o usuário antes de submeter o plano.',
    };
  }
  return { ok: true, reason: '' };
}

function validateFinalPlanContent(planText, stamp = null) {
  const gateCheck = validateConfidenceGateSection(planText);
  if (!gateCheck.ok) return gateCheck;
  if (!hasBddGherkinClauses(planText)) {
    return { ok: false, reason: 'Plano requer cenários BDD Gherkin completos (Dado / Quando / Então ou Given / When / Then).' };
  }
  if (isXsExpressPlan(planText, stamp)) return { ok: true, reason: '' };
  const dagBddCheck = validateDagBddCoverage(planText);
  if (!dagBddCheck.ok) return dagBddCheck;
  const coldSpecCheck = validateColdSpecSection(planText);
  if (!coldSpecCheck.ok) return coldSpecCheck;
  return validateAcervoDocumentalStep(planText);
}

function isPrePlanAllowedPath(filePath, repoRoot) {
  const absRoot = path.resolve(repoRoot);
  const absTarget = path.resolve(absRoot, filePath);
  const normRoot = absRoot.replace(/\\/g, '/').replace(/\/+$/, '');
  const normTarget = absTarget.replace(/\\/g, '/');
  const cmpRoot = process.platform === 'win32' ? normRoot.toLowerCase() : normRoot;
  const cmpTarget = process.platform === 'win32' ? normTarget.toLowerCase() : normTarget;
  if (cmpTarget !== cmpRoot && !cmpTarget.startsWith(`${cmpRoot}/`)) return true;
  const relPosix = path.relative(absRoot, absTarget).replace(/\\/g, '/');
  return PRE_PLAN_ALLOWED_DIR_RE.test(relPosix) || PRE_PLAN_ALLOWED_FILE_RE.test(relPosix);
}

function readStampForPlanCheck(gitDir, currentHead) {
  const stamp = readJsonOrNull(path.join(gitDir, 'aegis-gate-stamp.json'));
  return Boolean(stamp?.planValidatedAt && stamp.headSha === currentHead);
}

function hasValidPlanAuthorization(repoRoot) {
  if (process.env.AEGIS_PLAN_BYPASS === '1') return true;
  if (!fs.existsSync(path.join(repoRoot, '.git'))) return true;
  const gitDir = resolveGitDir(repoRoot);
  const currentHead = readHeadShaOrUnborn(repoRoot);
  if (readStampForPlanCheck(gitDir, currentHead)) return true;
  if (gitDir.replace(/\\/g, '/').includes('/.git/worktrees/')) {
    const commonDirFile = path.join(gitDir, 'commondir');
    const commonGitDir = fs.existsSync(commonDirFile)
      ? path.resolve(gitDir, fs.readFileSync(commonDirFile, 'utf8').trim())
      : path.resolve(gitDir, '..', '..');
    return readStampForPlanCheck(commonGitDir, currentHead);
  }
  return false;
}

function recordPlanStampIfGitRepo(cwd) {
  const repoRoot = resolveRepoRoot(cwd);
  if (fs.existsSync(path.join(repoRoot, '.git'))) {
    recordGateStamp(repoRoot, 'planValidatedAt');
  }
}

function readStampSafe(cwd) {
  const repoRoot = resolveRepoRoot(cwd);
  if (!fs.existsSync(path.join(repoRoot, '.git'))) return null;
  try {
    return readJsonOrNull(path.join(resolveGitDir(repoRoot), 'aegis-gate-stamp.json'));
  } catch {
    return null;
  }
}

function evaluatePlanSubmission(normReq) {
  const finalContent = simulatePlanContent(normReq);
  const stamp = readStampSafe(normReq.cwd);
  const isFinalSubmission = normReq.host === 'antigravity' ? normReq.requestFeedback === true : !isDraftPlanHeader(finalContent);
  const validation = validateFinalPlanContent(finalContent, stamp);
  if (!isFinalSubmission) {
    if (validation.ok) recordPlanStampIfGitRepo(normReq.cwd);
    return buildAllowDecision();
  }
  if (!validation.ok) return buildDenyDecision(validation.reason);
  recordPlanStampIfGitRepo(normReq.cwd);
  return buildAllowDecision();
}

function evaluateWriteGuard(normReq) {
  if (!normReq.filePath) return null;
  if (isProtectedGuardrailPath(normReq.filePath)) {
    return buildDenyDecision(`Proteção de Guardrail (F-07): edição autônoma bloqueada em ${normReq.filePath}.`);
  }
  const normPath = normReq.filePath.replace(/\\/g, '/');
  if (normPath === 'implementation_plan.md' || normPath.endsWith('/implementation_plan.md')) {
    return evaluatePlanSubmission(normReq);
  }
  const repoRoot = resolveRepoRoot(normReq.cwd);
  if (!isPrePlanAllowedPath(normReq.filePath, repoRoot) && !hasValidPlanAuthorization(repoRoot)) {
    return buildDenyDecision(
      'BUILD bloqueado (Plan-Before-Code Gate): nenhum plano validado (planValidatedAt) para o HEAD atual. Rode blast-radius e valide implementation_plan.md (Confidence >= 95%, Gherkin, 1º Goldfish GF-01) antes de editar código-fonte.'
    );
  }
  return null;
}

function isGitCommitCommand(rawCommand) {
  const withoutQuotedMessages = rawCommand.replace(/(["'])(?:\\.|(?!\1)[\s\S])*\1/g, '""');
  return /(?:^|[;&|\r\n])\s*(?:&\s*)?git(?:\s+(?:-[Cc]\s+\S+|--git-dir(?:=\S+|\s+\S+)|--work-tree(?:=\S+|\s+\S+)|--no-pager))*\s+commit(?:\s|$)/m.test(
    withoutQuotedMessages
  );
}

function hasBannedCommitFlags(rawCommand) {
  const stripped = rawCommand.replace(/(["'])(?:\\.|(?!\1)[\s\S])*\1/g, '""');
  return /(?:\s|^)(?:-[a-zA-Z]*[an][a-zA-Z]*|--all|--no-verify)(?=\s|$)/.test(stripped);
}

const HARNESS_META_COMMIT_RE = /^(?:(?:\.agents?|\.claude|\.cursor|\.opencode|\.kiro|\.github|docs|rules|scripts|workspace)\/|AGENTS\.md$|CLAUDE\.md$|harness\.config\.json$|knip\.jsonc?$|\.dependency-cruiser\.c?js$|sgconfig\.yml$)/;

function isDocOrChoreStagedFile(relFile) {
  if (!relFile || GOVERNANCE_STAGED_RE.test(relFile)) return false;
  const isGuardrail = PROTECTED_GUARDRAIL_SUFFIXES.some(
    (suffix) => relFile === suffix || relFile.startsWith(suffix) || relFile.includes(`/${suffix}`)
  );
  return !isGuardrail && DOC_OR_CHORE_STAGED_RE.test(relFile);
}

function isStrictlyAdditiveFinOpsDiff(repoRoot) {
  let diffOut = '';
  try {
    diffOut = runGitSafe(['diff', '--cached', '--unified=0', '--', FINOPS_HISTORY_REL_PATH], repoRoot);
  } catch {
    return false;
  }
  let addedCount = 0;
  for (const line of diffOut.split(/\r?\n/)) {
    if (line.startsWith('-') && !line.startsWith('--- ')) return false;
    if (line.startsWith('+') && !line.startsWith('+++ ')) {
      if (!FINOPS_ADDED_ROW_RE.test(line)) return false;
      addedCount += 1;
    }
  }
  return addedCount >= 1;
}

function validateStagedEntry({ repoRoot, relFile, stagedSha, stamp, allowedScope, verifiedBlobs }) {
  const isExemptMeta = HARNESS_META_COMMIT_RE.test(relFile) || isDocOrChoreStagedFile(relFile);
  if (!isExemptMeta && allowedScope.length === 0 && !stamp.planValidatedAt) {
    return { ok: false, reason: `Anti-Burla: commit de código-fonte ("${relFile}") sem planValidatedAt ou blastRadiusEvaluation.` };
  }
  if (!isExemptMeta && allowedScope.length > 0 && !allowedScope.includes(relFile)) {
    return { ok: false, reason: `Anti-Burla: arquivo "${relFile}" fora do escopo avaliado no blast-radius.` };
  }
  if (!verifiedBlobs[relFile] || verifiedBlobs[relFile] !== stagedSha) {
    if (relFile === FINOPS_HISTORY_REL_PATH && stagedSha !== DELETED_BLOB_SHA && isStrictlyAdditiveFinOpsDiff(repoRoot)) {
      return { ok: true, reason: '' };
    }
    return { ok: false, reason: `Anti-Burla: blob staged de "${relFile}" diverge do carimbo verificado.` };
  }
  return { ok: true, reason: '' };
}

function readStagedEntries(repoRoot) {
  const gitDir = resolveGitDir(repoRoot);
  if (!fs.existsSync(path.join(gitDir, 'HEAD'))) return { ok: true, entries: [], reason: '' };
  let diffRaw = '';
  try {
    diffRaw = runGitSafe(['diff', '--cached', '--raw', '--no-abbrev', '--no-renames'], repoRoot);
  } catch (err) {
    return { ok: false, entries: [], reason: `Falha ao inspecionar git diff --cached: ${err instanceof Error ? err.message : String(err)}` };
  }
  const entries = [];
  for (const line of diffRaw.split(/\r?\n/)) {
    const [meta, rawFile] = line.split('\t');
    if (!meta || !rawFile) continue;
    const trimmedMeta = meta.trim();
    const stagedSha = trimmedMeta.endsWith('D') ? DELETED_BLOB_SHA : (trimmedMeta.split(/\s+/)[3] ?? '');
    entries.push({ relFile: rawFile.replace(/\\/g, '/'), stagedSha });
  }
  return { ok: true, entries, reason: '' };
}

function verifyStagedEntriesAgainstStamp(repoRoot, stamp, entries) {
  const allowedScope = stamp.blastRadiusEvaluation?.evaluatedFiles ?? [];
  const verifiedBlobs = stamp.verifiedBlobs ?? {};
  for (const entry of entries) {
    const check = validateStagedEntry({ repoRoot, relFile: entry.relFile, stagedSha: entry.stagedSha, stamp, allowedScope, verifiedBlobs });
    if (!check.ok) return check;
  }
  return { ok: true, reason: '' };
}

function validateCommitStamps(stamp, isDocOrChoreCommit) {
  if (!stamp || !stamp.auditVerifyPassedAt) {
    return { ok: false, reason: 'Commit bloqueado: execute audit-verify antes do git commit (carimbos ausentes).' };
  }
  if (isDocOrChoreCommit) return { ok: true, reason: '' };
  if (!stamp.reviewDossierGeneratedAt) {
    return { ok: false, reason: 'Commit bloqueado: execute audit-verify e review antes do git commit (carimbos ausentes).' };
  }
  if (!stamp.goldfishApprovedAt) {
    return { ok: false, reason: 'Commit bloqueado: 2º Portão Goldfish não verificado (goldfishApprovedAt ausente). Execute o subagente frio e rode review --verify-goldfish.' };
  }
  return { ok: true, reason: '' };
}

function evaluateGitCommitGuard(rawCommand, cwd) {
  if (hasBannedCommitFlags(rawCommand)) {
    return buildDenyDecision('Proibido usar git commit -a / --all / --no-verify / -n. Faça staging cirúrgico e mantenha os hooks.');
  }
  const repoRoot = resolveRepoRoot(cwd);
  const budget = checkRuleFilesBudget(repoRoot);
  if (!budget.ok) return buildDenyDecision(budget.error ?? 'Rule files exceed budget');
  const staged = readStagedEntries(repoRoot);
  if (!staged.ok) return buildDenyDecision(staged.reason);
  const isDocOrChoreCommit = staged.entries.length > 0 && staged.entries.every((e) => isDocOrChoreStagedFile(e.relFile));
  const stamp = readJsonOrNull(path.join(resolveGitDir(repoRoot), 'aegis-gate-stamp.json'));
  const stampCheck = validateCommitStamps(stamp, isDocOrChoreCommit);
  if (!stampCheck.ok) return buildDenyDecision(stampCheck.reason);
  if (stamp.headSha !== readHeadShaOrUnborn(repoRoot)) {
    return buildDenyDecision('Commit bloqueado: HEAD mudou desde o último carimbo de verificação.');
  }
  const blobCheck = verifyStagedEntriesAgainstStamp(repoRoot, stamp, staged.entries);
  return blobCheck.ok ? buildAllowDecision() : buildDenyDecision(blobCheck.reason);
}

/**
 * Avalia um evento `PreToolUse` (Antigravity, Claude Code ou Cursor) com política fail-closed.
 * Exemplo: const res = evaluatePreToolUseHook({ cwd, toolCall: { name: 'run_command', args: { CommandLine: 'git status' } } });
 * @param {Record<string, any>} payload
 */
export function evaluatePreToolUseHook(payload) {
  try {
    const normReq = normalizeHookPayload(payload);
    if (!normReq) return buildDenyDecision('Payload de hook inválido ou formato de IDE desconhecido (fail-closed).');
    if (WRITE_TOOL_NAMES.has(normReq.tool)) {
      const writeDecision = evaluateWriteGuard(normReq);
      if (writeDecision) return formatDecisionForHost(writeDecision, normReq.host);
    }
    if (normReq.command && isGitCommitCommand(normReq.command)) {
      return formatDecisionForHost(evaluateGitCommitGuard(normReq.command, normReq.cwd), normReq.host);
    }
    return buildAllowDecision(normReq.host);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return buildDenyDecision(`Erro interno fail-closed no Aegis Hook Guard: ${detail}`);
  }
}

function handleCliFlagMode(argv) {
  if (argv.includes('--check-rules')) {
    const check = checkRuleFilesBudget(resolveRepoRoot(process.cwd()));
    const stream = check.ok ? process.stdout : process.stderr;
    stream.write(`${JSON.stringify({ event: check.ok ? 'rules_budget_ok' : 'rules_budget_exceeded', ...check })}\n`);
    return check.ok ? 0 : 1;
  }
  if (argv.includes('--pre-commit')) {
    const res = evaluateGitCommitGuard('git commit', process.cwd());
    if (res.decision === 'deny') process.stderr.write(`${JSON.stringify({ event: 'pre_commit_blocked', reason: res.reason })}\n`);
    return res.decision === 'deny' ? 1 : 0;
  }
  return null;
}

/**
 * Executa a interface CLI do `aegis-hook-guard.mjs` (`--check-rules`, `--pre-commit` ou `PreToolUse` via stdin).
 * Exemplo: runCli(['--check-rules']);
 * @param {string[]} [argv]
 * @param {string} [explicitStdin]
 */
export function runCli(argv = process.argv.slice(2), explicitStdin = undefined) {
  try {
    const flagExit = handleCliFlagMode(argv);
    if (flagExit !== null) process.exit(flagExit);
    const rawStdin = explicitStdin ?? fs.readFileSync(0, 'utf8');
    const decision = evaluatePreToolUseHook(JSON.parse(rawStdin));
    process.stdout.write(`${JSON.stringify(decision)}\n`);
    process.exit(0);
  } catch (err) {
    const reason = `Falha fail-closed no Aegis Hook Guard: ${err instanceof Error ? err.message : String(err)}`;
    if (argv.includes('--pre-commit') || argv.includes('--check-rules')) {
      process.stderr.write(`${JSON.stringify({ event: 'hook_cli_error', reason })}\n`);
      process.exit(1);
    }
    process.stdout.write(`${JSON.stringify(buildDenyDecision(reason))}\n`);
    process.exit(0);
  }
}

const isDirectMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectMain) {
  runCli();
}
