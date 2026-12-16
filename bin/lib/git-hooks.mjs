// @ts-check
/**
 * bin/lib/git-hooks.mjs — Instalação, upgrade e integração idempotente de Git hooks
 *
 * Suporta repositórios padrão (.git/hooks), worktrees (/.git/worktrees/),
 * submodules (/.git/modules/ contidos no superprojeto ancestral, sem CWE-22) e
 * Husky v8/v9 (core.hooksPath = .husky ou .husky/_ -> sempre .husky/pre-commit, LF, sem exec).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeTextResilient } from './skill-sync.mjs';
import {
  HOOK_EXECUTABLE_MODE,
  migrateLegacyGitHooks as migrateLegacyGitHooksDir,
  normalizeComparePath,
  tryChmodExecutable,
} from './git-hook-migrator.mjs';

const MIN_PORCELAIN_ENTRY_LEN = 4;
const GIT_ROLLBACK_CHUNK_SIZE = 50;
const MAX_COMMIT_ERROR_LINES = 2;

const HUSKY_PRE_START = '# >>> AEGIS-HARNESS PRE-COMMIT (managed) >>>';
const HUSKY_PRE_END = '# <<< AEGIS-HARNESS PRE-COMMIT <<<';
const HUSKY_POST_START = '# >>> AEGIS-HARNESS POST-COMMIT (managed) >>>';
const HUSKY_POST_END = '# <<< AEGIS-HARNESS POST-COMMIT <<<';
const RESUMABLE_UPGRADE_DIRTY_RE = /^(?:(?:\.agents?|\.claude|\.opencode|\.github|\.husky|\.githooks|configs|rules|scripts)\/|\.gitlab-ci\.yml$|\.cursor\/(?:hooks|mcp)\.json$|\.kiro\/steering\/aegis\.md$|docs\/FINOPS_HISTORY\.md$|workspace\/kb\/THREAT_MODEL\.md$|AGENTS\.md$|CLAUDE\.md$|harness\.config\.json$|\.mcp\.json$|\.gitignore$|knip\.jsonc?$|\.dependency-cruiser\.c?js$|sgconfig\.yml$|repomix\.config\.json$)/;

const HUSKY_PRE_COMMIT_BLOCK = [
  HUSKY_PRE_START,
  'if command -v node >/dev/null 2>&1; then',
  '  if [ -f ".agents/scripts/aegis-hook-guard.mjs" ]; then',
  '    node .agents/scripts/aegis-hook-guard.mjs --pre-commit || exit $?',
  '  elif [ -f ".agent/scripts/aegis-hook-guard.mjs" ]; then',
  '    node .agent/scripts/aegis-hook-guard.mjs --pre-commit || exit $?',
  '  elif [ -f "scripts/aegis-hook-guard.mjs" ]; then',
  '    node scripts/aegis-hook-guard.mjs --pre-commit || exit $?',
  '  elif [ -f "templates/scripts/aegis-hook-guard.mjs" ]; then',
  '    node templates/scripts/aegis-hook-guard.mjs --pre-commit || exit $?',
  '  fi',
  'else',
  '  echo "Aegis Pre-Commit: instale Node.js (>=20) e garanta .agents/scripts/aegis-hook-guard.mjs." >&2',
  '  exit 1',
  'fi',
  HUSKY_PRE_END,
].join('\n');

const HUSKY_POST_COMMIT_BLOCK = [
  HUSKY_POST_START,
  'if [ "${AEGIS_POST_COMMIT_ACTIVE:-0}" != "1" ] && command -v node >/dev/null 2>&1; then',
  '  if [ -f ".agents/scripts/compare-roi.mjs" ]; then',
  '    node .agents/scripts/compare-roi.mjs --post-commit --no-auto-sync || true',
  '  elif [ -f ".agent/scripts/compare-roi.mjs" ]; then',
  '    node .agent/scripts/compare-roi.mjs --post-commit --no-auto-sync || true',
  '  elif [ -f "scripts/compare-roi.mjs" ]; then',
  '    node scripts/compare-roi.mjs --post-commit --no-auto-sync || true',
  '  elif [ -f "templates/scripts/compare-roi.mjs" ]; then',
  '    node templates/scripts/compare-roi.mjs --post-commit --no-auto-sync || true',
  '  fi',
  'fi',
  HUSKY_POST_END,
].join('\n');

const PRE_COMMIT_HOOK_SCRIPT = [
  '#!/usr/bin/env sh',
  '# Aegis Harness — Trava física universal de pré-commit (Node.js | GF-05 safe)',
  'if command -v node >/dev/null 2>&1; then',
  '  if [ -f ".agents/scripts/aegis-hook-guard.mjs" ]; then',
  '    exec node .agents/scripts/aegis-hook-guard.mjs --pre-commit',
  '  elif [ -f ".agent/scripts/aegis-hook-guard.mjs" ]; then',
  '    exec node .agent/scripts/aegis-hook-guard.mjs --pre-commit',
  '  elif [ -f "scripts/aegis-hook-guard.mjs" ]; then',
  '    exec node scripts/aegis-hook-guard.mjs --pre-commit',
  '  elif [ -f "templates/scripts/aegis-hook-guard.mjs" ]; then',
  '    exec node templates/scripts/aegis-hook-guard.mjs --pre-commit',
  '  fi',
  'fi',
  'echo "Aegis Pre-Commit: instale Node.js (>=20) e garanta .agents/scripts/aegis-hook-guard.mjs." >&2',
  'exit 1',
  '',
].join('\n');

const POST_COMMIT_HOOK_SCRIPT = [
  '#!/bin/sh',
  '# Aegis Harness — Registro FinOps determinístico pós-commit (JSONL-only, sem reescrever HEAD)',
  'if [ "${AEGIS_POST_COMMIT_ACTIVE:-0}" = "1" ]; then',
  '  exit 0',
  'fi',
  'if command -v node >/dev/null 2>&1; then',
  '  if [ -f ".agents/scripts/compare-roi.mjs" ]; then',
  '    node .agents/scripts/compare-roi.mjs --post-commit --no-auto-sync || true',
  '  elif [ -f ".agent/scripts/compare-roi.mjs" ]; then',
  '    node .agent/scripts/compare-roi.mjs --post-commit --no-auto-sync || true',
  '  elif [ -f "scripts/compare-roi.mjs" ]; then',
  '    node scripts/compare-roi.mjs --post-commit --no-auto-sync || true',
  '  elif [ -f "templates/scripts/compare-roi.mjs" ]; then',
  '    node templates/scripts/compare-roi.mjs --post-commit --no-auto-sync || true',
  '  fi',
  'fi',
  'exit 0',
  '',
].join('\n');

/**
 * Executa comandos `git` de forma segura (`shell: false`), retornando `{ ok, stdout, error }` sem lançar exceção.
 * Exemplo: runGitSafe(targetDir, ['status', '--porcelain=v1']);
 * @param {string} targetDir
 * @param {string[]} args
 * @param {Record<string, any>} [extra]
 */
export function runGitSafe(targetDir, args, extra = {}) {
  try {
    const stdout = execFileSync('git', args, {
      cwd: targetDir,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      ...extra,
    });
    return { ok: true, stdout: stdout ?? '', error: '' };
  } catch (err) {
    const stderr = typeof err?.stderr === 'string' ? err.stderr.trim() : '';
    const error = stderr.length > 0 ? stderr : String(err?.message ?? err);
    return { ok: false, stdout: '', error };
  }
}

function isSafeSubmoduleGitDir(normResolved, normRoot) {
  const marker = '/.git/modules/';
  const idx = normResolved.indexOf(marker);
  if (idx === -1) return false;
  const superRoot = normResolved.slice(0, idx);
  const relAfterMarker = normResolved.slice(idx + marker.length);
  if (!superRoot || !relAfterMarker || relAfterMarker.includes('..')) return false;
  return normRoot.startsWith(`${superRoot}/`);
}

function isAllowedGitPointer(normResolved, normRoot) {
  if (normResolved.startsWith(`${normRoot}/`)) return true;
  if (normResolved.includes('/.git/worktrees/')) return true;
  return isSafeSubmoduleGitDir(normResolved, normRoot);
}

/**
 * Resolve o diretório `.git/hooks` para repositórios padrão, worktrees e submodules seguros (sem CWE-22).
 * @param {string} targetDir
 */
export function resolveGitHooksDir(targetDir) {
  const dotGit = path.join(targetDir, '.git');
  if (!fs.existsSync(dotGit)) return null;
  if (fs.statSync(dotGit).isDirectory()) return path.join(dotGit, 'hooks');
  const pointer = fs.readFileSync(dotGit, 'utf8').match(/^gitdir:\s+(.+)$/m);
  if (!pointer) return null;
  const resolved = path.resolve(targetDir, pointer[1].trim());
  if (!isAllowedGitPointer(normalizeComparePath(resolved), normalizeComparePath(targetDir))) return null;
  const commonDirFile = path.join(resolved, 'commondir');
  if (fs.existsSync(commonDirFile)) {
    const commonRel = fs.readFileSync(commonDirFile, 'utf8').trim();
    if (commonRel) return path.join(path.resolve(resolved, commonRel), 'hooks');
  }
  return path.join(resolved, 'hooks');
}

function resolveEffectiveHooksTarget(targetDir) {
  const customHooks = runGitSafe(targetDir, ['config', '--get', 'core.hooksPath']);
  if (customHooks.ok && customHooks.stdout.trim()) {
    const resolvedHooksPath = path.resolve(targetDir, customHooks.stdout.trim());
    const normHooks = normalizeComparePath(resolvedHooksPath);
    const huskyDir = path.resolve(targetDir, '.husky');
    const huskyInternalDir = path.resolve(targetDir, '.husky', '_');
    if (normHooks === normalizeComparePath(huskyDir) || normHooks === normalizeComparePath(huskyInternalDir)) {
      return { hooksDir: huskyDir, isHusky: true };
    }
    return { hooksDir: resolvedHooksPath, isHusky: false };
  }
  const hooksDir = resolveGitHooksDir(targetDir);
  return hooksDir ? { hooksDir, isHusky: false } : null;
}

function canOverwriteHookFile({ hookPath, force, upgrade, marker }) {
  if (!fs.existsSync(hookPath) || force) return true;
  if (!upgrade) return false;
  return fs.readFileSync(hookPath, 'utf8').includes(marker);
}

function replaceManagedBlock(content, { startMarker, endMarker, block }) {
  const startIdx = content.indexOf(startMarker);
  const endIdx = content.indexOf(endMarker, startIdx);
  if (startIdx === -1 || endIdx === -1) return null;
  const before = content.slice(0, startIdx);
  const after = content.slice(endIdx + endMarker.length);
  return `${before}${block}${after}`;
}

function integrateHuskyHookFile({ hookPath, block, startMarker, endMarker, legacyMarker, force, upgrade }) {
  if (!fs.existsSync(hookPath)) {
    writeTextResilient(hookPath, `#!/usr/bin/env sh\n${block}\n`, { encoding: 'utf8', mode: HOOK_EXECUTABLE_MODE });
    tryChmodExecutable(hookPath);
    return;
  }
  const normalized = fs.readFileSync(hookPath, 'utf8').replace(/\r\n/g, '\n');
  const replaced = replaceManagedBlock(normalized, { startMarker, endMarker, block });
  if (replaced !== null) {
    if ((force || upgrade) && replaced !== normalized) {
      writeTextResilient(hookPath, replaced, { encoding: 'utf8', mode: HOOK_EXECUTABLE_MODE });
      tryChmodExecutable(hookPath);
    }
    return;
  }
  if (normalized.includes(legacyMarker) && !force) return;
  const trimmedEnd = normalized.replace(/\n+$/, '');
  const nextContent = `${trimmedEnd}\n\n${block}\n`;
  writeTextResilient(hookPath, nextContent, { encoding: 'utf8', mode: HOOK_EXECUTABLE_MODE });
  tryChmodExecutable(hookPath);
}

/**
 * Instala ou integra o hook `pre-commit` (Husky v8/v9 idempotente em `.husky/pre-commit`, ou `.git/hooks/pre-commit`).
 * No `--upgrade` sem `core.hooksPath`, preserva hooks customizados do usuário sem marcador Aegis (BDD-09b).
 * @param {string} targetDir
 * @param {{ force?: boolean; upgrade?: boolean }} [options]
 */
export function installGitPreCommitHook(targetDir, { force = false, upgrade = false } = {}) {
  const target = resolveEffectiveHooksTarget(targetDir);
  if (!target) return;
  fs.mkdirSync(target.hooksDir, { recursive: true });
  const hookPath = path.join(target.hooksDir, 'pre-commit');
  if (target.isHusky) {
    integrateHuskyHookFile({
      hookPath,
      block: HUSKY_PRE_COMMIT_BLOCK,
      startMarker: HUSKY_PRE_START,
      endMarker: HUSKY_PRE_END,
      legacyMarker: 'aegis-hook-guard',
      force,
      upgrade,
    });
    return;
  }
  if (!canOverwriteHookFile({ hookPath, force, upgrade, marker: 'aegis-hook-guard' })) return;
  writeTextResilient(hookPath, PRE_COMMIT_HOOK_SCRIPT, { encoding: 'utf8', mode: HOOK_EXECUTABLE_MODE });
  tryChmodExecutable(hookPath);
}

/**
 * Instala ou integra o hook `post-commit` para registro FinOps JSONL-only (sem reescrever HEAD).
 * @param {string} targetDir
 * @param {{ force?: boolean; upgrade?: boolean }} [options]
 */
export function installGitPostCommitHook(targetDir, { force = false, upgrade = false } = {}) {
  const target = resolveEffectiveHooksTarget(targetDir);
  if (!target) return;
  fs.mkdirSync(target.hooksDir, { recursive: true });
  const hookPath = path.join(target.hooksDir, 'post-commit');
  if (target.isHusky) {
    integrateHuskyHookFile({
      hookPath,
      block: HUSKY_POST_COMMIT_BLOCK,
      startMarker: HUSKY_POST_START,
      endMarker: HUSKY_POST_END,
      legacyMarker: 'compare-roi.mjs',
      force,
      upgrade,
    });
    return;
  }
  if (!canOverwriteHookFile({ hookPath, force, upgrade, marker: 'compare-roi.mjs' })) return;
  writeTextResilient(hookPath, POST_COMMIT_HOOK_SCRIPT, { encoding: 'utf8', mode: HOOK_EXECUTABLE_MODE });
  tryChmodExecutable(hookPath);
}

function normalizeFsPath(p) {
  const real = typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native(p) : fs.realpathSync(p);
  return process.platform === 'win32' ? real.toLowerCase() : real;
}

function isTargetGitRoot(targetDir) {
  if (!fs.existsSync(path.join(targetDir, '.git'))) return false;
  const top = runGitSafe(targetDir, ['rev-parse', '--show-toplevel']);
  if (!top.ok || !top.stdout.trim()) return false;
  try {
    return normalizeFsPath(top.stdout.trim()) === normalizeFsPath(targetDir);
  } catch (err) {
    if (process.env.AEGIS_DEBUG) {
      process.stderr.write(`[debug] realpathSync falhou: ${String(err?.message ?? err)}\n`);
    }
    return false;
  }
}

function hasExistingPreCommitHook(targetDir) {
  const target = resolveEffectiveHooksTarget(targetDir);
  if (target && fs.existsSync(path.join(target.hooksDir, 'pre-commit'))) return true;
  const hooksDir = resolveGitHooksDir(targetDir);
  return Boolean(hooksDir && fs.existsSync(path.join(hooksDir, 'pre-commit')));
}

function parsePorcelainZPaths(rawOutput, { unstagedOnly = false } = {}) {
  if (!rawOutput) return [];
  const tokens = rawOutput.split('\0');
  const seen = new Set();
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (entry.length < MIN_PORCELAIN_ENTRY_LEN) continue;
    const status = entry.slice(0, 2);
    const filePath = entry.slice(3);
    if ((!unstagedOnly || status[1] !== ' ') && filePath) seen.add(filePath);
    if ((status.includes('R') || status.includes('C')) && tokens[i + 1]) {
      if (!unstagedOnly) seen.add(tokens[i + 1]);
      i += 1;
    }
  }
  return Array.from(seen);
}

const RESUMABLE_HOOK_NAMES = new Set(['pre-commit', 'post-commit', 'pre-push', 'commit-msg', 'prepare-commit-msg']);

function isResumableCustomHookPath(rel, hooksRel) {
  if (!hooksRel || hooksRel === '.' || hooksRel.startsWith('..') || !rel.startsWith(`${hooksRel}/`)) return false;
  return RESUMABLE_HOOK_NAMES.has(rel.slice(hooksRel.length + 1));
}

function isResumableUpgradeDirtyState(targetDir, rawStatus) {
  const dirtyPaths = parsePorcelainZPaths(rawStatus).map((p) => p.replace(/\\/g, '/'));
  if (dirtyPaths.length === 0) return false;
  const eff = resolveEffectiveHooksTarget(targetDir);
  const hooksRel = eff ? path.relative(targetDir, eff.hooksDir).replace(/\\/g, '/').replace(/\/+$/, '') : '';
  return dirtyPaths.every((rel) => RESUMABLE_UPGRADE_DIRTY_RE.test(rel) || isResumableCustomHookPath(rel, hooksRel));
}

/**
 * Inspeciona o estado inicial do repositório Git alvo antes do bootstrap (`isRepoRoot`, `wasClean`, `isOnlyHarnessDirty`, `hadPreCommitHook`).
 * Exemplo: const gitState = inspectGitBootstrapState(targetDir);
 * @param {string} targetDir
 */
export function inspectGitBootstrapState(targetDir) {
  if (!isTargetGitRoot(targetDir)) {
    return { isRepoRoot: false, wasClean: false, isOnlyHarnessDirty: false, hadPreCommitHook: false };
  }
  const status = runGitSafe(targetDir, ['status', '--porcelain=v1', '-z', '-uall']);
  const wasClean = status.ok && status.stdout.length === 0;
  return {
    isRepoRoot: true,
    wasClean,
    isOnlyHarnessDirty: status.ok && !wasClean ? isResumableUpgradeDirtyState(targetDir, status.stdout) : false,
    hadPreCommitHook: hasExistingPreCommitHook(targetDir),
  };
}

function rollbackStagedPaths(targetDir, paths) {
  if (paths.length === 0) return;
  const hasHead = runGitSafe(targetDir, ['rev-parse', '--verify', 'HEAD']).ok;
  for (let i = 0; i < paths.length; i += GIT_ROLLBACK_CHUNK_SIZE) {
    const chunk = paths.slice(i, i + GIT_ROLLBACK_CHUNK_SIZE);
    const cmd = hasHead ? ['reset', '-q', 'HEAD', '--', ...chunk] : ['rm', '--cached', '-q', '--', ...chunk];
    runGitSafe(targetDir, cmd);
  }
}

function formatCommitFailureDetail(rawError) {
  const lines = String(rawError ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.slice(0, MAX_COMMIT_ERROR_LINES).join(' | ') || 'erro desconhecido no git commit';
}

function stageUnstagedPaths(targetDir, unstagedPaths, print) {
  if (unstagedPaths.length === 0) return { ok: true, error: '' };
  const addRes = runGitSafe(targetDir, ['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], {
    input: `${unstagedPaths.join('\0')}\0`,
  });
  if (!addRes.ok) {
    print(`⚠️  [Aegis --commit] Falha ao preparar staging: ${formatCommitFailureDetail(addRes.error)}`);
  }
  return addRes;
}

function commitBootstrapChanges({ targetDir, mode, displayVersion, print }) {
  const status = runGitSafe(targetDir, ['status', '--porcelain=v1', '-z', '-uall']);
  if (!status.ok) return { committed: false, reason: status.error };
  const paths = parsePorcelainZPaths(status.stdout);
  if (paths.length === 0) {
    print('ℹ️  [Aegis --commit] Nenhuma alteração rastreável para commitar.');
    return { committed: false, reason: 'no_changes' };
  }
  const addRes = stageUnstagedPaths(targetDir, parsePorcelainZPaths(status.stdout, { unstagedOnly: true }), print);
  if (!addRes.ok) return { committed: false, reason: addRes.error };
  const verb = mode === 'upgrade' ? 'upgrade' : 'install';
  const msg = `chore(aegis): ${verb} Aegis Harness v${displayVersion}`;
  const commitEnv = { ...process.env, AEGIS_BOOTSTRAP_COMMIT: '1', AEGIS_POST_COMMIT_ACTIVE: '1' };
  const commitRes = runGitSafe(targetDir, ['commit', '-m', msg], { env: commitEnv });
  if (!commitRes.ok) {
    rollbackStagedPaths(targetDir, paths);
    print(`⚠️  [Aegis --commit] Commit não concluído (staging revertido, sem --no-verify): ${formatCommitFailureDetail(commitRes.error)}`);
    return { committed: false, reason: commitRes.error };
  }
  print(`✅ [Aegis --commit] Commit isolado criado (${paths.length} arquivo(s)): "${msg}"`);
  return { committed: true, reason: '' };
}

/**
 * Migra referências legadas de scripts Aegis em hooks Git ativos do repositório (ex.: `pre-push`, `.githooks/pre-push`).
 * Exemplo: migrateLegacyGitHooks(targetDir, { agentDirName: '.agents', managedScriptNames });
 * @param {string} targetDir
 * @param {{ agentDirName?: string; managedScriptNames?: Set<string>; print?: (msg: string) => void }} [options]
 */
export function migrateLegacyGitHooks(targetDir, { agentDirName = '.agents', managedScriptNames = new Set(), print } = {}) {
  const hooksTarget = resolveEffectiveHooksTarget(targetDir);
  const gitHooksDir = resolveGitHooksDir(targetDir);
  return migrateLegacyGitHooksDir(targetDir, { hooksTarget, gitHooksDir, agentDirName, managedScriptNames, print });
}

function installBootstrapGitHooks(targetDir, opts, { agentDirName = '.agents', managedScriptNames = new Set(), print } = {}) {
  const hookOpts = { force: opts.force, upgrade: opts.upgrade };
  if (opts.upgrade || opts.force) {
    migrateLegacyGitHooks(targetDir, { agentDirName, managedScriptNames, print });
  }
  installGitPreCommitHook(targetDir, hookOpts);
  if (opts.withFinops) installGitPostCommitHook(targetDir, hookOpts);
}

function resolveCommitSkipNotice(opts, gitState) {
  if (!opts.commit) return '💡 [Próximo Passo] Revise `git status` e faça um commit isolado do Aegis antes da primeira feature (ou use `--commit` em árvores limpas).';
  if (!gitState.isRepoRoot) return '⚠️  [Aegis --commit] Pasta alvo não é raiz de um repositório Git — commit ignorado.';
  const canResumeUpgrade = Boolean(opts.upgrade && gitState.isOnlyHarnessDirty);
  if (!gitState.wasClean && !canResumeUpgrade) {
    return '⚠️  [Aegis --commit] Árvore Git já possuía alterações prévias — commit automático recusado para preservar seu trabalho.';
  }
  return '';
}

/**
 * Finaliza a instalação de hooks Git e, quando `--commit` é solicitado em árvore limpa, cria commit isolado sem `--no-verify`.
 * Exemplo: finalizeBootstrapGitState({ targetDir, opts, gitState, displayVersion: '2.4', print });
 * @param {{ targetDir: string; opts: Record<string, any>; gitState: Record<string, any>; displayVersion: string; agentDirName?: string; managedScriptNames?: Set<string>; print: (msg: string) => void; beforeCommit?: (() => void) | null }} params
 */
export function finalizeBootstrapGitState({ targetDir, opts, gitState, displayVersion, agentDirName = '.agents', managedScriptNames = new Set(), print, beforeCommit = null }) {
  const skipNotice = resolveCommitSkipNotice(opts, gitState);
  const hookContext = { agentDirName, managedScriptNames, print };
  installBootstrapGitHooks(targetDir, opts, hookContext);
  if (typeof beforeCommit === 'function') beforeCommit();
  if (skipNotice) {
    print(skipNotice);
    return;
  }
  const mode = opts.upgrade ? 'upgrade' : 'install';
  commitBootstrapChanges({ targetDir, mode, displayVersion, print });
}
