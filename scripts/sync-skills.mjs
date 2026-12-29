#!/usr/bin/env node
// @ts-check
/**
 * scripts/sync-skills.mjs — Sincronizador Auditado de Agent Skills (`npm run sync:skills`)
 *
 * Verifica novos commits nos repositórios externos listados em `sources.manifest.json`,
 * baixa para área temporária, executa auditoria estrutural e de segurança (`validateSkillDir` +
 * verificação de Unicode Bidi e comandos remotos perigosos) e atualiza `skills/fallback-cache/`
 * + `pinnedCommit`. Se alguma skill reprovar na auditoria, exibe os achados e pergunta ao usuário
 * se deseja realmente aplicar a atualização.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { copyDirRecursive, copyFileResilient, writeTextResilient } from '../bin/lib/skill-sync.mjs';
import { validateSkillDir } from '../skills/sovereign/skill-studio/scripts/validate-skill.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_HARNESS_ROOT = path.resolve(__dirname, '..');
const GIT_TIMEOUT_MS = 60000;
const SHORT_SHA_LEN = 8;
const RM_MAX_RETRIES = 3;
const RM_RETRY_DELAY_MS = 150;
const BIDI_CONTROL_RE = /[\u202A-\u202E\u2066-\u2069]/;
const PIPE_TO_SHELL_RE = /\b(?:curl|wget)\b[^\n|]*\|\s*(?:bash|sh|zsh|pwsh|powershell)\b/i;
const ILLUSTRATIVE_INLINE_PIPE_RE = /^(?:curl|wget)(?:\s+(?:\.\.\.|<[^>]+>))?\s*\|\s*(?:bash|sh|zsh|pwsh|powershell)$/i;
const PS_IEX_REMOTE_RE = /\b(?:iex|Invoke-Expression)\s*\(\s*(?:iwr|Invoke-WebRequest|irm|Invoke-RestMethod)\b/i;
const TEXT_AUDIT_EXTS = new Set(['.md', '.mjs', '.js', '.cjs', '.ts', '.mts', '.py', '.sh', '.ps1', '.json', '.yml', '.yaml']);

function stripIllustrativeMarkdownInlineCode(content) {
  return content.replace(
    /(^|\n)(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\2[ \t]*(?=\n|$)|`([^`\n]+)`/g,
    (match, _prefix, fence, inlineCode) => {
      if (fence) return match;
      return ILLUSTRATIVE_INLINE_PIPE_RE.test(String(inlineCode ?? '').trim()) ? '' : match;
    },
  );
}

function defaultPrint(message) {
  process.stdout.write(`${message}\n`);
}

function parseSyncCliArgs(argv) {
  const opts = { dryRun: false, nonInteractive: false, onlyId: '' };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--non-interactive') opts.nonInteractive = true;
    else if (arg === '--only' && argv[i + 1]) opts.onlyId = String(argv[++i]);
  }
  return opts;
}

function cleanupTempDir(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return;
  try {
    fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: RM_MAX_RETRIES, retryDelay: RM_RETRY_DELAY_MS });
  } catch {
    // Melhor esforço na limpeza de diretório temporário
  }
}

function sanitizeBranchName(branch) {
  const cleaned = String(branch || 'main').trim();
  if (!cleaned || cleaned.startsWith('-')) throw new Error(`Branch inválida: "${cleaned}"`);
  return cleaned;
}

const GIT_MAX_ATTEMPTS = 3;
const GIT_RETRY_DELAY_MS = 150;
const SLEEP_INT32_BYTES = 4;

function execGitWithRetry(args, options) {
  for (let attempt = 1; attempt <= GIT_MAX_ATTEMPTS; attempt += 1) {
    try {
      return execFileSync('git', args, options);
    } catch (err) {
      if (attempt === GIT_MAX_ATTEMPTS) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(SLEEP_INT32_BYTES)), 0, 0, attempt * GIT_RETRY_DELAY_MS);
    }
  }
  return '';
}

function resolveRemoteHeadSha(repoUrl, branch) {
  const ref = `refs/heads/${sanitizeBranchName(branch)}`;
  const output = String(execGitWithRetry(
    ['ls-remote', '--', repoUrl, ref],
    { encoding: 'utf8', timeout: GIT_TIMEOUT_MS, shell: false },
  )).trim();
  const firstLine = output.split(/\r?\n/)[0] ?? '';
  const sha = firstLine.split(/\s+/)[0] ?? '';
  return /^[0-9a-f]{40}$/i.test(sha) ? sha.toLowerCase() : '';
}

function cloneUpstreamToTemp(upstream) {
  const args = ['clone', '--depth', '1', '--branch', sanitizeBranchName(upstream.branch), '--', upstream.repo];
  for (let attempt = 1; attempt <= GIT_MAX_ATTEMPTS; attempt += 1) {
    const tempCloneDir = fs.mkdtempSync(path.join(os.tmpdir(), `aegis-sync-${upstream.id}-`));
    try {
      execFileSync('git', [...args, tempCloneDir], { stdio: 'ignore', timeout: GIT_TIMEOUT_MS, shell: false });
      return tempCloneDir;
    } catch (err) {
      cleanupTempDir(tempCloneDir);
      if (attempt === GIT_MAX_ATTEMPTS) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(SLEEP_INT32_BYTES)), 0, 0, attempt * GIT_RETRY_DELAY_MS);
    }
  }
  throw new Error(`Falha ao clonar ${upstream.id}`);
}

function stageUpstreamSkills(upstream, tempCloneDir, stageRoot) {
  const sourceBase = upstream.remoteSubdir ? path.join(tempCloneDir, upstream.remoteSubdir) : tempCloneDir;
  const hasInclude = Array.isArray(upstream.includeFiles) && upstream.includeFiles.length > 0;
  /** @type {Array<{ skillName: string; stagedDir: string }>} */
  const staged = [];
  for (const skillName of upstream.skills ?? []) {
    const directCandidate = path.join(sourceBase, skillName);
    const srcSkill = fs.existsSync(directCandidate)
      ? directCandidate
      : (hasInclude || fs.existsSync(path.join(sourceBase, 'SKILL.md')) ? sourceBase : '');
    if (!srcSkill || !fs.existsSync(srcSkill)) continue;
    const destDir = path.join(stageRoot, skillName);
    copyDirRecursive(srcSkill, destDir, upstream);
    const rootLicense = path.join(tempCloneDir, 'LICENSE');
    const destLicense = path.join(destDir, 'LICENSE');
    if (hasInclude && fs.existsSync(rootLicense) && !fs.existsSync(destLicense)) {
      copyFileResilient(rootLicense, destLicense);
    }
    staged.push({ skillName, stagedDir: destDir });
  }
  return staged;
}

function collectFilesRecursive(dirPath, outFiles) {
  if (!fs.existsSync(dirPath)) return;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) collectFilesRecursive(full, outFiles);
    else if (entry.isFile()) outFiles.push(full);
  }
}

function scanSkillSecurityPatterns(stagedDir, skillName) {
  /** @type {string[]} */
  const files = [];
  collectFilesRecursive(stagedDir, files);
  if (files.length === 0) return [`[${skillName}] diretório da skill está vazio.`];
  /** @type {string[]} */
  const issues = [];
  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    if (!TEXT_AUDIT_EXTS.has(ext)) continue;
    const rel = path.relative(stagedDir, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf8');
    if (BIDI_CONTROL_RE.test(content)) issues.push(`[${skillName}] Unicode Bidi (Trojan Source) detectado em ${rel}`);
    const pipeTarget = ext === '.md' ? stripIllustrativeMarkdownInlineCode(content) : content;
    if (PIPE_TO_SHELL_RE.test(pipeTarget) || PS_IEX_REMOTE_RE.test(pipeTarget)) {
      issues.push(`[${skillName}] Padrão de execução remota via pipe detectado em ${rel}`);
    }
  }
  return issues;
}

/**
 * Audita uma skill staged (estrutura via `validateSkillDir` + varredura de segurança).
 * Exemplo: const result = auditStagedSkillDir(dir, 'my-skill');
 * @param {string} stagedDir
 * @param {string} skillName
 */
export function auditStagedSkillDir(stagedDir, skillName) {
  /** @type {string[]} */
  const violations = [];
  /** @type {string[]} */
  const warnings = [];
  const skillMdPath = path.join(stagedDir, 'SKILL.md');
  if (fs.existsSync(skillMdPath)) {
    const validation = validateSkillDir(stagedDir);
    for (const item of validation.violations) {
      violations.push(`[${skillName}] ${item.code} (${item.file}): ${item.message}`);
    }
    for (const item of validation.warnings) {
      warnings.push(`[${skillName}] ${item.code} (${item.file}): ${item.message}`);
    }
  }
  violations.push(...scanSkillSecurityPatterns(stagedDir, skillName));
  return { ok: violations.length === 0, violations, warnings };
}

function auditAllStagedSkills(upstream, stagedSkills) {
  /** @type {string[]} */
  const violations = [];
  /** @type {string[]} */
  const warnings = [];
  if (stagedSkills.length === 0) {
    violations.push(`[${upstream.id}] nenhuma skill encontrada no repositório remoto.`);
    return { ok: false, violations, warnings };
  }
  for (const { skillName, stagedDir } of stagedSkills) {
    const res = auditStagedSkillDir(stagedDir, skillName);
    violations.push(...res.violations);
    warnings.push(...res.warnings);
  }
  return { ok: violations.length === 0, violations, warnings };
}

async function defaultConfirmPrompt(question) {
  if (!process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(question)).trim().toLowerCase();
    return answer === 's' || answer === 'sim' || answer === 'y' || answer === 'yes';
  } finally {
    rl.close();
  }
}

function makeTreeWritable(targetPath) {
  if (!fs.existsSync(targetPath)) return;
  const stat = fs.lstatSync(targetPath);
  try {
    fs.chmodSync(targetPath, stat.isDirectory() ? 0o755 : 0o666);
  } catch {
    // Melhor esforço ao liberar atributo read-only no Windows
  }
  if (!stat.isDirectory()) return;
  for (const entry of fs.readdirSync(targetPath)) {
    makeTreeWritable(path.join(targetPath, entry));
  }
}

function applyStagedUpstream(harnessRoot, upstream, stagedSkills) {
  const fallbackBase = path.join(harnessRoot, upstream.fallbackDir);
  fs.mkdirSync(fallbackBase, { recursive: true });
  for (const { skillName, stagedDir } of stagedSkills) {
    if (!fs.existsSync(stagedDir)) continue;
    const destSkillDir = path.join(fallbackBase, skillName);
    if (fs.existsSync(destSkillDir)) {
      makeTreeWritable(destSkillDir);
      fs.rmSync(destSkillDir, { recursive: true, force: true, maxRetries: RM_MAX_RETRIES, retryDelay: RM_RETRY_DELAY_MS });
    }
    copyDirRecursive(stagedDir, destSkillDir, { force: true });
  }
}

async function decideApplyOnAuditFailure({ upstream, audit, dryRun, nonInteractive, confirmFn, print }) {
  print(`⚠️  [AUDIT FAIL] ${upstream.id} apresentou ${audit.violations.length} falha(s) na auditoria:`);
  for (const violation of audit.violations) print(`   • ${violation}`);
  if (dryRun || nonInteractive) {
    print(`⏭️  [SKIP] Atualização de ${upstream.id} ignorada (${dryRun ? '--dry-run' : '--non-interactive'}).`);
    return false;
  }
  const approved = await confirmFn(`❓ Deseja aplicar a atualização de "${upstream.id}" mesmo com falhas na auditoria? [s/N]: `);
  if (!approved) print(`🛡️  [KEPT] Mantendo versão anterior segura de ${upstream.id}.`);
  return Boolean(approved);
}

async function applyOrRejectUpstreamUpdate({ upstream, stagedSkills, audit, shaDelta, remoteSha, harnessRoot, dryRun, nonInteractive, confirmFn, print }) {
  if (!audit.ok) {
    const proceed = await decideApplyOnAuditFailure({ upstream, audit, dryRun, nonInteractive, confirmFn, print });
    if (!proceed) return { status: 'rejected-audit', updatedSha: '' };
  }
  if (dryRun) {
    print(`🔎 [DRY-RUN] ${upstream.id} teria atualização (${shaDelta}) [${audit.ok ? 'AUDIT OK' : 'FORCED'}].`);
    return { status: 'dry-run', updatedSha: '' };
  }
  applyStagedUpstream(harnessRoot, upstream, stagedSkills);
  print(`🔄 [UPDATED] ${upstream.id} (${shaDelta}) [${audit.ok ? 'AUDIT OK' : 'APROVADO PELO USUÁRIO'}]`);
  return { status: audit.ok ? 'updated' : 'updated-forced', updatedSha: remoteSha };
}

async function processSingleUpstream({ upstream, harnessRoot, dryRun, nonInteractive, confirmFn, print }) {
  const currentSha = String(upstream.pinnedCommit ?? '').toLowerCase();
  let remoteSha = '';
  try {
    remoteSha = resolveRemoteHeadSha(upstream.repo, upstream.branch);
  } catch (err) {
    print(`⚠️  [OFFLINE/ERROR] Não foi possível consultar ${upstream.id}: ${String(err?.message ?? err)}`);
    return { status: 'error', updatedSha: '' };
  }
  if (!remoteSha || remoteSha === currentSha) {
    print(`✅ [UP-TO-DATE] ${upstream.id} (${(currentSha || remoteSha).slice(0, SHORT_SHA_LEN)})`);
    return { status: 'up-to-date', updatedSha: '' };
  }
  let tempCloneDir = '';
  let stageRoot = '';
  try {
    tempCloneDir = cloneUpstreamToTemp(upstream);
    stageRoot = fs.mkdtempSync(path.join(os.tmpdir(), `aegis-stage-${upstream.id}-`));
    const stagedSkills = stageUpstreamSkills(upstream, tempCloneDir, stageRoot);
    const audit = auditAllStagedSkills(upstream, stagedSkills);
    const shaDelta = `${currentSha.slice(0, SHORT_SHA_LEN) || 'none'} -> ${remoteSha.slice(0, SHORT_SHA_LEN)}`;
    return await applyOrRejectUpstreamUpdate({ upstream, stagedSkills, audit, shaDelta, remoteSha, harnessRoot, dryRun, nonInteractive, confirmFn, print });
  } catch (err) {
    print(`⚠️  [CLONE/SYNC ERROR] Falha ao sincronizar ${upstream.id}: ${String(err?.message ?? err)}`);
    return { status: 'error', updatedSha: '' };
  } finally {
    cleanupTempDir(tempCloneDir);
    cleanupTempDir(stageRoot);
  }
}

/**
 * Sincroniza todos os upstreams externos definidos em `sources.manifest.json` com auditoria prévia.
 * Exemplo: await syncAllUpstreamSkills({ harnessRoot: process.cwd(), dryRun: true });
 * @param {{ harnessRoot?: string; dryRun?: boolean; nonInteractive?: boolean; onlyId?: string; confirmFn?: (q: string) => Promise<boolean>; print?: (msg: string) => void }} [options]
 */
export async function syncAllUpstreamSkills({
  harnessRoot = DEFAULT_HARNESS_ROOT,
  dryRun = false,
  nonInteractive = false,
  onlyId = '',
  confirmFn = defaultConfirmPrompt,
  print = defaultPrint,
} = {}) {
  const manifestPath = path.join(harnessRoot, 'sources.manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const summary = { updated: 0, forced: 0, upToDate: 0, rejected: 0, errors: 0, dryRun: 0 };
  let manifestDirty = false;

  for (const upstream of manifest.upstreams ?? []) {
    if (!upstream.repo) continue;
    if (onlyId && upstream.id !== onlyId) continue;
    const outcome = await processSingleUpstream({ upstream, harnessRoot, dryRun, nonInteractive, confirmFn, print });
    if (outcome.status === 'updated') {
      upstream.pinnedCommit = outcome.updatedSha;
      manifestDirty = true;
      summary.updated += 1;
    } else if (outcome.status === 'updated-forced') {
      upstream.pinnedCommit = outcome.updatedSha;
      manifestDirty = true;
      summary.forced += 1;
    } else if (outcome.status === 'up-to-date') summary.upToDate += 1;
    else if (outcome.status === 'rejected-audit') summary.rejected += 1;
    else if (outcome.status === 'dry-run') summary.dryRun += 1;
    else summary.errors += 1;
  }

  if (manifestDirty && !dryRun) {
    writeTextResilient(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  print(`📦 [sync:skills] Concluído: updated=${summary.updated}, forced=${summary.forced}, upToDate=${summary.upToDate}, rejected=${summary.rejected}, errors=${summary.errors}`);
  return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const opts = parseSyncCliArgs(process.argv);
  await syncAllUpstreamSkills(opts);
}
