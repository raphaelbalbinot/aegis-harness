#!/usr/bin/env node
/**
 * templates/scripts/check-lockfile-sync.mjs — Verificador Políglota/Monorepo de Lockfiles (BDD-02 / F-21)
 *
 * Valida sincronização estrutural de `package-lock.json` (incluindo npm `workspaces`) e presença + frescor
 * (`manifest.mtimeMs <= lock.mtimeMs`) para `pnpm-lock.yaml`, `yarn.lock`, `bun.lock`/`bun.lockb`,
 * `uv.lock`/`poetry.lock`, `composer.lock`, `Cargo.lock`, `go.sum` (quando `go.mod` possui `require`) e `pubspec.lock`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const JS_ALT_LOCKFILES = ['pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'];
const GO_MOD_REQUIRE_RE = /^\s*require\s+(?:\(\s*[^\s)]|\S)/m;
const SINGLE_PAIR_SPECS = [
  ['composer.json', 'composer.lock'],
  ['Cargo.toml', 'Cargo.lock'],
  ['pubspec.yaml', 'pubspec.lock'],
];

function isStaleLockfile(manifestPath, lockPath) {
  return fs.statSync(manifestPath).mtimeMs > fs.statSync(lockPath).mtimeMs;
}

function expandSingleWorkspacePattern(rootDir, rawPattern) {
  const clean = String(rawPattern).replace(/\\/g, '/').replace(/\/+$/, '');
  if (!clean.endsWith('/*')) {
    return fs.existsSync(path.join(rootDir, clean, 'package.json')) ? [clean] : [];
  }
  const parentRel = clean.slice(0, -2);
  const parentAbs = path.join(rootDir, parentRel);
  if (!fs.existsSync(parentAbs) || !fs.statSync(parentAbs).isDirectory()) return [];
  return fs
    .readdirSync(parentAbs, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(rootDir, parentRel, entry.name, 'package.json')))
    .map((entry) => `${parentRel}/${entry.name}`);
}

function expandWorkspacePatterns(rootDir, rawWorkspaces) {
  const patterns = Array.isArray(rawWorkspaces) ? rawWorkspaces : (rawWorkspaces?.packages ?? []);
  return patterns.flatMap((pattern) => expandSingleWorkspacePattern(rootDir, pattern));
}

function hasResolvedNodeModule(wsKey, depName, lockPackages) {
  const scopedKey = wsKey ? `${wsKey}/node_modules/${depName}` : `node_modules/${depName}`;
  return Boolean(lockPackages[scopedKey] ?? lockPackages[`node_modules/${depName}`]);
}

function validateDeclaredDeps(ctx) {
  const { pkgSpec, depField, pkgDeps, lockEntry, lockPackages } = ctx;
  /** @type {string[]} */
  const errors = [];
  const lockDeps = lockEntry[depField] ?? {};
  for (const [depName, expectedRange] of Object.entries(pkgDeps)) {
    const recordedRange = lockDeps[depName];
    if (!recordedRange) {
      errors.push(`Dependência "${depName}" (${expectedRange}) em ${pkgSpec.label} [${depField}] ausente no package-lock.json.`);
    } else if (recordedRange !== expectedRange) {
      errors.push(`Versão divergente para "${depName}" em ${pkgSpec.label}: esperado "${expectedRange}", recebido "${recordedRange}".`);
    } else if (!String(expectedRange).startsWith('workspace:') && !hasResolvedNodeModule(pkgSpec.key, depName, lockPackages)) {
      errors.push(`Pacote resolvido "node_modules/${depName}" ausente em packages do package-lock.json (${pkgSpec.label}).`);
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
  for (const pkgSpec of entries) {
    const pkgJson = JSON.parse(fs.readFileSync(path.join(pkgSpec.dir, 'package.json'), 'utf8').replace(/^\uFEFF/, ''));
    const lockEntry = lockPackages[pkgSpec.key] ?? null;
    if (!lockEntry) {
      errors.push(`Workspace "${pkgSpec.key}" ausente em package-lock.json.`);
      continue;
    }
    errors.push(
      ...validateDeclaredDeps({ pkgSpec, depField: 'dependencies', pkgDeps: pkgJson.dependencies ?? {}, lockEntry, lockPackages }),
      ...validateDeclaredDeps({ pkgSpec, depField: 'devDependencies', pkgDeps: pkgJson.devDependencies ?? {}, lockEntry, lockPackages }),
    );
  }
  return errors;
}

function validateManifestLockPair(rootDir, manifestName, lockName) {
  const manifestPath = path.join(rootDir, manifestName);
  if (!fs.existsSync(manifestPath)) return { checked: false, errors: [] };
  const lockPath = path.join(rootDir, lockName);
  if (!fs.existsSync(lockPath)) {
    return { checked: true, errors: [`[LOCKFILE] ${manifestName} existe mas ${lockName} não foi encontrado.`] };
  }
  if (isStaleLockfile(manifestPath, lockPath)) {
    return { checked: true, errors: [`[LOCKFILE] ${lockName} desatualizado em relação a ${manifestName}.`] };
  }
  return { checked: true, errors: [] };
}

function collectPythonLockErrors(rootDir) {
  const pyproject = path.join(rootDir, 'pyproject.toml');
  if (!fs.existsSync(pyproject)) return { checked: false, errors: [] };
  const uvLock = path.join(rootDir, 'uv.lock');
  const poetryLock = path.join(rootDir, 'poetry.lock');
  const reqTxt = path.join(rootDir, 'requirements.txt');
  if (!fs.existsSync(uvLock) && !fs.existsSync(poetryLock) && !fs.existsSync(reqTxt)) {
    return {
      checked: true,
      errors: ['[LOCKFILE] pyproject.toml existe mas nenhum lockfile Python (uv.lock/poetry.lock/requirements.txt) foi encontrado.'],
    };
  }
  const errors = [];
  if (fs.existsSync(uvLock) && isStaleLockfile(pyproject, uvLock)) {
    errors.push('[LOCKFILE] uv.lock desatualizado em relação a pyproject.toml.');
  }
  if (fs.existsSync(poetryLock) && isStaleLockfile(pyproject, poetryLock)) {
    errors.push('[LOCKFILE] poetry.lock desatualizado em relação a pyproject.toml.');
  }
  return { checked: true, errors };
}

function collectGoLockErrors(rootDir) {
  const goModPath = path.join(rootDir, 'go.mod');
  if (!fs.existsSync(goModPath)) return { checked: false, errors: [] };
  const cleanGoMod = fs.readFileSync(goModPath, 'utf8').replace(/\/\/.*$/gm, '');
  if (!GO_MOD_REQUIRE_RE.test(cleanGoMod)) return { checked: true, errors: [] };
  const goSumPath = path.join(rootDir, 'go.sum');
  if (!fs.existsSync(goSumPath)) {
    return { checked: true, errors: ['[LOCKFILE] go.mod declara require mas go.sum não foi encontrado.'] };
  }
  if (isStaleLockfile(goModPath, goSumPath)) {
    return { checked: true, errors: ['[LOCKFILE] go.sum desatualizado em relação a go.mod.'] };
  }
  return { checked: true, errors: [] };
}

function collectPolyglotLockStatus(rootDir) {
  const checks = [
    collectPythonLockErrors(rootDir),
    collectGoLockErrors(rootDir),
    ...SINGLE_PAIR_SPECS.map(([manifest, lock]) => validateManifestLockPair(rootDir, manifest, lock)),
  ];
  return {
    checkedAny: checks.some((item) => item.checked),
    errors: checks.flatMap((item) => item.errors),
  };
}

function validateAlternativeJsLock(rootDir, rootPkgPath, altLockName) {
  const altLockPath = path.join(rootDir, altLockName);
  if (isStaleLockfile(rootPkgPath, altLockPath)) {
    return [`[LOCKFILE] ${altLockName} desatualizado em relação a package.json.`];
  }
  const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf8').replace(/^\uFEFF/, ''));
  const workspaces = expandWorkspacePatterns(rootDir, rootPkg.workspaces);
  return workspaces
    .filter((ws) => isStaleLockfile(path.join(rootDir, ws, 'package.json'), altLockPath))
    .map((ws) => `[LOCKFILE] ${altLockName} desatualizado em relação a ${ws}/package.json.`);
}

function collectJsLockErrors(rootDir, rootPkgPath) {
  const npmLockPath = path.join(rootDir, 'package-lock.json');
  if (!fs.existsSync(npmLockPath)) {
    const presentAlts = JS_ALT_LOCKFILES.filter((name) => fs.existsSync(path.join(rootDir, name)));
    if (presentAlts.length === 0) {
      return { errors: ['[LOCKFILE] package-lock.json (ou pnpm-lock.yaml/yarn.lock/bun.lock/bun.lockb) ausente na raiz do projeto.'] };
    }
    return { errors: presentAlts.flatMap((alt) => validateAlternativeJsLock(rootDir, rootPkgPath, alt)), lockfile: presentAlts[0] };
  }
  const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf8').replace(/^\uFEFF/, ''));
  const lockfile = JSON.parse(fs.readFileSync(npmLockPath, 'utf8').replace(/^\uFEFF/, ''));
  const workspaces = expandWorkspacePatterns(rootDir, rootPkg.workspaces);
  return { errors: collectWorkspaceErrors(rootDir, workspaces, lockfile.packages ?? {}), lockfile: 'package-lock.json' };
}

/**
 * Verifica sincronia e frescor de lockfiles em projetos JS/TS, Python, PHP, Rust, Go e Dart/Flutter.
 * Exemplo: const report = checkLockfileSync(process.cwd());
 * @param {string} [rootDir]
 */
export function checkLockfileSync(rootDir = process.cwd()) {
  const polyglot = collectPolyglotLockStatus(rootDir);
  const rootPkgPath = path.join(rootDir, 'package.json');
  if (!fs.existsSync(rootPkgPath)) {
    if (polyglot.errors.length > 0) return { ok: false, errors: polyglot.errors };
    return { ok: true, skipped: !polyglot.checkedAny, reason: polyglot.checkedAny ? 'polyglot_lockfiles_ok' : 'no_package_json', errors: [] };
  }
  const jsResult = collectJsLockErrors(rootDir, rootPkgPath);
  const allErrors = [...polyglot.errors, ...jsResult.errors];
  return { ok: allErrors.length === 0, lockfile: jsResult.lockfile, errors: allErrors };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const result = checkLockfileSync(process.cwd());
  if (!result.ok) {
    process.stderr.write(`${JSON.stringify({ event: 'lockfile_drift', errors: result.errors })}\n`);
    process.exit(1);
  }
  process.stdout.write(`${JSON.stringify({ event: 'lockfile_sync_ok', skipped: result.skipped ?? false })}\n`);
}
