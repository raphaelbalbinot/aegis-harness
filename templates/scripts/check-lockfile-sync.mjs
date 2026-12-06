#!/usr/bin/env node
/**
 * templates/scripts/check-lockfile-sync.mjs — Verificador Políglota/Monorepo de Lockfiles (F-21)
 *
 * Suporta globs em npm `workspaces` (`packages/*`), valida instalação em `packages["node_modules/<dep>"]`
 * e trata graciosamente projetos com `pnpm-lock.yaml`, `yarn.lock` ou `composer.lock`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ALTERNATIVE_LOCKFILES = ['pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'bun.lock', 'composer.lock', 'poetry.lock', 'uv.lock'];

function expandWorkspacePatterns(rootDir, rawWorkspaces) {
  const patterns = Array.isArray(rawWorkspaces) ? rawWorkspaces : (rawWorkspaces?.packages ?? []);
  /** @type {string[]} */
  const expanded = [];
  for (const pattern of patterns) {
    const clean = String(pattern).replace(/\\/g, '/').replace(/\/+$/, '');
    if (!clean.endsWith('/*')) {
      if (fs.existsSync(path.join(rootDir, clean, 'package.json'))) expanded.push(clean);
      continue;
    }
    const parentRel = clean.slice(0, -2);
    const parentAbs = path.join(rootDir, parentRel);
    if (!fs.existsSync(parentAbs) || !fs.statSync(parentAbs).isDirectory()) continue;
    for (const entry of fs.readdirSync(parentAbs, { withFileTypes: true })) {
      const candidateRel = `${parentRel}/${entry.name}`;
      if (entry.isDirectory() && fs.existsSync(path.join(rootDir, candidateRel, 'package.json'))) {
        expanded.push(candidateRel);
      }
    }
  }
  return expanded;
}

function hasResolvedNodeModule(wsKey, depName, lockPackages) {
  const scopedKey = wsKey ? `${wsKey}/node_modules/${depName}` : `node_modules/${depName}`;
  return Boolean(lockPackages[scopedKey] ?? lockPackages[`node_modules/${depName}`]);
}

function validateDeclaredDeps(ctx) {
  const { pkgInfo, depField, pkgDeps, lockEntry, lockPackages } = ctx;
  /** @type {string[]} */
  const errors = [];
  const lockDeps = lockEntry[depField] ?? {};
  for (const [depName, expectedRange] of Object.entries(pkgDeps)) {
    const recordedRange = lockDeps[depName];
    if (!recordedRange) {
      errors.push(`Dependência "${depName}" (${expectedRange}) em ${pkgInfo.label} [${depField}] ausente no package-lock.json.`);
    } else if (recordedRange !== expectedRange) {
      errors.push(`Versão divergente para "${depName}" em ${pkgInfo.label}: esperado "${expectedRange}", recebido "${recordedRange}".`);
    } else if (!String(expectedRange).startsWith('workspace:') && !hasResolvedNodeModule(pkgInfo.key, depName, lockPackages)) {
      errors.push(`Pacote resolvido "node_modules/${depName}" ausente em packages do package-lock.json (${pkgInfo.label}).`);
    }
  }
  return errors;
}

function collectWorkspaceErrors(rootDir, workspaces, lockPackages) {
  /** @type {string[]} */
  const errors = [];
  for (const ws of workspaces) {
    if (fs.existsSync(path.join(rootDir, ws, 'package-lock.json'))) {
      errors.push(`Lockfile duplicado em "${ws}/package-lock.json"; mantenha apenas o package-lock.json da raiz.`);
    }
  }
  const entries = [
    { key: '', dir: rootDir, label: 'raiz (package.json)' },
    ...workspaces.map((ws) => ({ key: ws, dir: path.join(rootDir, ws), label: `workspace ${ws}` })),
  ];
  for (const pkgInfo of entries) {
    const pkgJson = JSON.parse(fs.readFileSync(path.join(pkgInfo.dir, 'package.json'), 'utf8'));
    const lockEntry = lockPackages[pkgInfo.key] ?? null;
    if (!lockEntry) {
      errors.push(`Workspace "${pkgInfo.key}" ausente em package-lock.json.`);
      continue;
    }
    errors.push(
      ...validateDeclaredDeps({ pkgInfo, depField: 'dependencies', pkgDeps: pkgJson.dependencies ?? {}, lockEntry, lockPackages }),
      ...validateDeclaredDeps({ pkgInfo, depField: 'devDependencies', pkgDeps: pkgJson.devDependencies ?? {}, lockEntry, lockPackages })
    );
  }
  return errors;
}

function collectComposerLockfileErrors(rootDir) {
  const composerJson = path.join(rootDir, 'composer.json');
  const composerLock = path.join(rootDir, 'composer.lock');
  if (!fs.existsSync(composerJson)) return [];
  if (!fs.existsSync(composerLock)) {
    return ['[LOCKFILE] composer.json existe mas composer.lock não foi encontrado.'];
  }
  if (fs.statSync(composerJson).mtimeMs > fs.statSync(composerLock).mtimeMs) {
    return ['[LOCKFILE] composer.lock desatualizado em relação a composer.json.'];
  }
  return [];
}

function collectPolyglotLockfileErrors(rootDir) {
  /** @type {string[]} */
  const errors = [];
  const pyproject = path.join(rootDir, 'pyproject.toml');
  const uvLock = path.join(rootDir, 'uv.lock');
  const poetryLock = path.join(rootDir, 'poetry.lock');
  const requirementsTxt = path.join(rootDir, 'requirements.txt');
  if (fs.existsSync(pyproject)) {
    if (!fs.existsSync(uvLock) && !fs.existsSync(poetryLock) && !fs.existsSync(requirementsTxt)) {
      errors.push('[LOCKFILE] pyproject.toml existe mas nenhum lockfile Python (uv.lock/poetry.lock/requirements.txt) foi encontrado.');
    } else if (fs.existsSync(uvLock) && fs.statSync(pyproject).mtimeMs > fs.statSync(uvLock).mtimeMs) {
      errors.push('[LOCKFILE] uv.lock desatualizado em relação a pyproject.toml.');
    }
  }
  return [...errors, ...collectComposerLockfileErrors(rootDir)];
}

/**
 * Verifica a sincronização entre `package.json` (incluindo workspaces `packages/*`), `pyproject.toml`/`uv.lock` e `composer.json`/`composer.lock`.
 * Exemplo: const ok = checkLockfileSync(process.cwd());
 * @param {string} [rootDir]
 */
export function checkLockfileSync(rootDir = process.cwd()) {
  const polyglotErrors = collectPolyglotLockfileErrors(rootDir);
  if (polyglotErrors.length > 0) return { ok: false, errors: polyglotErrors };

  const rootPkgPath = path.join(rootDir, 'package.json');
  if (!fs.existsSync(rootPkgPath)) return { ok: true, skipped: true, reason: 'no_package_json' };

  const lockfilePath = path.join(rootDir, 'package-lock.json');
  if (!fs.existsSync(lockfilePath)) {
    const alt = ALTERNATIVE_LOCKFILES.find((name) => fs.existsSync(path.join(rootDir, name)));
    if (alt) return { ok: true, skipped: true, reason: `alternative_lockfile:${alt}` };
    return { ok: false, errors: ['package-lock.json ausente na raiz do projeto npm.'] };
  }

  const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf8'));
  const lockfile = JSON.parse(fs.readFileSync(lockfilePath, 'utf8'));
  const workspaces = expandWorkspacePatterns(rootDir, rootPkg.workspaces);
  const errors = collectWorkspaceErrors(rootDir, workspaces, lockfile.packages ?? {});
  return { ok: errors.length === 0, errors };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const result = checkLockfileSync(process.cwd());
  if (!result.ok) {
    process.stderr.write(`${JSON.stringify({ event: 'lockfile_drift', errors: result.errors })}\n`);
    process.exit(1);
  }
  process.stdout.write(`${JSON.stringify({ event: 'lockfile_sync_ok', skipped: result.skipped ?? false })}\n`);
}
