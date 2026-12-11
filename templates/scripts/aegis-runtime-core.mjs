#!/usr/bin/env node
/**
 * templates/scripts/aegis-runtime-core.mjs — Núcleo Profundo Compartilhado do Aegis Harness
 *
 * Centraliza resolução segura de diretórios Git (repositórios padrão, worktrees e submódulos
 * blindados contra CWE-22), persistência JSON atômica com retry NTFS (GF-01), carimbo unificado
 * `GateStampStore`, parser NUL-safe `-z` de porcelain UTF-8 e validação/resolução CWE-78 de
 * subprocessos multi-stack em Windows/POSIX (`GF-04`).
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BLOB_SHA_HEX_LEN = 40;
const GIT_MAX_BUFFER_BYTES = 64 * 1024 * 1024;
const MAX_POINTER_PREVIEW_LEN = 32;
const MAX_ATOMIC_RENAME_ATTEMPTS = 5;
const ATOMIC_RETRY_BASE_MS = 15;
const SHARED_INT32_BYTES = 4;
const PORCELAIN_MIN_TOKEN_LEN = 4;
const PORCELAIN_STATUS_LEN = 2;
const PORCELAIN_PATH_OFFSET = 3;

export const DELETED_BLOB_SHA = '0'.repeat(BLOB_SHA_HEX_LEN);

const NESTED_SCRIPT_PARENTS = new Set(['templates', '.agents', '.agent']);
const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const SHELL_METACHARS_RE = /([;|&><$`'"\r\n])/;
const SAFE_CMD_TOKEN_RE = /^[a-zA-Z0-9_./\\@:=+-]+$/;
const DRIVE_ROOT_ONLY_RE = /^[A-Za-z]:$/;

export const ALLOWED_BINS = new Set([
  'node',
  'npm',
  'npx',
  'pnpm',
  'yarn',
  'vitest',
  'jest',
  'python',
  'python3',
  'pytest',
  '.venv/Scripts/python.exe',
  '.venv/bin/python',
  '.venv/Scripts/pytest.exe',
  '.venv/bin/pytest',
  'uv',
  'ruff',
  'mypy',
  'php',
  'composer',
  'phpunit',
  'pest',
  'phpstan',
  'vendor/bin/phpunit',
  'vendor/bin/pest',
  'vendor/bin/phpstan',
  'go',
  'cargo',
  'mvn',
  'gradle',
  'dotnet',
  'flutter',
  'dart',
  'swift',
]);

export const EVAL_CAPABLE_BINS = new Set(['node', 'python', 'python3', 'php', 'npx']);

export const EVAL_FLAGS = new Set(['-e', '--eval', '-p', '--print', '-c', '-r', '--require', '--import']);

function safeRealpath(targetPath) {
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) return resolved;
  try {
    return fs.realpathSync.native(resolved);
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'realpath_fallback', resolved, error: String(err) })}\n`);
    }
    return resolved;
  }
}

function normalizeComparablePosix(rawPosixPath) {
  const canonical = safeRealpath(rawPosixPath).replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical;
}

function execGitText(args, cwd, inputText = undefined) {
  return execFileSync('git', args, {
    cwd,
    input: inputText,
    encoding: 'utf8',
    stdio: [inputText !== undefined ? 'pipe' : 'ignore', 'pipe', 'ignore'],
    shell: false,
    maxBuffer: GIT_MAX_BUFFER_BYTES,
  });
}

/**
 * Resolve o diretório raiz do repositório Git a partir de `startDir`.
 * Exemplo: const root = resolveRepoRoot(process.cwd());
 * @param {string} [startDir]
 * @returns {string}
 */
export function resolveRepoRoot(startDir = process.cwd()) {
  const resolvedStart = safeRealpath(startDir);
  if (fs.existsSync(path.join(resolvedStart, '.git'))) return resolvedStart;
  try {
    return safeRealpath(execGitText(['rev-parse', '--show-toplevel'], resolvedStart).trim());
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'repo_root_fallback', startDir: resolvedStart, error: String(err) })}\n`);
    }
    return resolvedStart;
  }
}

/**
 * Resolve a raiz do projeto a partir do diretório do script (`templates/scripts`, `.agents/scripts`, `.agent/scripts` ou `scripts`).
 * Exemplo: const root = resolveScriptRepoRoot(import.meta.dirname);
 * @param {string} scriptDir
 * @returns {string}
 */
export function resolveScriptRepoRoot(scriptDir) {
  const rawLocation = scriptDir.startsWith('file:') ? fileURLToPath(scriptDir) : scriptDir;
  const resolved = path.resolve(rawLocation);
  const activeDir = fs.existsSync(resolved) && fs.statSync(resolved).isFile() ? path.dirname(resolved) : resolved;
  const parentDir = path.resolve(activeDir, '..');
  if (NESTED_SCRIPT_PARENTS.has(path.basename(parentDir))) {
    return path.resolve(parentDir, '..');
  }
  if (path.basename(activeDir) === 'scripts') {
    return parentDir;
  }
  return resolveRepoRoot(activeDir);
}

function resolveValidatedWorktreeDirs(repoRoot, resolvedTarget) {
  const commonFile = path.join(resolvedTarget, 'commondir');
  const commonGitDir = fs.existsSync(commonFile)
    ? path.resolve(resolvedTarget, fs.readFileSync(commonFile, 'utf8').trim())
    : path.resolve(resolvedTarget, '..', '..');
  const validParent =
    fs.existsSync(resolvedTarget) &&
    fs.existsSync(path.join(commonGitDir, 'HEAD')) &&
    fs.existsSync(path.join(commonGitDir, 'config'));
  if (!validParent) {
    throw new Error(
      `Traversal inseguro em gitdir: worktree inválido (${resolvedTarget}), esperado parent Git com HEAD e config para ${repoRoot}.`,
    );
  }
  return { gitDir: resolvedTarget, commonGitDir };
}

function resolveValidatedSubmoduleDirs(repoRoot, resolvedTarget, normTarget) {
  const superRoot = normTarget.slice(0, normTarget.indexOf('/.git/modules/'));
  const validSuper = Boolean(superRoot) && !DRIVE_ROOT_ONLY_RE.test(superRoot);
  if (!validSuper || !fs.existsSync(resolvedTarget)) {
    throw new Error(
      `Traversal inseguro em gitdir: recebido ${resolvedTarget}, esperado submódulo válido para ${repoRoot}.`,
    );
  }
  const cmpRoot = normalizeComparablePosix(repoRoot);
  const cmpSuper = normalizeComparablePosix(superRoot);
  if (!cmpRoot.startsWith(`${cmpSuper}/`)) {
    throw new Error(
      `Traversal inseguro em gitdir: recebido ${resolvedTarget}, esperado submódulo contido no superprojeto de ${repoRoot}.`,
    );
  }
  return { gitDir: resolvedTarget, commonGitDir: resolvedTarget };
}

/**
 * Resolve `{ gitDir, commonGitDir }` suportando `.git/`, Git worktrees e submódulos legítimos sem CWE-22 (GF-04).
 * Exemplo: const { gitDir, commonGitDir } = resolveGitDirs(repoRoot);
 * @param {string} repoRoot
 * @returns {{ gitDir: string; commonGitDir: string }}
 */
export function resolveGitDirs(repoRoot) {
  const absRoot = path.resolve(repoRoot);
  const gitEntry = path.join(absRoot, '.git');
  if (!fs.existsSync(gitEntry)) {
    throw new Error(`Diretório .git ausente: recebido repoRoot=${absRoot}, esperado repositório Git inicializado.`);
  }
  if (fs.statSync(gitEntry).isDirectory()) {
    return { gitDir: gitEntry, commonGitDir: gitEntry };
  }
  const pointerLine = fs.readFileSync(gitEntry, 'utf8').trim();
  const match = pointerLine.match(/^gitdir:\s*(.+)$/im);
  if (!match) {
    throw new Error(`Ponteiro .git inválido em ${gitEntry}: recebido "${pointerLine.slice(0, MAX_POINTER_PREVIEW_LEN)}", esperado "gitdir:".`);
  }
  const resolvedTarget = path.resolve(absRoot, match[1].trim());
  const normTarget = resolvedTarget.replace(/\\/g, '/');
  if (normTarget.includes('/.git/worktrees/')) return resolveValidatedWorktreeDirs(absRoot, resolvedTarget);
  if (normTarget.includes('/.git/modules/')) return resolveValidatedSubmoduleDirs(absRoot, resolvedTarget, normTarget);
  const cmpTarget = normalizeComparablePosix(normTarget);
  const cmpRoot = normalizeComparablePosix(absRoot);
  if (!cmpTarget.startsWith(`${cmpRoot}/`)) {
    throw new Error(`Traversal inseguro em gitdir: recebido ${resolvedTarget}, esperado caminho contido em ${absRoot}.`);
  }
  return { gitDir: resolvedTarget, commonGitDir: resolvedTarget };
}

/**
 * Retorna o caminho validado de `gitDir` para `repoRoot`.
 * Exemplo: const gitDir = resolveGitDir(process.cwd());
 * @param {string} repoRoot
 * @returns {string}
 */
export function resolveGitDir(repoRoot) {
  return resolveGitDirs(repoRoot).gitDir;
}

function sleepSyncBackoff(delayMs) {
  try {
    const lockSlot = new Int32Array(new SharedArrayBuffer(SHARED_INT32_BYTES));
    Atomics.wait(lockSlot, 0, 0, delayMs);
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'atomic_backoff_skip', error: String(err) })}\n`);
    }
  }
}

function renameWithNtfsRetry(fsImpl, stagingPath, targetPath) {
  for (let attempt = 1; attempt <= MAX_ATOMIC_RENAME_ATTEMPTS; attempt += 1) {
    try {
      fsImpl.renameSync(stagingPath, targetPath);
      return;
    } catch (err) {
      const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
      if (!RETRYABLE_RENAME_CODES.has(code) || attempt === MAX_ATOMIC_RENAME_ATTEMPTS) {
        throw err;
      }
      sleepSyncBackoff(ATOMIC_RETRY_BASE_MS * attempt);
    }
  }
}

function removeStagingIfPresent(fsImpl, stagingPath) {
  if (!fsImpl.existsSync(stagingPath)) return;
  try {
    fsImpl.unlinkSync(stagingPath);
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'atomic_tmp_cleanup_warn', stagingPath, error: String(err) })}\n`);
    }
  }
}

/**
 * Persiste um objeto JSON atomicamente com retry síncrono contra locks transitórios do Windows NTFS (GF-01).
 * Exemplo: writeJsonAtomic('.git/aegis-gate-stamp.json', { headSha: 'abc' });
 * @param {string} filePath
 * @param {unknown} payload
 * @param {{ fsImpl?: typeof fs }} [options]
 */
export function writeJsonAtomic(filePath, payload, options = {}) {
  const fsImpl = options.fsImpl ?? fs;
  const targetPath = path.resolve(filePath);
  const dirPath = path.dirname(targetPath);
  if (!fsImpl.existsSync(dirPath)) {
    fsImpl.mkdirSync(dirPath, { recursive: true });
  }
  const stagingPath = `${targetPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;
  try {
    fsImpl.writeFileSync(stagingPath, serialized, 'utf8');
    renameWithNtfsRetry(fsImpl, stagingPath, targetPath);
  } finally {
    removeStagingIfPresent(fsImpl, stagingPath);
  }
}

/**
 * Lê e faz o parse seguro de um arquivo JSON retornando `fallback` se ausente ou corrompido.
 * Exemplo: const stamp = readJsonSafe('.git/aegis-gate-stamp.json');
 * @template T
 * @param {string} filePath
 * @param {T} [fallback]
 * @returns {T | any}
 */
export function readJsonSafe(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'json_read_warn', filePath, error: String(err) })}\n`);
    }
    return fallback;
  }
}

/**
 * Retorna o SHA de `HEAD` ou `'UNBORN'` quando o repositório ainda não possui commits.
 * Exemplo: const sha = readHeadShaOrUnborn(process.cwd());
 * @param {string} repoRoot
 * @returns {string}
 */
export function readHeadShaOrUnborn(repoRoot) {
  try {
    return execGitText(['rev-parse', 'HEAD'], repoRoot).trim();
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'head_unborn', repoRoot, error: String(err) })}\n`);
    }
    return 'UNBORN';
  }
}

function parseNulPorcelainTokens(rawOutput) {
  const parts = rawOutput.split('\0');
  /** @type {Array<{ statusXY: string; path: string; origPath: string | null }>} */
  const entries = [];
  for (let idx = 0; idx < parts.length; idx += 1) {
    const token = parts[idx];
    if (!token || token.length < PORCELAIN_MIN_TOKEN_LEN) continue;
    const statusXY = token.slice(0, PORCELAIN_STATUS_LEN);
    const currentPath = token.slice(PORCELAIN_PATH_OFFSET).replace(/\\/g, '/');
    const isRenameOrCopy = statusXY.includes('R') || statusXY.includes('C');
    const origPath = isRenameOrCopy && parts[idx + 1] ? parts[idx + 1].replace(/\\/g, '/') : null;
    if (isRenameOrCopy) idx += 1;
    entries.push({ statusXY, path: currentPath, origPath });
  }
  return entries;
}

/**
 * Lista entradas do working tree via `git status --porcelain=v1 -z -uall` sem escape octal UTF-8.
 * Exemplo: const entries = listPorcelainEntries(process.cwd());
 * @param {string} repoRoot
 * @param {{ rawOutput?: string; pathspecs?: string[] }} [options]
 * @returns {Array<{ statusXY: string; path: string; origPath: string | null }>}
 */
export function listPorcelainEntries(repoRoot, options = {}) {
  if (typeof options.rawOutput === 'string') {
    return parseNulPorcelainTokens(options.rawOutput);
  }
  const extraSpecs = Array.isArray(options.pathspecs) && options.pathspecs.length > 0 ? ['--', ...options.pathspecs] : [];
  try {
    const rawOutput = execGitText(['status', '--porcelain=v1', '-z', '-uall', ...extraSpecs], repoRoot);
    return parseNulPorcelainTokens(rawOutput);
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'porcelain_z_skip', repoRoot, error: String(err) })}\n`);
    }
    return [];
  }
}

/**
 * Retorna lista deduplicada de caminhos POSIX relativos modificados/untracked/renomeados no working tree.
 * Exemplo: const dirty = listDirtyRelPaths(process.cwd());
 * @param {string} repoRoot
 * @param {{ rawOutput?: string; pathspecs?: string[] }} [options]
 * @returns {string[]}
 */
export function listDirtyRelPaths(repoRoot, options = {}) {
  const paths = new Set();
  for (const entry of listPorcelainEntries(repoRoot, options)) {
    if (entry.path) paths.add(entry.path);
    if (entry.origPath && entry.statusXY.includes('R')) paths.add(entry.origPath);
  }
  return Array.from(paths);
}

/**
 * Computa o mapa `{ [relPath]: blobSha }` via NUL porcelain + `git hash-object --stdin-paths` (GF-01 / GF-06).
 * Exemplo: const blobs = computeWorkspaceBlobMap(process.cwd());
 * @param {string} repoRoot
 * @returns {Record<string, string>}
 */
export function computeWorkspaceBlobMap(repoRoot) {
  /** @type {Record<string, string>} */
  const blobMap = {};
  const existingPaths = [];
  for (const entry of listPorcelainEntries(repoRoot)) {
    if (entry.origPath && entry.statusXY.includes('R')) {
      blobMap[entry.origPath] = DELETED_BLOB_SHA;
    }
    if (entry.statusXY.includes('D') || !fs.existsSync(path.join(repoRoot, entry.path))) {
      blobMap[entry.path] = DELETED_BLOB_SHA;
    } else {
      existingPaths.push(entry.path);
    }
  }
  if (existingPaths.length === 0) return blobMap;
  try {
    const hashes = execGitText(['hash-object', '--stdin-paths'], repoRoot, `${existingPaths.join('\n')}\n`).trim().split(/\r?\n/);
    existingPaths.forEach((relPath, idx) => {
      if (hashes[idx]) blobMap[relPath] = hashes[idx].trim();
    });
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'hash_object_warn', error: String(err) })}\n`);
    }
  }
  return blobMap;
}

function resolveInheritedWorktreePlanStamp(gitDir, commonGitDir, headSha) {
  if (gitDir === commonGitDir) return null;
  const commonStamp = readJsonSafe(path.join(commonGitDir, 'aegis-gate-stamp.json'));
  if (!commonStamp || commonStamp.headSha !== headSha || !commonStamp.planValidatedAt) return null;
  return {
    headSha,
    planValidatedAt: commonStamp.planValidatedAt,
    ...(commonStamp.blastRadiusEvaluation ? { blastRadiusEvaluation: commonStamp.blastRadiusEvaluation } : {}),
  };
}

/**
 * Lê o carimbo `aegis-gate-stamp.json` validado contra `HEAD` (com fallback `commonGitDir` em worktrees para `planValidatedAt`).
 * Exemplo: const stamp = readGateStamp(process.cwd());
 * @param {string} repoRoot
 * @returns {Record<string, any> | null}
 */
export function readGateStamp(repoRoot) {
  const { gitDir, commonGitDir } = resolveGitDirs(repoRoot);
  const headSha = readHeadShaOrUnborn(repoRoot);
  const localStamp = readJsonSafe(path.join(gitDir, 'aegis-gate-stamp.json'));
  const validLocal = localStamp && localStamp.headSha === headSha ? { ...localStamp } : null;
  const inheritedPlan = resolveInheritedWorktreePlanStamp(gitDir, commonGitDir, headSha);
  if (!validLocal) return inheritedPlan;
  if (inheritedPlan && !validLocal.planValidatedAt) {
    return { ...inheritedPlan, ...validLocal, planValidatedAt: inheritedPlan.planValidatedAt };
  }
  return validLocal;
}

/**
 * Grava atomicamente um carimbo determinístico em `<gitDir>/aegis-gate-stamp.json` compatível 1:1 com `aegis-hook-guard`.
 * Exemplo: recordGateStamp(process.cwd(), 'auditVerifyPassedAt');
 * @param {string} repoRoot
 * @param {string} stampField
 * @param {Record<string, unknown>} [extraFields]
 */
export function recordGateStamp(repoRoot, stampField, extraFields = undefined) {
  const { gitDir, commonGitDir } = resolveGitDirs(repoRoot);
  const stampPath = path.join(gitDir, 'aegis-gate-stamp.json');
  const headSha = readHeadShaOrUnborn(repoRoot);
  const verifiedBlobs = computeWorkspaceBlobMap(repoRoot);
  const previous = readJsonSafe(stampPath);
  const baseStamp = previous && previous.headSha === headSha ? { ...previous } : {};
  const inherited = resolveInheritedWorktreePlanStamp(gitDir, commonGitDir, headSha);
  if (inherited && !baseStamp.planValidatedAt) baseStamp.planValidatedAt = inherited.planValidatedAt;
  baseStamp.headSha = headSha;
  baseStamp[stampField] = new Date().toISOString();
  if (extraFields && typeof extraFields === 'object') Object.assign(baseStamp, extraFields);
  if (stampField === 'auditVerifyPassedAt' || stampField === 'reviewDossierGeneratedAt') baseStamp.verifiedBlobs = verifiedBlobs;
  if (stampField === 'auditVerifyPassedAt') baseStamp.auditVerifyBlobs = verifiedBlobs;
  if (stampField === 'reviewDossierGeneratedAt') {
    baseStamp.reviewVerifiedBlobs = verifiedBlobs;
    delete baseStamp.goldfishApprovedAt;
    delete baseStamp.goldfishVerifier;
  }
  writeJsonAtomic(stampPath, baseStamp);
  return baseStamp;
}

/**
 * Valida comandos/vetores de subprocessos contra CWE-78 e flags inline de código nos 10 ecossistemas (GF-04).
 * Exemplo: const check = validateSafeCommand('dotnet test -c Release');
 * @param {string | string[]} commandOrArgs
 * @returns {{ ok: boolean; bin: string; args: string[]; baseArgs: string[]; reason: string }}
 */
export function validateSafeCommand(commandOrArgs) {
  if (typeof commandOrArgs === 'string' && SHELL_METACHARS_RE.test(commandOrArgs)) {
    return { ok: false, bin: '', args: [], baseArgs: [], reason: `Metacaractere proibido (CWE-78) em "${commandOrArgs}".` };
  }
  const tokens = Array.isArray(commandOrArgs)
    ? commandOrArgs.map((tok) => String(tok)).filter(Boolean)
    : String(commandOrArgs ?? '').split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { ok: false, bin: '', args: [], baseArgs: [], reason: 'Comando vazio.' };
  const badToken = tokens.find((tok) => SHELL_METACHARS_RE.test(tok));
  if (badToken) return { ok: false, bin: tokens[0], args: tokens, baseArgs: tokens.slice(1), reason: `Metacaractere proibido em "${badToken}".` };
  const normBin = tokens[0].replace(/\\/g, '/');
  if (!ALLOWED_BINS.has(normBin)) {
    return { ok: false, bin: normBin, args: tokens, baseArgs: tokens.slice(1), reason: `Binário "${normBin}" fora da whitelist ALLOWED_BINS.` };
  }
  const baseBin = path.posix.basename(normBin).replace(/\.exe$/i, '');
  const evalHit = EVAL_CAPABLE_BINS.has(baseBin) ? tokens.slice(1).find((tok) => EVAL_FLAGS.has(tok.split('=')[0])) : undefined;
  if (evalHit) {
    return { ok: false, bin: normBin, args: tokens, baseArgs: tokens.slice(1), reason: `Flag de avaliação inline (${evalHit}) proibida para "${normBin}".` };
  }
  return { ok: true, bin: normBin, args: tokens, baseArgs: tokens.slice(1), reason: '' };
}

function wrapCmdScriptSafely(scriptPath, args) {
  const unsafeToken = [scriptPath, ...args].find((tok) => !SAFE_CMD_TOKEN_RE.test(tok));
  if (unsafeToken) {
    throw new Error(
      `Argumento inseguro para wrapper Windows (.cmd/.bat): recebido ${JSON.stringify(unsafeToken)}, esperado token sem metacaracteres.`,
      { cause: 'unsafe_command' },
    );
  }
  return { bin: process.env.ComSpec ?? 'cmd.exe', finalArgs: ['/d', '/s', '/c', scriptPath, ...args] };
}

function queryWhereLines(executable, whereOutput) {
  if (typeof whereOutput === 'string') {
    return whereOutput.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  }
  try {
    const rawWhere = execFileSync('where.exe', [executable], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], shell: false });
    return rawWhere.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'where_lookup_miss', executable, error: String(err) })}\n`);
    }
    return [];
  }
}

/**
 * Resolve executáveis no Windows escaneando todas as linhas do `where.exe` e priorizando `.exe`, `.cmd`, `.bat` sobre shims POSIX sem extensão (GF-04).
 * Exemplo: const spec = resolveWinExecutable('pnpm', ['test']);
 * @param {string} executable
 * @param {string[]} [args]
 * @param {{ whereOutput?: string; platform?: NodeJS.Platform }} [options]
 * @returns {{ bin: string; finalArgs: string[] }}
 */
export function resolveWinExecutable(executable, args = [], options = {}) {
  const activePlatform = options.platform ?? process.platform;
  if (activePlatform !== 'win32') return { bin: executable, finalArgs: [...args] };
  if (executable === 'node') return { bin: process.execPath, finalArgs: [...args] };
  if ((executable === 'npm' || executable === 'npx') && options.whereOutput === undefined) {
    const cliScript = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', `${executable}-cli.js`);
    if (fs.existsSync(cliScript)) return { bin: process.execPath, finalArgs: [cliScript, ...args] };
  }
  if (/\.(?:cmd|bat)$/i.test(executable)) return wrapCmdScriptSafely(executable, args);
  if (path.isAbsolute(executable) || /\.exe$/i.test(executable)) return { bin: executable, finalArgs: [...args] };
  const candidates = queryWhereLines(executable, options.whereOutput);
  const exeCandidate = candidates.find((item) => /\.exe$/i.test(item));
  if (exeCandidate) return { bin: exeCandidate, finalArgs: [...args] };
  const cmdOrBat = candidates.find((item) => /\.cmd$/i.test(item)) ?? candidates.find((item) => /\.bat$/i.test(item));
  if (cmdOrBat) return wrapCmdScriptSafely(cmdOrBat, args);
  return { bin: candidates[0] ?? executable, finalArgs: [...args] };
}
