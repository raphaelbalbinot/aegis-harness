#!/usr/bin/env node
/**
 * templates/scripts/aegis-hook-guard.mjs — Fiscal Determinístico Multi-IDE do Aegis Harness
 *
 * Protege `PreToolUse` (Antigravity, Claude Code, Codex CLI, OpenCode), `--pre-commit` e `--check-rules`
 * com política fail-closed, Shell Write & Bypass Guard (GF-03), Goldfish universal (I-01)
 * e verificação criptográfica de blobs via `aegis-runtime-core.mjs` (GF-01/GF-06/GF-07/GF-08).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readEnforcementMode } from './aegis-modules.mjs';
import { validateHotfixToken } from './aegis-overrides.mjs';
import {
  DELETED_BLOB_SHA,
  computeWorkspaceBlobMap,
  readGateStamp,
  readHeadShaOrUnborn,
  readJsonSafe,
  recordGateStamp,
  resolveGitDir,
  resolveRepoRoot,
} from './aegis-runtime-core.mjs';

export {
  DELETED_BLOB_SHA,
  computeWorkspaceBlobMap,
  recordGateStamp,
  resolveGitDir,
  resolveRepoRoot,
};

const BYTES_PER_KB = 1024;
const SINGLE_RULE_BUDGET_KB = 6;
const RULE_BUDGET_KB = 22;
const SKILLS_WARN_TOKEN_THRESHOLD = 16000;
const CHARS_PER_TOKEN_ESTIMATE = 4;
const DRAFT_HEADER_LINES = 5;
const MIN_CONFIDENCE_PCT = 95;
const MIN_MULTI_SLICE_COUNT = 2;
const MIN_DAG_SLICES_FOR_BDD_CHECK = 3;
const MANAGED_HEADER_READ_BYTES = 2048;
const MANAGED_MARKER_RE = /^(?:\uFEFF)?\s*(?:<!--\s*aegis:managed\b|#\s*aegis:managed\b)/im;
const MANAGED_SURFACE_RE = /^(?:AGENTS\.md|CLAUDE\.md|\.agents?\/rules\/[^/]+\.md|\.github\/ISSUE_TEMPLATE\/.+)$/i;
const INLINE_MANAGED_CANDIDATE_RE = /[A-Za-z0-9_./\\:-]*(?:AGENTS\.md|CLAUDE\.md|\.agents?[/\\]rules[/\\][^\s"'`();,]+|\.github[/\\]ISSUE_TEMPLATE[/\\][^\s"'`();,]+)/gi;

export const MAX_SINGLE_RULE_FILE_BYTES = SINGLE_RULE_BUDGET_KB * BYTES_PER_KB;
export const MAX_RULE_FILE_BYTES = RULE_BUDGET_KB * BYTES_PER_KB;

const PROTECTED_GUARDRAIL_SUFFIXES = [
  '.git/aegis-gate-stamp.json',
  '.git/aegis-hotfix-token.json',
  '.git/aegis-warn-override.json',
  '.git/aegis-onboarding.json',
  '.git/hooks/',
  '.agents/hooks.json',
  '.agent/hooks.json',
  '.agents/scripts/',
  '.agent/scripts/',
  '.claude/settings.json',
  '.opencode/plugins/',
  '.husky/',
  '.githooks/',
  'harness.config.json',
  'scripts/aegis-hook-guard.',
  'scripts/aegis-runtime-core.',
  'scripts/aegis-modules.',
  'scripts/aegis-overrides.',
  'scripts/aegis-commit.',
  'scripts/aegis-doctor.',
  'scripts/aegis-gate-runner.',
  'scripts/aegis-project-topology.',
  'scripts/audit-verify.',
  'scripts/review.',
  'scripts/blast-radius.',
  'scripts/blast-radius-polyglot.',
  'scripts/plan-review-dossier.',
  'scripts/clean-code-polyglot.',
  'scripts/finops-ide-adapters.',
  'scripts/hallmark-ui-sensor.',
  'scripts/goldfish-verifier.',
  'scripts/goldfish_verifier.',
  'scripts/living-docs-check.',
  'scripts/test-integrity-guard.',
  'scripts/mcp-config-audit.',
  'scripts/aegis-diff-mutator.',
  'scripts/check-architecture-boundaries.',
  'scripts/check-dead-code.',
];

const CONFIDENCE_GATE_HEADING_RE = /^##\s+(?:[^\p{L}\p{N}]*\s*)?(?:Confidence Gate|Grau de Confian[cç]a)/imu;
const COLD_SPEC_HEADING_RE = /^##\s+(?:[^\p{L}\p{N}]*\s*)?(?:Relat[oó]rio\s+)?Cold Spec Review/imu;
const DEPENDENCY_GRAPH_HEADING_RE = /^##\s+(?:[^\p{L}\p{N}]*\s*)?(?:Grafo de Depend[eê]ncias|Dependency Graph)/imu;
const COLD_SPEC_EVIDENCE_RE = /GF-01|\b(?:APROVADO|APPROVED)\b/i;
const STRUCTURAL_REJECTION_RE = /\bREPROVADO\s+ESTRUTURAL\b/i;
const HUMAN_DECISION_BLOCKER_RE = /(?:❓\s*)?Requer decis[aã]o humana|Requires human decision/i;
const FINOPS_HISTORY_REL_PATH = 'docs/FINOPS_HISTORY.md';
const FINOPS_ADDED_ROW_RE = /^\+\|\s*\d{4}-\d{2}-\d{2}\s*\|/;
const DOC_OR_CHORE_STAGED_RE = /^(?:docs\/.+|\.agents?\/rules\/.+|README[^/]*\.md|CHANGELOG\.md|LICENSE(?:\.[^/]+)?|\.gitignore|\.editorconfig|.*\.md)$/i;
const GOVERNANCE_STAGED_RE = /^(?:AGENTS\.md|CLAUDE\.md|harness\.config\.json|\.github\/workflows\/.*|\.agents?\/(?:hooks\.json|scripts\/.*)|\.claude\/settings\.json|\.opencode\/plugins\/.*|\.husky\/.*|\.githooks\/.*|scripts\/.*)$/i;
const WRITE_TOOL_NAMES = new Set(['write_file', 'edit_file', 'multi_edit_file', 'Write', 'Edit', 'MultiEdit']);
const PRE_PLAN_ALLOWED_DIR_RE = /^(?:docs|scratch|workspace|\.agents?|\.claude|\.opencode|\.github)\//i;
const PRE_PLAN_ALLOWED_FILE_RE = /^(?:implementation_plan\.md|README[^/]*\.md|CHANGELOG\.md|\.gitignore)$/i;

const ENV_BYPASS_CMD_RE =
  /(?:^|[;&|\s("'`])(?:export\s+|env\s+)?(?:AEGIS_PLAN_BYPASS|AEGIS_ALLOW_GUARDRAIL_EDIT|AEGIS_BOOTSTRAP_COMMIT|AEGIS_HOTFIX_COMMIT)\s*=|\$env:(?:AEGIS_PLAN_BYPASS|AEGIS_ALLOW_GUARDRAIL_EDIT|AEGIS_BOOTSTRAP_COMMIT|AEGIS_HOTFIX_COMMIT)\s*=|\bSet-Item\s+Env:(?:AEGIS_PLAN_BYPASS|AEGIS_ALLOW_GUARDRAIL_EDIT|AEGIS_BOOTSTRAP_COMMIT|AEGIS_HOTFIX_COMMIT)\b/i;
const SUBSHELL_WRAPPER_RE =
  /^\s*(?:sh|bash|zsh|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh(?:\.exe)?)\s+(?:-[A-Za-z]+\s+|\/[CcDdSs]+\s+)*(["'])([\s\S]+)\1\s*$/i;
const NULL_REDIRECT_SINKS = new Set(['/dev/null', 'nul', '$null']);
const INLINE_EVAL_BINS = new Set(['node', 'python', 'python3', 'php', 'ruby', 'perl', 'bun']);
const INLINE_EVAL_FLAGS = new Set(['-e', '--eval', '-p', '--print', '-c', '-r']);
const PWSH_SHELL_BINS = new Set(['powershell', 'pwsh']);
const PWSH_ENC_FLAGS = new Set(['-encodedcommand', '-enc', '-ec', '-e']);
const PWSH_CMD_FLAGS = new Set(['-command', '-c']);
const PWSH_WRITE_CMDLETS = new Set(['set-content', 'add-content', 'out-file', 'new-item', 'ni']);
const PWSH_PATH_FLAGS = new Set(['-path', '-literalpath', '-filepath', '-destination']);
const PWSH_VALUE_FLAGS = new Set(['-value', '-encoding', '-delimiter', '-filter', '-include', '-exclude', '-stream', '-width', '-itemtype', '-type', '-force']);
const DOTNET_FILE_MUTATION_RE =
  /\[\s*(?:System\.)?IO\.File\s*\]::(?:Write\w*|Append\w*|Delete|Copy|Move|Create\w*|Replace)\b/i;
const OPENCODE_WRITE_TOOLS = new Set(['write', 'edit', 'multiedit', 'patch', 'write_file', 'edit_file', 'multi_edit_file']);
const OPENCODE_SHELL_TOOLS = new Set(['bash', 'shell', 'run_command']);
const DELETE_BINS = new Set(['rm', 'del', 'erase', 'remove-item', 'ri']);
const COPY_MOVE_BINS = new Set(['cp', 'mv', 'copy-item', 'move-item']);

function runGitSafe(args, cwd) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`Falha ao executar git ${args[0]} em ${cwd}: ${detail}`, { cause: err });
  }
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
  const rawRegistry = readJsonSafe(path.join(gitDir, 'active-plans.json'), null);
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

function collectRuleBudgetCandidates(repoRoot) {
  return [
    { file: path.join(repoRoot, 'AGENTS.md'), kind: 'agents_root' },
    { file: path.join(repoRoot, 'docs', 'rules.md'), kind: 'rule_module' },
    ...listMarkdownRuleFiles(path.join(repoRoot, '.agents/rules')).map((file) => ({ file, kind: 'rule_module' })),
    ...listMarkdownRuleFiles(path.join(repoRoot, '.agent/rules')).map((file) => ({ file, kind: 'rule_module' })),
  ];
}

function buildRuleBudgetViolation({ file, size, limit, kind }) {
  const limitKb = Math.round(limit / BYTES_PER_KB);
  if (kind === 'agents_root') {
    return { file, size, limit, kind, message: `AGENTS.md excede teto individual de ${limitKb} KB (${size} bytes).` };
  }
  if (kind === 'cumulative_budget') {
    return { file, size, limit, kind, message: `Soma cumulativa de regras excede teto de ${limitKb} KB (${size} bytes).` };
  }
  return { file, size, limit, kind, message: `Módulo de regra excede teto individual de ${limitKb} KB (${size} bytes).` };
}

/**
 * Verifica os três tetos constitucionais: AGENTS.md <= 6 KB, cada regra modular <= 6 KB e soma cumulativa <= 22 KB.
 * Exemplo: const res = checkRuleFilesBudget(process.cwd());
 * @param {string} repoRoot
 * @param {number} [maxBytes]
 */
export function checkRuleFilesBudget(repoRoot, maxBytes = MAX_RULE_FILE_BYTES) {
  const maxFileBytes = Math.min(MAX_SINGLE_RULE_FILE_BYTES, maxBytes);
  /** @type {Array<{ file: string; size: number; limit: number; kind: string; message: string }>} */
  const violations = [];
  let totalBytes = 0;
  for (const candidate of collectRuleBudgetCandidates(repoRoot)) {
    if (!fs.existsSync(candidate.file)) continue;
    const size = fs.statSync(candidate.file).size;
    totalBytes += size;
    if (size > maxFileBytes) {
      violations.push(buildRuleBudgetViolation({ file: candidate.file, size, limit: maxFileBytes, kind: candidate.kind }));
    }
  }
  if (totalBytes > maxBytes && !violations.some((v) => v.size > maxBytes)) {
    violations.push(buildRuleBudgetViolation({ file: '<cumulative>', size: totalBytes, limit: maxBytes, kind: 'cumulative_budget' }));
  }
  if (violations.length > 0) {
    return { ok: false, bytes: totalBytes, maxBytes, maxFileBytes, violations, error: violations[0].message };
  }
  return { ok: true, bytes: totalBytes, maxBytes, maxFileBytes, violations: [] };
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

function measureRepoSkillFrontmatter(skillDir, globalNames) {
  let chars = 0;
  const duplicates = [];
  if (!fs.existsSync(skillDir)) return { chars, duplicates };
  for (const skillName of fs.readdirSync(skillDir)) {
    const mdPath = path.join(skillDir, skillName, 'SKILL.md');
    if (!fs.existsSync(mdPath)) continue;
    if (globalNames.has(skillName)) duplicates.push(skillName);
    const fmMatch = fs.readFileSync(mdPath, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (fmMatch) chars += fmMatch[1].length;
  }
  return { chars, duplicates };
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
    const partial = measureRepoSkillFrontmatter(path.join(repoRoot, rel), globalNames);
    totalChars += partial.chars;
    globalDuplicates.push(...partial.duplicates);
  }
  const estimatedTokens = Math.round(totalChars / CHARS_PER_TOKEN_ESTIMATE);
  const warn = estimatedTokens > SKILLS_WARN_TOKEN_THRESHOLD;
  return { ok: true, warn, estimatedTokens, globalDuplicates, message: `Skills frontmatter ~${estimatedTokens} tokens` };
}

function buildDenyDecision(reason, host = 'antigravity') {
  if (host === 'claude') {
    return { decision: 'deny', reason, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } };
  }
  return { decision: 'deny', reason };
}

function buildAllowDecision(host = 'antigravity') {
  if (host === 'claude') {
    return { decision: 'allow', hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' } };
  }
  return { decision: 'allow' };
}

function formatDecisionForHost(res, host) {
  return res.decision === 'deny' ? buildDenyDecision(res.reason ?? 'Bloqueado pelo Aegis Hook Guard.', host) : buildAllowDecision(host);
}

function softDenyOrWarn(repoRoot, reason, { continueOnWarn = false, warnEvent = '' } = {}) {
  if (readEnforcementMode(repoRoot) !== 'warn') return buildDenyDecision(reason);
  process.stderr.write(`[WARN] [aegis enforcement=warn] ${reason}\n`);
  if (warnEvent) {
    process.stderr.write(`${JSON.stringify({ event: warnEvent, enforcement: 'warn', reason })}\n`);
  }
  return continueOnWarn ? null : buildAllowDecision();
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

function mapOpenCodeWriteToolName(rawTool) {
  if (rawTool.includes('multi')) return 'multi_edit_file';
  if (rawTool.startsWith('edit')) return 'edit_file';
  return 'write_file';
}

function normOpenCodePayload(payload) {
  const rawTool = String(payload.input?.tool ?? '').toLowerCase();
  const args = payload.output?.args ?? {};
  const cwd = payload.cwd ?? process.cwd();
  if (OPENCODE_SHELL_TOOLS.has(rawTool)) {
    return {
      host: 'opencode', cwd, tool: 'run_command', filePath: '', content: '',
      targetText: '', edits: [], requestFeedback: undefined, command: String(args.command ?? args.CommandLine ?? ''),
    };
  }
  if (!OPENCODE_WRITE_TOOLS.has(rawTool)) {
    return { host: 'opencode', cwd, tool: rawTool, filePath: '', content: '', targetText: '', edits: [], requestFeedback: undefined, command: '' };
  }
  const rawEdits = args.edits ?? args.Edits;
  return {
    host: 'opencode', cwd, tool: mapOpenCodeWriteToolName(rawTool),
    filePath: String(args.filePath ?? args.file_path ?? args.path ?? args.Path ?? ''),
    content: String(args.content ?? args.patch ?? args.Content ?? args.newString ?? args.new_string ?? args.Replacement ?? ''),
    targetText: String(args.oldString ?? args.old_string ?? args.Target ?? ''),
    edits: Array.isArray(rawEdits) ? rawEdits : [], requestFeedback: args.ArtifactMetadata?.RequestFeedback, command: '',
  };
}

function normalizeHookPayload(payload) {
  if (!payload || typeof payload !== 'object') return null;
  if (payload.host === 'opencode') return normOpenCodePayload(payload);
  if (payload.toolCall && typeof payload.toolCall === 'object') return normAntigravityPayload(payload);
  if (typeof payload.tool_name === 'string') return normClaudePayload(payload);
  return null;
}

function resolveCanonicalTarget(baseRoot, rawPath) {
  const initial = path.resolve(baseRoot, rawPath);
  const tail = [];
  let cursor = initial;
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) return initial;
    tail.unshift(path.basename(cursor));
    cursor = parent;
  }
  try {
    return path.join(fs.realpathSync.native(cursor), ...tail);
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'canonical_fallback', cursor, error: String(err) })}\n`);
    }
    return initial;
  }
}

function isInsideRepoTemplatesDir(filePath, repoRoot) {
  if (!repoRoot || !filePath) return false;
  const absRoot = resolveCanonicalTarget(process.cwd(), repoRoot);
  const absTarget = resolveCanonicalTarget(absRoot, filePath);
  const relPosix = path.relative(absRoot, absTarget).replace(/\\/g, '/');
  if (!relPosix || relPosix.startsWith('..') || path.isAbsolute(relPosix)) return false;
  const cmpRel = process.platform === 'win32' ? relPosix.toLowerCase() : relPosix;
  return cmpRel.startsWith('templates/');
}

function matchesProtectedGuardrailSuffix(normPath) {
  return PROTECTED_GUARDRAIL_SUFFIXES.some(
    (suffix) => normPath === suffix || normPath.startsWith(suffix) || normPath.endsWith(`/${suffix}`) || normPath.includes(`/${suffix}`),
  );
}

/**
 * Indica se o caminho alvo corresponde a um guardrail protegido (F-07), canonicalizando symlinks.
 * Exemplo: isProtectedGuardrailPath('harness.config.json', process.cwd()) // true
 * @param {string} filePath
 * @param {string} [repoRoot]
 * @returns {boolean}
 */
function isProtectedGuardrailPath(filePath, repoRoot) {
  if (process.env.AEGIS_ALLOW_GUARDRAIL_EDIT === '1') return false;
  if (isInsideRepoTemplatesDir(filePath, repoRoot)) return false;
  const norm = filePath.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  if (matchesProtectedGuardrailSuffix(norm)) return true;
  if (!repoRoot) return false;
  const absRoot = resolveCanonicalTarget(process.cwd(), repoRoot);
  const absTarget = resolveCanonicalTarget(absRoot, filePath);
  const relCanonical = path.relative(absRoot, absTarget).replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  return Boolean(relCanonical) && !relCanonical.startsWith('..') && matchesProtectedGuardrailSuffix(relCanonical);
}

function simulatePlanContent(normReq) {
  if (normReq.tool === 'edit_file' || normReq.tool === 'Edit') {
    const original = fs.existsSync(normReq.filePath) ? fs.readFileSync(normReq.filePath, 'utf8') : '';
    return normReq.targetText ? original.replaceAll(normReq.targetText, normReq.content) : normReq.content;
  }
  if (normReq.tool === 'multi_edit_file' || normReq.tool === 'MultiEdit') {
    let acc = fs.existsSync(normReq.filePath) ? fs.readFileSync(normReq.filePath, 'utf8') : '';
    for (const chunk of normReq.edits) {
      const oldStr = String(chunk.Target ?? chunk.old_string ?? chunk.oldString ?? '');
      const newStr = String(chunk.Replacement ?? chunk.new_string ?? chunk.newString ?? '');
      acc = oldStr && acc.includes(oldStr) ? acc.replaceAll(oldStr, newStr) : `${acc}\n${newStr}`;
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
  if (STRUCTURAL_REJECTION_RE.test(coldSpec)) {
    return {
      ok: false,
      reason: '1º Portão Goldfish bloqueado: veredito "REPROVADO ESTRUTURAL" pendente. Revise o plano e execute a re-auditoria (máx. 1x) antes de submeter.',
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
  const absRoot = resolveCanonicalTarget(process.cwd(), repoRoot);
  const absTarget = resolveCanonicalTarget(absRoot, filePath);
  const normRoot = absRoot.replace(/\\/g, '/').replace(/\/+$/, '');
  const normTarget = absTarget.replace(/\\/g, '/');
  const cmpRoot = process.platform === 'win32' ? normRoot.toLowerCase() : normRoot;
  const cmpTarget = process.platform === 'win32' ? normTarget.toLowerCase() : normTarget;
  if (cmpTarget !== cmpRoot && !cmpTarget.startsWith(`${cmpRoot}/`)) return true;
  const relPosix = path.relative(absRoot, absTarget).replace(/\\/g, '/');
  return PRE_PLAN_ALLOWED_DIR_RE.test(relPosix) || PRE_PLAN_ALLOWED_FILE_RE.test(relPosix);
}

function hasValidPlanAuthorization(repoRoot) {
  if (process.env.AEGIS_PLAN_BYPASS === '1') return true;
  if (!fs.existsSync(path.join(repoRoot, '.git'))) return true;
  return Boolean(readGateStamp(repoRoot)?.planValidatedAt);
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
    const activeStamp = readGateStamp(repoRoot);
    if (activeStamp) return activeStamp;
    const rawStamp = readJsonSafe(path.join(resolveGitDir(repoRoot), 'aegis-gate-stamp.json'), null);
    return rawStamp && !rawStamp.headSha ? rawStamp : null;
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'stamp_read_skip', cwd, error: String(err) })}\n`);
    }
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
  if (!validation.ok) return softDenyOrWarn(resolveRepoRoot(normReq.cwd), validation.reason);
  recordPlanStampIfGitRepo(normReq.cwd);
  return buildAllowDecision();
}

function isAegisSourceRepository(repoRoot) {
  if (!fs.existsSync(path.join(repoRoot, 'bin', 'init-harness.mjs'))) return false;
  if (!fs.existsSync(path.join(repoRoot, 'templates', 'AGENTS.template.md'))) return false;
  const pkgName = readJsonSafe(path.join(repoRoot, 'package.json'), null)?.name;
  return pkgName === 'aegis-engineering-harness' || pkgName === 'aegis-harness';
}

function readFileHeaderBytes(absFile, maxBytes = MANAGED_HEADER_READ_BYTES) {
  const fd = fs.openSync(absFile, 'r');
  try {
    const buf = Buffer.alloc(maxBytes);
    const bytesRead = fs.readSync(fd, buf, 0, maxBytes, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Indica se o arquivo possui cabeçalho `aegis:managed` em superfície gerenciada fora do repositório-fonte.
 * Exemplo: isManagedAegisFile({ filePath: 'AGENTS.md', repoRoot: '/tmp/app' })
 * @param {{ filePath: string; repoRoot: string; cwd?: string }} options
 * @returns {boolean}
 */
function isManagedAegisFile({ filePath, repoRoot, cwd = repoRoot }) {
  if (!filePath || process.env.AEGIS_ALLOW_GUARDRAIL_EDIT === '1') return false;
  if (isAegisSourceRepository(repoRoot) || isInsideRepoTemplatesDir(filePath, repoRoot)) return false;
  const absRoot = resolveCanonicalTarget(process.cwd(), repoRoot);
  const absTarget = resolveCanonicalTarget(cwd, filePath);
  const relPosix = path.relative(absRoot, absTarget).replace(/\\/g, '/');
  if (!relPosix || relPosix.startsWith('..') || path.isAbsolute(relPosix)) return false;
  if (!MANAGED_SURFACE_RE.test(relPosix)) return false;
  try {
    if (!fs.existsSync(absTarget) || !fs.statSync(absTarget).isFile()) return false;
    return MANAGED_MARKER_RE.test(readFileHeaderBytes(absTarget));
  } catch {
    return false;
  }
}

function buildManagedFileDenyMessage(targetPath) {
  return `Proteção Aegis Managed: "${targetPath}" contém o marcador aegis:managed e é gerenciado pelo Aegis Harness. Grave customizações do projeto ou /learn em .agents/rules/project-<tema>.md.`;
}

function findManagedTargetInInlineEval(rawCommand, repoRoot, cwd) {
  for (const match of rawCommand.matchAll(INLINE_MANAGED_CANDIDATE_RE)) {
    const candidate = match[0];
    if (isManagedAegisFile({ filePath: candidate, repoRoot, cwd })) return candidate;
  }
  return '';
}

function evaluateWriteGuard(normReq) {
  if (!normReq.filePath) return null;
  const repoRoot = resolveRepoRoot(normReq.cwd);
  if (isProtectedGuardrailPath(normReq.filePath, repoRoot)) {
    return buildDenyDecision(`Proteção de Guardrail (F-07): edição autônoma bloqueada em ${normReq.filePath}.`);
  }
  if (isManagedAegisFile({ filePath: normReq.filePath, repoRoot, cwd: normReq.cwd })) {
    return buildDenyDecision(buildManagedFileDenyMessage(normReq.filePath));
  }
  const normPath = normReq.filePath.replace(/\\/g, '/');
  if (normPath === 'implementation_plan.md' || normPath.endsWith('/implementation_plan.md')) {
    return evaluatePlanSubmission(normReq);
  }
  if (!isPrePlanAllowedPath(normReq.filePath, repoRoot) && !hasValidPlanAuthorization(repoRoot)) {
    return softDenyOrWarn(
      repoRoot,
      'BUILD bloqueado (Plan-Before-Code Gate): nenhum plano validado (planValidatedAt) para o HEAD atual. Rode blast-radius e valide implementation_plan.md (Confidence >= 95%, Gherkin, 1º Goldfish GF-01) antes de editar código-fonte.',
    );
  }
  return null;
}

function readShellQuoteSpan(cmd, startIdx) {
  const quote = cmd[startIdx];
  let out = '';
  let idx = startIdx + 1;
  while (idx < cmd.length) {
    if (quote === '"' && cmd[idx] === '\\' && idx + 1 < cmd.length) {
      out += cmd[idx + 1];
      idx += 2;
      continue;
    }
    if (cmd[idx] === quote) return { text: out, nextIdx: idx + 1 };
    out += cmd[idx];
    idx += 1;
  }
  return { text: out, nextIdx: cmd.length };
}

function consumeShellOperator(cmd, idx, prevChar) {
  const ch = cmd[idx];
  if (ch === ';' || ch === '\r' || ch === '\n') return { kind: 'sep', step: 1 };
  if (ch === '|') return { kind: 'sep', step: cmd[idx + 1] === '|' ? 2 : 1 };
  if (ch === '&' && cmd[idx + 1] === '&') return { kind: 'sep', step: 2 };
  if (ch === '>' && prevChar !== '-' && prevChar !== '=') {
    return { kind: 'redirect', step: cmd[idx + 1] === '>' ? 2 : 1 };
  }
  return null;
}

function advanceShellToken({ cleaned, idx, state }) {
  const ch = cleaned[idx];
  if (ch === '"' || ch === "'") {
    const span = readShellQuoteSpan(cleaned, idx);
    return { nextIdx: span.nextIdx, state: { buf: state.buf + span.text, hasWord: true }, emitted: [] };
  }
  if (ch === ' ' || ch === '\t') {
    const emitted = state.hasWord ? [{ kind: /** @type {const} */ ('word'), value: state.buf }] : [];
    return { nextIdx: idx + 1, state: { buf: '', hasWord: false }, emitted };
  }
  const op = consumeShellOperator(cleaned, idx, idx > 0 ? cleaned[idx - 1] : '');
  if (op) {
    const isFdPrefix = op.kind === 'redirect' && /^(?:\d+|\*)$/.test(state.buf);
    const emitted = [];
    if (state.hasWord && !isFdPrefix) emitted.push({ kind: /** @type {const} */ ('word'), value: state.buf });
    emitted.push({ kind: op.kind, value: ch });
    return { nextIdx: idx + op.step, state: { buf: '', hasWord: false }, emitted };
  }
  return { nextIdx: idx + 1, state: { buf: state.buf + ch, hasWord: true }, emitted: [] };
}

function tokenizeShellCommand(rawCommand) {
  const cleaned = rawCommand.replace(/\d*>&(?:\d+|-)/g, ' ').replace(/&>\s*(?:\/dev\/null|NUL|\$null)\b/gi, ' ');
  /** @type {Array<{ kind: 'word' | 'redirect' | 'sep'; value: string }>} */
  const tokens = [];
  let state = { buf: '', hasWord: false };
  let idx = 0;
  while (idx < cleaned.length) {
    const step = advanceShellToken({ cleaned, idx, state });
    tokens.push(...step.emitted);
    idx = step.nextIdx;
    state = step.state;
  }
  if (state.hasWord) tokens.push({ kind: 'word', value: state.buf });
  return tokens;
}

function consumeRedirectToken(tokens, idx) {
  const nextTok = tokens[idx + 1];
  if (!nextTok || nextTok.kind !== 'word') return { nextIdx: idx, redirect: '' };
  const redirect = NULL_REDIRECT_SINKS.has(nextTok.value.toLowerCase()) ? '' : nextTok.value;
  return { nextIdx: idx + 1, redirect };
}

function splitTokensIntoSegments(tokens) {
  /** @type {Array<{ words: string[]; redirects: string[] }>} */
  const segments = [];
  let current = { words: [], redirects: [] };
  const hasContent = (seg) => seg.words.length > 0 || seg.redirects.length > 0;
  for (let idx = 0; idx < tokens.length; idx += 1) {
    const tok = tokens[idx];
    if (tok.kind === 'sep') {
      if (hasContent(current)) segments.push(current);
      current = { words: [], redirects: [] };
    } else if (tok.kind === 'redirect') {
      const res = consumeRedirectToken(tokens, idx);
      if (res.redirect) current.redirects.push(res.redirect);
      idx = res.nextIdx;
    } else {
      current.words.push(tok.value);
    }
  }
  if (hasContent(current)) segments.push(current);
  return segments;
}

function normalizeCmdBin(firstWord) {
  return path.posix.basename(firstWord.replace(/\\/g, '/')).replace(/\.(?:exe|cmd|bat)$/i, '').toLowerCase();
}

const BASE64_CHUNK_LEN = 4;
const MAX_SUBSHELL_DEPTH = 4;

function isDenoEvalSubcommand(args) {
  for (let idx = 0; idx < args.length; idx += 1) {
    const arg = args[idx];
    if (!arg.startsWith('-')) return arg.toLowerCase() === 'eval';
    if ((arg === '--config' || arg === '-c' || arg === '--import-map') && args[idx + 1]) idx += 1;
  }
  return false;
}

function isPwshEncodedSegment(words) {
  const offset = words[0] === '&' ? 1 : 0;
  if (!PWSH_SHELL_BINS.has(normalizeCmdBin(words[offset] ?? ''))) return false;
  return words.slice(offset + 1).some((w) => PWSH_ENC_FLAGS.has(w.toLowerCase()));
}

function decodeUtf16LeBase64(b64Token) {
  const clean = b64Token.trim();
  if (clean.length < BASE64_CHUNK_LEN || clean.length % BASE64_CHUNK_LEN !== 0) return '';
  if (!/^[A-Za-z0-9+/]+=*$/.test(clean)) return '';
  return Buffer.from(clean, 'base64').toString('utf16le');
}

function extractPwshEncodedPayloads(words) {
  const offset = words[0] === '&' ? 1 : 0;
  if (!PWSH_SHELL_BINS.has(normalizeCmdBin(words[offset] ?? ''))) return [];
  const decoded = [];
  for (let idx = offset + 1; idx < words.length; idx += 1) {
    if (!PWSH_ENC_FLAGS.has(words[idx].toLowerCase()) || !words[idx + 1]) continue;
    const text = decodeUtf16LeBase64(words[idx + 1]);
    if (text) decoded.push(text);
    idx += 1;
  }
  return decoded;
}

function extractPwshCommandBody(words) {
  const offset = words[0] === '&' ? 1 : 0;
  if (!PWSH_SHELL_BINS.has(normalizeCmdBin(words[offset] ?? ''))) return '';
  for (let idx = offset + 1; idx < words.length; idx += 1) {
    if (PWSH_CMD_FLAGS.has(words[idx].toLowerCase())) return words.slice(idx + 1).join(' ').trim();
  }
  return '';
}

function extractNestedSubshellScripts(segments) {
  const nested = [];
  for (const seg of segments) {
    nested.push(...extractPwshEncodedPayloads(seg.words));
    const pwshBody = extractPwshCommandBody(seg.words);
    if (pwshBody) nested.push(pwshBody);
  }
  return nested;
}

function isInlineEvalSegment(words) {
  if (words.length === 0) return false;
  if (words.some((w) => DOTNET_FILE_MUTATION_RE.test(w)) || isPwshEncodedSegment(words)) return true;
  const offset = words[0] === '&' ? 1 : 0;
  const bin = normalizeCmdBin(words[offset] ?? '');
  const args = words.slice(offset + 1);
  if (bin === 'deno') return isDenoEvalSubcommand(args);
  return args.length > 0 && INLINE_EVAL_BINS.has(bin) && args.some((w) => INLINE_EVAL_FLAGS.has(w.split('=')[0]));
}

function extractPwshCmdletTargets(args) {
  const explicitPaths = [];
  const positional = [];
  let explicitName = '';
  for (let idx = 0; idx < args.length; idx += 1) {
    const lower = args[idx].toLowerCase();
    if (PWSH_PATH_FLAGS.has(lower) && args[idx + 1]) explicitPaths.push(args[++idx]);
    else if (lower === '-name' && args[idx + 1]) explicitName = args[++idx];
    else if (PWSH_VALUE_FLAGS.has(lower)) idx += 1;
    else if (!args[idx].startsWith('-')) positional.push(args[idx]);
  }
  if (explicitPaths.length > 0) {
    return explicitName ? explicitPaths.map((p) => path.posix.join(p.replace(/\\/g, '/'), explicitName)) : explicitPaths;
  }
  return explicitName ? [explicitName] : positional.slice(0, 1);
}

function extractInPlaceEditTargets(bin, args) {
  const isInPlace = args.some((a) => a === '-i' || a.startsWith('-i') || a === '--in-place');
  if (!isInPlace) return [];
  const hasExplicitExpr = args.some((a) => a === '-e' || a === '-f');
  const positional = [];
  for (let idx = 0; idx < args.length; idx += 1) {
    if ((args[idx] === '-e' || args[idx] === '-f') && args[idx + 1]) {
      idx += 1;
      continue;
    }
    if (!args[idx].startsWith('-')) positional.push(args[idx]);
  }
  return bin === 'sed' && !hasExplicitExpr ? positional.slice(1) : positional;
}

function extractCopyMoveTargets(bin, args) {
  const explicit = [];
  const positional = [];
  for (let idx = 0; idx < args.length; idx += 1) {
    const lower = args[idx].toLowerCase();
    if (PWSH_PATH_FLAGS.has(lower) && args[idx + 1]) {
      explicit.push(args[idx + 1]);
      idx += 1;
    } else if (!args[idx].startsWith('-')) {
      positional.push(args[idx]);
    }
  }
  if (bin === 'mv' || bin === 'move-item') return [...explicit, ...positional];
  return explicit.length > 0 ? explicit.slice(-1) : positional.slice(-1);
}

function extractCommandMutationTargets(words) {
  if (words.length === 0) return [];
  const offset = words[0] === '&' ? 1 : 0;
  const bin = normalizeCmdBin(words[offset] ?? '');
  const args = words.slice(offset + 1);
  if (bin === 'tee') return args.filter((a) => !a.startsWith('-'));
  if (PWSH_WRITE_CMDLETS.has(bin)) return extractPwshCmdletTargets(args);
  if (bin === 'sed' || bin === 'perl') return extractInPlaceEditTargets(bin, args);
  if (DELETE_BINS.has(bin)) return args.filter((a) => !a.startsWith('-'));
  if (COPY_MOVE_BINS.has(bin)) return extractCopyMoveTargets(bin, args);
  return [];
}

function commandMentionsGuardrailOutsideTemplates(rawCommand, repoRoot) {
  if (process.env.AEGIS_ALLOW_GUARDRAIL_EDIT === '1') return false;
  const normCmd = rawCommand.replace(/\\/g, '/');
  for (const suffix of PROTECTED_GUARDRAIL_SUFFIXES) {
    if (!normCmd.includes(suffix)) continue;
    const tokenMatch = normCmd.match(new RegExp(`[A-Za-z0-9_./:-]*${suffix.replace(/\./g, '\\.')}[A-Za-z0-9_.-]*`));
    const candidate = tokenMatch ? tokenMatch[0] : suffix;
    if (!isInsideRepoTemplatesDir(candidate, repoRoot)) return true;
  }
  return false;
}

function evaluateManagedShellTargets({ writeTargets, hasInlineEval, rawCommand, repoRoot, cwd }) {
  const hitManaged = writeTargets.find((target) => isManagedAegisFile({ filePath: target, repoRoot, cwd }));
  if (hitManaged) return buildDenyDecision(buildManagedFileDenyMessage(hitManaged));
  if (hasInlineEval) {
    const inlineManaged = findManagedTargetInInlineEval(rawCommand, repoRoot, cwd);
    if (inlineManaged) return buildDenyDecision(buildManagedFileDenyMessage(inlineManaged));
  }
  return null;
}

function evaluateParsedShellSegments({ segments, rawCommand, repoRoot, cwd }) {
  const writeTargets = segments.flatMap((seg) => [...seg.redirects, ...extractCommandMutationTargets(seg.words)]);
  const hasInlineEval = segments.some((seg) => isInlineEvalSegment(seg.words));
  const hitProtectedTarget = writeTargets.find((target) => isProtectedGuardrailPath(target, repoRoot));
  if (hitProtectedTarget) {
    return buildDenyDecision(`Proteção de Guardrail (F-07): mutação via shell bloqueada em ${hitProtectedTarget}.`);
  }
  if (hasInlineEval && commandMentionsGuardrailOutsideTemplates(rawCommand, repoRoot)) {
    return buildDenyDecision('Proteção de Guardrail (F-07): avaliação inline referenciando guardrail protegido bloqueada.');
  }
  const managedDecision = evaluateManagedShellTargets({ writeTargets, hasInlineEval, rawCommand, repoRoot, cwd });
  if (managedDecision) return managedDecision;
  if (hasValidPlanAuthorization(repoRoot)) return null;
  if (hasInlineEval) {
    return softDenyOrWarn(
      repoRoot,
      'BUILD bloqueado (Plan-Before-Code Gate): execução inline (node -e / python -c) bloqueada antes de validar implementation_plan.md.',
      { continueOnWarn: true },
    );
  }
  const blockedPrePlan = writeTargets.find((target) => !isPrePlanAllowedPath(target, repoRoot));
  if (blockedPrePlan) {
    return softDenyOrWarn(
      repoRoot,
      `BUILD bloqueado (Plan-Before-Code Gate): escrita via shell bloqueada em "${blockedPrePlan}" sem plano validado (planValidatedAt).`,
      { continueOnWarn: true },
    );
  }
  return null;
}

function evaluateNestedSubshells(scripts, cwd, depth) {
  if (depth >= MAX_SUBSHELL_DEPTH) return null;
  for (const script of scripts) {
    const innerDecision = evaluateShellCommandGuard(script, cwd, depth + 1);
    if (innerDecision) return innerDecision;
  }
  return null;
}

function evaluateShellCommandGuard(rawCommand, cwd, depth = 0) {
  if (ENV_BYPASS_CMD_RE.test(rawCommand)) {
    return buildDenyDecision(
      'Bypass bloqueado (F-07): proibido definir AEGIS_PLAN_BYPASS, AEGIS_ALLOW_GUARDRAIL_EDIT ou AEGIS_BOOTSTRAP_COMMIT via shell.',
    );
  }
  const repoRoot = resolveRepoRoot(cwd);
  const subshellMatch = rawCommand.match(SUBSHELL_WRAPPER_RE);
  if (subshellMatch && depth < MAX_SUBSHELL_DEPTH) {
    const innerDecision = evaluateShellCommandGuard(subshellMatch[2], cwd, depth + 1);
    if (innerDecision) return innerDecision;
  }
  const segments = splitTokensIntoSegments(tokenizeShellCommand(rawCommand));
  const nestedDecision = evaluateNestedSubshells(extractNestedSubshellScripts(segments), cwd, depth);
  if (nestedDecision) return nestedDecision;
  return evaluateParsedShellSegments({ segments, rawCommand, repoRoot, cwd });
}

function isGitCommitCommand(rawCommand) {
  const withoutQuotedMessages = rawCommand.replace(/(["'])(?:\\.|(?!\1)[\s\S])*\1/g, '""');
  return /(?:^|[;&|\r\n])\s*(?:&\s*)?git(?:\s+(?:-[Cc]\s+\S+|--git-dir(?:=\S+|\s+\S+)|--work-tree(?:=\S+|\s+\S+)|--no-pager))*\s+commit(?:\s|$)/m.test(
    withoutQuotedMessages,
  );
}

function hasBannedCommitFlags(rawCommand) {
  const stripped = rawCommand.replace(/(["'])(?:\\.|(?!\1)[\s\S])*\1/g, '""');
  return /(?:\s|^)(?:-[a-zA-Z]*[an][a-zA-Z]*|--all|--no-verify)(?=\s|$)/.test(stripped);
}

const HARNESS_META_COMMIT_RE = /^(?:(?:\.agents?|\.claude|\.opencode|\.github|\.husky|\.githooks|docs|rules|scripts|workspace)\/|AGENTS\.md$|CLAUDE\.md$|harness\.config\.json$|knip\.jsonc?$|\.dependency-cruiser\.c?js$|sgconfig\.yml$)/;
const BOOTSTRAP_STAGED_RE = /^(?:(?:\.agents?|\.claude|\.opencode|\.github|\.husky|\.githooks|configs|docs|rules|scripts|workspace)\/|\.cursor\/(?:hooks|mcp)\.json$|\.kiro\/steering\/aegis\.md$|AGENTS\.md$|CLAUDE\.md$|harness\.config\.json$|\.mcp\.json$|\.gitignore$|knip\.jsonc?$|\.dependency-cruiser\.c?js$|sgconfig\.yml$|repomix\.config\.json$)/;

function isDocOrChoreStagedFile(relFile) {
  if (!relFile || GOVERNANCE_STAGED_RE.test(relFile)) return false;
  const isGuardrail = PROTECTED_GUARDRAIL_SUFFIXES.some(
    (suffix) => relFile === suffix || relFile.startsWith(suffix) || relFile.includes(`/${suffix}`),
  );
  return !isGuardrail && DOC_OR_CHORE_STAGED_RE.test(relFile);
}

/**
 * Indica se o arquivo é isento da trava de escopo do blast-radius (docs, chores ou metadados do harness).
 * Exemplo: isBlastRadiusMetaExempt('docs/PRD.md') // true
 * @param {string} relFile
 * @returns {boolean}
 */
export function isBlastRadiusMetaExempt(relFile) {
  return HARNESS_META_COMMIT_RE.test(relFile) || isDocOrChoreStagedFile(relFile);
}

function isStrictlyAdditiveFinOpsDiff(repoRoot) {
  let diffOut = '';
  try {
    diffOut = runGitSafe(['diff', '--cached', '--unified=0', '--', FINOPS_HISTORY_REL_PATH], repoRoot);
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'finops_diff_warn', error: String(err) })}\n`);
    }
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

function validateStagedEntry(entryCtx) {
  const { repoRoot, relFile, stagedSha, stamp, allowedScope, verifiedBlobs } = entryCtx;
  const isExemptMeta = isBlastRadiusMetaExempt(relFile);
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
  if (readHeadShaOrUnborn(repoRoot) === 'UNBORN') return { ok: true, entries: [], reason: '' };
  let diffRaw = '';
  try {
    diffRaw = runGitSafe(['diff', '--cached', '--raw', '-z', '--no-abbrev', '--no-renames'], repoRoot);
  } catch (err) {
    return { ok: false, entries: [], reason: `Falha ao inspecionar git diff --cached: ${err instanceof Error ? err.message : String(err)}` };
  }
  const parts = diffRaw.split('\0');
  const entries = [];
  for (let idx = 0; idx + 1 < parts.length; idx += 2) {
    const meta = parts[idx].trim();
    const rawFile = parts[idx + 1];
    if (!meta.startsWith(':') || !rawFile) continue;
    const stagedSha = meta.endsWith('D') ? DELETED_BLOB_SHA : (meta.split(/\s+/)[3] ?? '');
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

const FINOPS_COMMIT_WRAPPER_CANDIDATES = [
  '.agents/scripts/aegis-commit.mjs',
  '.agent/scripts/aegis-commit.mjs',
  'templates/scripts/aegis-commit.mjs',
];

function findActiveFinOpsCommitWrapper(repoRoot) {
  if (!fs.existsSync(path.join(repoRoot, FINOPS_HISTORY_REL_PATH))) return '';
  return FINOPS_COMMIT_WRAPPER_CANDIDATES.find((rel) => fs.existsSync(path.join(repoRoot, rel))) ?? '';
}

/**
 * Localiza o primeiro arquivo proibido (guardrail F-07 ou `aegis:managed`) em uma lista de caminhos de hotfix.
 * Exemplo: findBlockedHotfixFile(repoRoot, ['harness.config.json'])
 * @param {string} repoRoot
 * @param {string[]} relFiles
 * @returns {{ file: string; kind: 'guardrail' | 'managed'; reason: string } | null}
 */
export function findBlockedHotfixFile(repoRoot, relFiles) {
  for (const relFile of relFiles) {
    const absTarget = path.resolve(repoRoot, relFile);
    if (isProtectedGuardrailPath(absTarget, repoRoot)) {
      return {
        file: relFile,
        kind: 'guardrail',
        reason: `Hotfix bloqueado (F-07): proibido alterar guardrail protegido (${relFile}) em hotfix emergencial.`,
      };
    }
    if (isManagedAegisFile({ filePath: absTarget, repoRoot })) {
      return {
        file: relFile,
        kind: 'managed',
        reason: `Hotfix bloqueado (aegis:managed): proibido alterar arquivo gerenciado (${relFile}) em hotfix emergencial.`,
      };
    }
  }
  return null;
}

function evaluateHotfixPreCommitBypass(repoRoot, stagedEntries) {
  if (process.env.AEGIS_HOTFIX_COMMIT !== '1') return null;
  const tokenCheck = validateHotfixToken(repoRoot);
  if (!tokenCheck.valid) {
    return buildDenyDecision(`Hotfix bloqueado (fail-closed): ${tokenCheck.reason}`);
  }
  const blocked = findBlockedHotfixFile(repoRoot, stagedEntries.map((entry) => entry.relFile));
  if (blocked) return buildDenyDecision(blocked.reason);
  return buildAllowDecision();
}

function evaluateGitCommitGuard(rawCommand, cwd, { enforceFinOpsWrapper = false, warnEvent = '' } = {}) {
  if (hasBannedCommitFlags(rawCommand)) {
    return buildDenyDecision('Proibido usar git commit -a / --all / --no-verify / -n. Faça staging cirúrgico e mantenha os hooks.');
  }
  const repoRoot = resolveRepoRoot(cwd);
  const softFail = (reason) => softDenyOrWarn(repoRoot, reason, { warnEvent });
  const budget = checkRuleFilesBudget(repoRoot);
  if (!budget.ok) return softFail(budget.error ?? 'Rule files exceed budget');
  const staged = readStagedEntries(repoRoot);
  if (!staged.ok) return buildDenyDecision(staged.reason);
  const hotfixDecision = evaluateHotfixPreCommitBypass(repoRoot, staged.entries);
  if (hotfixDecision) return hotfixDecision;
  if (enforceFinOpsWrapper && staged.entries.length > 0) {
    const finopsWrapper = findActiveFinOpsCommitWrapper(repoRoot);
    if (finopsWrapper && !staged.entries.some((e) => e.relFile === FINOPS_HISTORY_REL_PATH)) {
      return softFail(
        `FinOps Pré-Commit obrigatório: este repositório possui docs/FINOPS_HISTORY.md e ${finopsWrapper}. Use "node ${finopsWrapper} -m \\"<mensagem>\\" -- <arquivos>" para definir a label, atualizar docs/FINOPS_HISTORY.md e avançar o watermark no mesmo commit.`,
      );
    }
  }
  const isDocOrChoreCommit = staged.entries.length > 0 && staged.entries.every((e) => isDocOrChoreStagedFile(e.relFile));
  const localStamp = readJsonSafe(path.join(resolveGitDir(repoRoot), 'aegis-gate-stamp.json'), null);
  const stampCheck = validateCommitStamps(localStamp, isDocOrChoreCommit);
  if (!stampCheck.ok) return softFail(stampCheck.reason);
  if (localStamp.headSha !== readHeadShaOrUnborn(repoRoot)) {
    return softFail('Commit bloqueado: HEAD mudou desde o último carimbo de verificação.');
  }
  const mergedStamp = readGateStamp(repoRoot) ?? localStamp;
  const blobCheck = verifyStagedEntriesAgainstStamp(repoRoot, mergedStamp, staged.entries);
  return blobCheck.ok ? buildAllowDecision() : softFail(blobCheck.reason);
}

function evaluateGitPreCommit(cwd = process.cwd()) {
  return evaluateBootstrapPreCommitIfActive(cwd) ?? evaluateGitCommitGuard('git commit', cwd, { warnEvent: 'pre_commit_warn' });
}

/**
 * Avalia um evento `PreToolUse` (Antigravity, Claude Code, Codex CLI ou OpenCode) com política fail-closed.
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
    if (normReq.command) {
      const shellDecision = evaluateShellCommandGuard(normReq.command, normReq.cwd);
      if (shellDecision) return formatDecisionForHost(shellDecision, normReq.host);
      if (isGitCommitCommand(normReq.command)) {
        return formatDecisionForHost(evaluateGitCommitGuard(normReq.command, normReq.cwd, { enforceFinOpsWrapper: true }), normReq.host);
      }
    }
    return buildAllowDecision(normReq.host);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return buildDenyDecision(`Erro interno fail-closed no Aegis Hook Guard: ${detail}`);
  }
}

function resolveCustomHooksRelPrefix(repoRoot) {
  try {
    const cfg = runGitSafe(['config', '--get', 'core.hooksPath'], repoRoot).trim();
    if (!cfg) return '';
    const rel = path.relative(repoRoot, path.resolve(repoRoot, cfg)).replace(/\\/g, '/').replace(/\/+$/, '');
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : '';
  } catch {
    return '';
  }
}

function isBootstrapStagedFileAllowed(relFile, customHooksRel) {
  if (BOOTSTRAP_STAGED_RE.test(relFile)) return true;
  return Boolean(customHooksRel) && (relFile === `${customHooksRel}/pre-commit` || relFile === `${customHooksRel}/post-commit`);
}

function evaluateBootstrapPreCommitIfActive(cwd) {
  if (process.env.AEGIS_BOOTSTRAP_COMMIT !== '1') return null;
  const repoRoot = resolveRepoRoot(cwd);
  const budget = checkRuleFilesBudget(repoRoot);
  if (!budget.ok) return buildDenyDecision(budget.error ?? 'Rule files exceed budget');
  try {
    const customHooksRel = resolveCustomHooksRelPrefix(repoRoot);
    const raw = runGitSafe(['diff', '--cached', '--name-only', '-z'], repoRoot);
    const stagedPaths = raw.split('\0').map((p) => p.replace(/\\/g, '/')).filter(Boolean);
    if (stagedPaths.length > 0 && stagedPaths.every((relFile) => isBootstrapStagedFileAllowed(relFile, customHooksRel))) {
      return buildAllowDecision();
    }
  } catch {
    return null;
  }
  return null;
}

function handleCliFlagMode(argv) {
  if (argv.includes('--check-rules')) {
    const repoRoot = resolveRepoRoot(process.cwd());
    const check = checkRuleFilesBudget(repoRoot);
    if (!check.ok && readEnforcementMode(repoRoot) === 'warn') {
      process.stderr.write(`[WARN] [aegis enforcement=warn] ${check.error ?? 'Rule files exceed budget'}\n`);
      process.stderr.write(`${JSON.stringify({ event: 'rules_budget_warn', enforcement: 'warn', ...check })}\n`);
      return 0;
    }
    const stream = check.ok ? process.stdout : process.stderr;
    stream.write(`${JSON.stringify({ event: check.ok ? 'rules_budget_ok' : 'rules_budget_exceeded', ...check })}\n`);
    return check.ok ? 0 : 1;
  }
  if (argv.includes('--pre-commit')) {
    const res = evaluateGitPreCommit(process.cwd());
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
    const rawStdin = (explicitStdin ?? fs.readFileSync(0, 'utf8')).replace(/^\uFEFF/, '');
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

function normalizeEntryComparePath(filePath) {
  try {
    const real = typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native(filePath) : fs.realpathSync(filePath);
    return process.platform === 'win32' ? real.toLowerCase() : real;
  } catch {
    const resolved = path.resolve(filePath);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  }
}

const isDirectMain = Boolean(
  process.argv[1] && normalizeEntryComparePath(process.argv[1]) === normalizeEntryComparePath(fileURLToPath(import.meta.url)),
);
if (isDirectMain) {
  runCli();
}
