// @ts-check
/**
 * bin/lib/git-hook-migrator.mjs — Migração segura (CWE-22-safe) de caminhos legados Aegis em hooks Git
 *
 * Atualiza referências a scripts gerenciados Aegis em hooks ativos (ex.: pre-push, .githooks/pre-push)
 * de `scripts/` ou `.agent/scripts/` para `<agentDir>/scripts/` durante `--upgrade` / `--force`,
 * preservando scripts do usuário, hooks sem referências Aegis, `*.sample`, symlinks e binários.
 */
import fs from 'node:fs';
import path from 'node:path';
import { writeTextResilient } from './skill-sync.mjs';

export const HOOK_EXECUTABLE_MODE = 0o755;
const LEGACY_PY_TO_MJS_CMD_RE = /(^|[\s"'`(=;|&])python3?\s+(?:\.\/)?(?:scripts|\.agents?\/scripts)\/(check-lockfile-sync|check-test-naming-governance)\.py(?=$|[\s"'`);|&])/g;
const LEGACY_PY_TO_MJS_PATH_RE = /(^|[\s"'`(=])(?:\.\/)?(?:scripts|\.agents?\/scripts)\/(check-lockfile-sync|check-test-naming-governance)\.py(?=$|[\s"'`);|&])/g;
const LEGACY_PY_MANAGED_CMD_RE = /(^|[\s"'`(=;|&])(python3?\s+)(?:\.\/)?(scripts|\.agents?\/scripts)\/(check-[a-z0-9-]+\.py)(?=$|[\s"'`);|&])/g;
const LEGACY_MJS_PATH_RE = /(^|[\s"'`(=])(?:\.\/)?(scripts|\.agents?\/scripts)\/([A-Za-z0-9._-]+\.mjs)(?=$|[\s"'`);|&])/g;

/**
 * Normaliza caminhos para comparação case-insensitive no Windows e POSIX nos demais SOs.
 * Exemplo: normalizeComparePath('./.git/hooks')
 * @param {string} p
 */
export function normalizeComparePath(p) {
  const norm = path.resolve(p).replace(/\\/g, '/');
  return process.platform === 'win32' ? norm.toLowerCase() : norm;
}

/**
 * Aplica permissão executável (`0o755`) em um arquivo de hook Git tolerando filesystems sem chmod.
 * Exemplo: tryChmodExecutable('/repo/.git/hooks/pre-push');
 * @param {string} hookPath
 */
export function tryChmodExecutable(hookPath) {
  try {
    fs.chmodSync(hookPath, HOOK_EXECUTABLE_MODE);
  } catch (err) {
    if (process.env.AEGIS_DEBUG) {
      process.stderr.write(`[debug] chmodSync ignorado em ${hookPath}: ${String(err?.message ?? err)}\n`);
    }
  }
}

function normalizeRealComparePath(p) {
  try {
    const real = typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native(p) : fs.realpathSync(p);
    return normalizeComparePath(real);
  } catch {
    return normalizeComparePath(p);
  }
}

function isHooksDirSafeToMigrate(targetDir, hooksDir, gitHooksDir) {
  const normTarget = normalizeRealComparePath(targetDir).replace(/\/+$/, '');
  const normHooks = normalizeRealComparePath(hooksDir).replace(/\/+$/, '');
  if (normHooks.startsWith(`${normTarget}/`)) return true;
  if (gitHooksDir && normalizeRealComparePath(gitHooksDir).replace(/\/+$/, '') === normHooks) return true;
  return false;
}

function rewriteLegacyHookContent(normalizedContent, { agentDirName, managedScriptNames }) {
  const scriptsPrefix = `${agentDirName}/scripts`;
  const hasTarget = (fileName) => normalizedContent.includes(`${scriptsPrefix}/${fileName}`);
  let updated = normalizedContent.replace(LEGACY_PY_TO_MJS_CMD_RE, (full, lead, base) => (
    hasTarget(`${base}.mjs`) ? full : `${lead}node ${scriptsPrefix}/${base}.mjs`
  ));
  updated = updated.replace(LEGACY_PY_TO_MJS_PATH_RE, (full, lead, base) => (
    hasTarget(`${base}.mjs`) ? full : `${lead}${scriptsPrefix}/${base}.mjs`
  ));
  updated = updated.replace(LEGACY_PY_MANAGED_CMD_RE, (full, lead, pyBin, prefix, scriptName) => (
    managedScriptNames.has(scriptName) && prefix !== scriptsPrefix && !hasTarget(scriptName)
      ? `${lead}${pyBin}${scriptsPrefix}/${scriptName}`
      : full
  ));
  return updated.replace(LEGACY_MJS_PATH_RE, (full, lead, prefix, scriptName) => (
    managedScriptNames.has(scriptName) && prefix !== scriptsPrefix && !hasTarget(scriptName)
      ? `${lead}${scriptsPrefix}/${scriptName}`
      : full
  ));
}

function migrateSingleHookFile(hookPath, { agentDirName, managedScriptNames }) {
  const raw = fs.readFileSync(hookPath, 'utf8');
  if (raw.includes('\0')) return false;
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const migrated = rewriteLegacyHookContent(normalized, { agentDirName, managedScriptNames });
  if (migrated === normalized) return false;
  writeTextResilient(hookPath, migrated, { encoding: 'utf8', mode: HOOK_EXECUTABLE_MODE });
  tryChmodExecutable(hookPath);
  return true;
}

/**
 * Migra caminhos legados (`scripts/` ou `.agent/scripts/`) para `<agentDir>/scripts/` em hooks Git ativos do repositório.
 * Valida contenção CWE-22 contra `core.hooksPath` externo e ignora `*.sample`, symlinks, diretórios e binários.
 * Exemplo: migrateLegacyGitHooks(targetDir, { hooksTarget, gitHooksDir, agentDirName: '.agents', managedScriptNames });
 * @param {string} targetDir
 * @param {{ hooksTarget?: { hooksDir: string; isHusky: boolean } | null; gitHooksDir?: string | null; agentDirName?: string; managedScriptNames?: Set<string>; print?: (msg: string) => void }} [options]
 */
export function migrateLegacyGitHooks(
  targetDir,
  { hooksTarget = null, gitHooksDir = null, agentDirName = '.agents', managedScriptNames = new Set(), print } = {},
) {
  if (!hooksTarget?.hooksDir || !fs.existsSync(hooksTarget.hooksDir)) return [];
  if (!isHooksDirSafeToMigrate(targetDir, hooksTarget.hooksDir, gitHooksDir)) {
    if (typeof print === 'function') {
      print(`⚠️  [Aegis --upgrade] Migração automática de hooks ignorada: core.hooksPath aponta para fora do repositório (${hooksTarget.hooksDir}).`);
    }
    return [];
  }
  const migratedHooks = [];
  for (const entry of fs.readdirSync(hooksTarget.hooksDir, { withFileTypes: true })) {
    if (!entry.isFile() || entry.name.endsWith('.sample')) continue;
    const hookPath = path.join(hooksTarget.hooksDir, entry.name);
    if (migrateSingleHookFile(hookPath, { agentDirName, managedScriptNames })) {
      migratedHooks.push(entry.name);
    }
  }
  if (migratedHooks.length > 0 && typeof print === 'function') {
    print(`🔧 [Aegis --upgrade] Hook(s) Git migrado(s) para ${agentDirName}/scripts/: ${migratedHooks.join(', ')}`);
  }
  return migratedHooks;
}
