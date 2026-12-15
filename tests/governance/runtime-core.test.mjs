import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import {
  ALLOWED_BINS,
  DELETED_BLOB_SHA,
  EVAL_CAPABLE_BINS,
  EVAL_FLAGS,
  computeWorkspaceBlobMap,
  listDirtyRelPaths,
  listPorcelainEntries,
  readGateStamp,
  readHeadShaOrUnborn,
  readJsonSafe,
  recordGateStamp,
  resolveGitDir,
  resolveGitDirs,
  resolveRepoRoot,
  resolveScriptRepoRoot,
  resolveWinExecutable,
  validateSafeCommand,
  writeJsonAtomic,
} from '../../templates/scripts/aegis-runtime-core.mjs';
import { checkLockfileSync } from '../../templates/scripts/check-lockfile-sync.mjs';
import { checkTestNamingGovernance } from '../../templates/scripts/check-test-naming-governance.mjs';
import { analyzeTestDiffIntegrity } from '../../templates/scripts/test-integrity-guard.mjs';
import {
  classifyRepoFile,
  discoverWorkspaceDirs,
  loadTsConfigAliases,
  readJsoncSafe,
  resolveJsTsImportPath,
} from '../../templates/scripts/aegis-project-topology.mjs';
import { setupRecommendedMcps } from '../../bin/mcp-setup.mjs';
import { auditMcpAndGovernanceConfigs } from '../../templates/scripts/mcp-config-audit.mjs';
import {
  IDE_HOST_MARKERS,
  detectIdeHostFromMarkers,
  isDirectCliExecution,
} from '../../templates/scripts/aegis-modules.mjs';

const STALE_OFFSET_MS = 10000;
const FRESH_OFFSET_MS = 10000;

function initGitWorkspace(repoDir) {
  execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore', shell: false });
  execFileSync('git', ['config', 'user.email', 'aegis@test.local'], { cwd: repoDir, stdio: 'ignore', shell: false });
  execFileSync('git', ['config', 'user.name', 'Aegis Runtime'], { cwd: repoDir, stdio: 'ignore', shell: false });
}

function commitSeedFile(repoDir, relFile, body) {
  const fullPath = path.join(repoDir, relFile);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, body, 'utf8');
  execFileSync('git', ['add', relFile], { cwd: repoDir, stdio: 'ignore', shell: false });
  execFileSync('git', ['commit', '-m', `seed ${relFile}`], { cwd: repoDir, stdio: 'ignore', shell: false });
}

describe('aegis-runtime-core.mjs & Sensores Políglotas 10-Stack (BDD-01, BDD-01b, BDD-02, BDD-02b, GF-01, GF-04)', () => {
  const disposableDirs = [];

  function createSandboxDir(prefix) {
    const created = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
    disposableDirs.push(created);
    return created;
  }

  after(() => {
    for (const dirPath of disposableDirs) {
      fs.rmSync(dirPath, { recursive: true, force: true });
    }
  });

  it('BDD-01 / GF-04: resolveGitDirs suporta .git padrão, worktrees, submódulos legítimos e bloqueia traversal CWE-22', () => {
    const outerRoot = createSandboxDir('aegis-gitdirs-');
    const superRepo = path.join(outerRoot, 'super');
    fs.mkdirSync(superRepo, { recursive: true });
    initGitWorkspace(superRepo);
    commitSeedFile(superRepo, 'README.md', '# Super\n');

    // 1. Repositório .git padrão + subpasta resolveRepoRoot + resolveScriptRepoRoot nos 4 layouts
    const nestedSrc = path.join(superRepo, 'packages', 'core');
    fs.mkdirSync(nestedSrc, { recursive: true });
    assert.equal(path.resolve(resolveRepoRoot(nestedSrc)), path.resolve(superRepo));
    for (const relLayout of ['templates/scripts', '.agents/scripts', '.agent/scripts', 'scripts']) {
      assert.equal(resolveScriptRepoRoot(path.join(superRepo, relLayout)), path.resolve(superRepo));
    }
    const stdDirs = resolveGitDirs(superRepo);
    assert.equal(stdDirs.gitDir, path.join(superRepo, '.git'));
    assert.equal(stdDirs.commonGitDir, path.join(superRepo, '.git'));

    // 2. Git worktree válido (com commondir + HEAD + config) vs worktree forjado sem HEAD/config
    const wtMetaDir = path.join(superRepo, '.git', 'worktrees', 'wt-alpha');
    const wtCheckout = path.join(outerRoot, 'wt-alpha');
    fs.mkdirSync(wtMetaDir, { recursive: true });
    fs.mkdirSync(wtCheckout, { recursive: true });
    fs.writeFileSync(path.join(wtMetaDir, 'commondir'), '../..\n', 'utf8');
    fs.writeFileSync(path.join(wtCheckout, '.git'), `gitdir: ${wtMetaDir}\n`, 'utf8');
    const wtDirs = resolveGitDirs(wtCheckout);
    assert.equal(wtDirs.gitDir, wtMetaDir);
    assert.equal(wtDirs.commonGitDir, path.join(superRepo, '.git'));

    const fakeParentWt = path.join(outerRoot, 'uninit-wt-host', '.git', 'worktrees', 'rogue');
    const rogueCheckout = path.join(outerRoot, 'rogue-wt');
    fs.mkdirSync(fakeParentWt, { recursive: true });
    fs.mkdirSync(rogueCheckout, { recursive: true });
    fs.writeFileSync(path.join(rogueCheckout, '.git'), `gitdir: ${fakeParentWt}\n`, 'utf8');
    assert.throws(() => resolveGitDir(rogueCheckout), /Traversal inseguro em gitdir:/);

    // 3. Submódulo legítimo contido no superprojeto vs ataque CWE-22 ../../../../tmp/evil/.git/modules/pwn
    const subModuleGit = path.join(superRepo, '.git', 'modules', 'packages', 'sub');
    const subModuleRoot = path.join(superRepo, 'packages', 'sub');
    fs.mkdirSync(subModuleGit, { recursive: true });
    fs.mkdirSync(subModuleRoot, { recursive: true });
    fs.writeFileSync(path.join(subModuleRoot, '.git'), 'gitdir: ../../.git/modules/packages/sub\n', 'utf8');
    const subDirs = resolveGitDirs(subModuleRoot);
    assert.equal(subDirs.gitDir, subModuleGit);

    const evilModulesDir = path.join(outerRoot, 'evil', '.git', 'modules', 'pwn');
    const victimRepo = path.join(outerRoot, 'nested', 'a', 'b', 'victim');
    fs.mkdirSync(evilModulesDir, { recursive: true });
    fs.mkdirSync(victimRepo, { recursive: true });
    const relEscape = path.relative(victimRepo, evilModulesDir).replace(/\\/g, '/');
    fs.writeFileSync(path.join(victimRepo, '.git'), `gitdir: ${relEscape}\n`, 'utf8');
    assert.throws(() => resolveGitDirs(victimRepo), /Traversal inseguro em gitdir:/);
  });

  it('BDD-01 / GF-01: writeJsonAtomic faz retry síncrono em EPERM/EBUSY do Windows NTFS e limpa .tmp em finally', () => {
    const storeDir = createSandboxDir('aegis-atomic-');
    const targetJson = path.join(storeDir, 'nested', 'stamp.json');

    let renameCalls = 0;
    const flakyFs = {
      ...fs,
      renameSync(srcPath, dstPath) {
        renameCalls += 1;
        if (renameCalls < 3) {
          const busyErr = new Error(`Simulated EPERM on ${srcPath}`);
          busyErr.code = renameCalls === 1 ? 'EPERM' : 'EBUSY';
          throw busyErr;
        }
        return fs.renameSync(srcPath, dstPath);
      },
    };

    writeJsonAtomic(targetJson, { version: 23, ok: true }, { fsImpl: flakyFs });
    assert.equal(renameCalls, 3);
    assert.deepEqual(readJsonSafe(targetJson), { version: 23, ok: true });
    const leftoverFiles = fs.readdirSync(path.dirname(targetJson)).filter((f) => f.endsWith('.tmp'));
    assert.deepEqual(leftoverFiles, []);

    const alwaysFailFs = {
      ...fs,
      renameSync(srcPath) {
        const lockErr = new Error(`Permanent EACCES on ${srcPath}`);
        lockErr.code = 'EACCES';
        throw lockErr;
      },
    };
    const failJson = path.join(storeDir, 'nested', 'fail.json');
    assert.throws(() => writeJsonAtomic(failJson, { never: true }, { fsImpl: alwaysFailFs }), /EACCES/);
    const afterFailTmp = fs.readdirSync(path.dirname(targetJson)).filter((f) => f.endsWith('.tmp'));
    assert.deepEqual(afterFailTmp, [], 'Bloco finally deve remover o arquivo .tmp mesmo quando todas as tentativas falham');
  });

  it('BDD-01b: parser NUL (-z) preserva caminhos UTF-8 acentuados/renames e GateStampStore honra semântica 1:1 + herança worktree', () => {
    const repoDir = createSandboxDir('aegis-utf8-stamp-');
    initGitWorkspace(repoDir);
    assert.equal(readHeadShaOrUnborn(repoDir), 'UNBORN');

    commitSeedFile(repoDir, 'src/antigo_cálculo.mjs', 'export const calc = () => 42;\nexport const extra = 1;\n');
    execFileSync('git', ['mv', 'src/antigo_cálculo.mjs', 'src/ação_configuração.mjs'], { cwd: repoDir, stdio: 'ignore', shell: false });
    fs.writeFileSync(path.join(repoDir, 'src/relatório_útil.mjs'), 'export const ok = true;\n', 'utf8');

    const entries = listPorcelainEntries(repoDir);
    const renameEntry = entries.find((item) => item.statusXY.includes('R'));
    assert.ok(renameEntry, 'Deve identificar entrada R sem escape octal UTF-8');
    assert.equal(renameEntry.path, 'src/ação_configuração.mjs');
    assert.equal(renameEntry.origPath, 'src/antigo_cálculo.mjs');

    const dirtyPaths = listDirtyRelPaths(repoDir);
    assert.ok(dirtyPaths.includes('src/ação_configuração.mjs'));
    assert.ok(dirtyPaths.includes('src/antigo_cálculo.mjs'));
    assert.ok(dirtyPaths.includes('src/relatório_útil.mjs'));

    const blobs = computeWorkspaceBlobMap(repoDir);
    assert.equal(blobs['src/antigo_cálculo.mjs'], DELETED_BLOB_SHA);
    assert.match(blobs['src/ação_configuração.mjs'], /^[0-9a-f]{40}$/);

    recordGateStamp(repoDir, 'planValidatedAt');
    recordGateStamp(repoDir, 'auditVerifyPassedAt');
    recordGateStamp(repoDir, 'goldfishApprovedAt', { goldfishVerifier: 'subagent:gf1' });
    const beforeReview = readGateStamp(repoDir);
    assert.ok(beforeReview?.auditVerifyBlobs);
    assert.equal(beforeReview?.goldfishVerifier, 'subagent:gf1');

    // Novo dossiê de review limpa goldfishApprovedAt e goldfishVerifier preservando auditVerifyBlobs
    recordGateStamp(repoDir, 'reviewDossierGeneratedAt');
    const afterReview = readGateStamp(repoDir);
    assert.ok(afterReview?.auditVerifyBlobs);
    assert.ok(afterReview?.reviewVerifiedBlobs);
    assert.equal(afterReview?.goldfishApprovedAt, undefined);
    assert.equal(afterReview?.goldfishVerifier, undefined);

    // Fallback de planValidatedAt via commonGitDir em Git worktree real
    const wtRoot = path.join(createSandboxDir('aegis-wt-parent-'), 'wt-checkout');
    execFileSync('git', ['worktree', 'add', '--detach', wtRoot, 'HEAD'], { cwd: repoDir, stdio: 'ignore', shell: false });
    const wtStamp = readGateStamp(wtRoot);
    assert.equal(wtStamp?.planValidatedAt, afterReview?.planValidatedAt);
    execFileSync('git', ['worktree', 'remove', '--force', wtRoot], { cwd: repoDir, stdio: 'ignore', shell: false });

    // Mudança de HEAD invalida carimbo anterior
    commitSeedFile(repoDir, 'src/novo_commit.mjs', 'export const v = 2;\n');
    assert.equal(readGateStamp(repoDir), null);
  });

  it('BDD-01b / GF-04: SafeSubprocessRunner cobre 10 stacks, bloqueia .venv/bin/python -c, libera dotnet test -c Release e prioriza pnpm.cmd no Windows', () => {
    for (const bin of ['node', 'pnpm', 'vitest', '.venv/bin/python', 'composer', 'go', 'cargo', 'mvn', 'gradle', 'dotnet', 'flutter', 'dart', 'swift']) {
      assert.ok(ALLOWED_BINS.has(bin), `ALLOWED_BINS deve conter ${bin}`);
    }
    assert.equal(EVAL_CAPABLE_BINS.has('python'), true);
    assert.equal(EVAL_CAPABLE_BINS.has('dotnet'), false);
    assert.equal(EVAL_FLAGS.has('-c'), true);

    assert.equal(validateSafeCommand('.venv/bin/python -c import_os').ok, false);
    assert.equal(validateSafeCommand(['.venv/Scripts/python.exe', '-c', 'print(1)']).ok, false);
    assert.equal(validateSafeCommand('node --eval process.exit(0)').ok, false);
    assert.equal(validateSafeCommand('npx -c whoami').ok, false);
    assert.equal(validateSafeCommand('dotnet test -c Release ; calc.exe').ok, false);

    const dotnetCheck = validateSafeCommand('dotnet test -c Release');
    assert.equal(dotnetCheck.ok, true, 'GF-04: dotnet test -c Release deve ser permitido');
    assert.deepEqual(dotnetCheck.baseArgs, ['test', '-c', 'Release']);

    const pnpmWhereOut = [
      'C:\\Users\\dev\\AppData\\Roaming\\npm\\pnpm',
      'C:\\Users\\dev\\AppData\\Roaming\\npm\\pnpm.cmd',
    ].join('\r\n');
    const winPnpm = resolveWinExecutable('pnpm', ['test', '--run'], { platform: 'win32', whereOutput: pnpmWhereOut });
    assert.match(winPnpm.bin, /cmd\.exe$/i);
    assert.deepEqual(winPnpm.finalArgs, ['/d', '/s', '/c', 'C:\\Users\\dev\\AppData\\Roaming\\npm\\pnpm.cmd', 'test', '--run']);

    const exePriorityOut = 'C:\\tools\\runner.cmd\r\nC:\\tools\\runner.exe\r\n';
    const winExe = resolveWinExecutable('runner', ['--version'], { platform: 'win32', whereOutput: exePriorityOut });
    assert.equal(winExe.bin, 'C:\\tools\\runner.exe');
    assert.deepEqual(winExe.finalArgs, ['--version']);

    assert.throws(
      () => resolveWinExecutable('pnpm', ['test&whoami'], { platform: 'win32', whereOutput: pnpmWhereOut }),
      /Argumento inseguro/,
    );
  });

  it('BDD-02 / BDD-02b: sensores auxiliares cobrem 10 stacks (test naming, test integrity skips e lockfile sync)', () => {
    // 1. check-test-naming-governance (kt, dart, swift + sufixo Tests)
    const namingDir = createSandboxDir('aegis-naming-10stack-');
    const badNames = ['Issue42Tests.swift', 'Issue42Test.kt', 'issue_42_test.dart', 'Task9Tests.cs', 'pr_7_test.rs'];
    const goodNames = ['OrderCheckoutTests.swift', 'PaymentGatewayTest.kt', 'cart_pricing_test.dart'];
    for (const fileName of [...badNames, ...goodNames]) {
      fs.writeFileSync(path.join(namingDir, fileName), '// test\n', 'utf8');
    }
    const namingRes = checkTestNamingGovernance(namingDir);
    assert.equal(namingRes.ok, false);
    assert.equal(namingRes.checkedCount, badNames.length + goodNames.length);
    assert.deepEqual(namingRes.violations.sort(), [...badNames].sort());

    // 2. test-integrity-guard em Rust, Java, Kotlin, C#, Dart, Swift e PHP
    const tamperDir = createSandboxDir('aegis-tamper-10stack-');
    const multiStackDiff = [
      '+++ b/tests/auth_test.rs',
      '@@ -1,0 +1,2 @@',
      '+#[ignore = "wip"]',
      '+fn test_rust_login() {}',
      '+++ b/src/test/java/OrderTest.java',
      '@@ -1,0 +1,1 @@',
      '+@Disabled("later")',
      '+++ b/src/test/kotlin/CartTest.kt',
      '@@ -1,0 +1,1 @@',
      '+@Ignore',
      '+++ b/Billing.Tests/InvoiceTests.cs',
      '@@ -1,0 +1,2 @@',
      '+[Fact(Skip = "broken")]',
      '+[Ignore("legacy")]',
      '+++ b/test/checkout_test.dart',
      '@@ -1,0 +1,2 @@',
      '+test("ok", () {}, skip: false);',
      '+test("tampered", () {}, skip: true);',
      '+++ b/Tests/AppTests/AuthTests.swift',
      '@@ -1,0 +1,1 @@',
      '+throw XCTSkip("not ready")',
      '+++ b/tests/Feature/PaymentTest.php',
      '@@ -1,0 +1,1 @@',
      '+$this->markTestSkipped("skip php");',
    ].join('\n');
    const integrityRes = analyzeTestDiffIntegrity({ repoRoot: tamperDir, diffText: multiStackDiff });
    assert.equal(integrityRes.ok, false);
    assert.equal(integrityRes.violations.length, 8, 'Deve capturar os 8 skips reais nas stacks políglotas ignorando skip: false');

    // 3. check-lockfile-sync em pnpm, yarn, bun, Cargo, Go (com e sem require) e Dart pubspec
    const nowMs = Date.now();
    const olderDate = new Date(nowMs - STALE_OFFSET_MS);
    const newerDate = new Date(nowMs + FRESH_OFFSET_MS);

    const assertLockFreshnessCycle = (manifestFile, manifestBody, lockFile) => {
      const projDir = createSandboxDir('aegis-lock-');
      const mPath = path.join(projDir, manifestFile);
      const lPath = path.join(projDir, lockFile);
      fs.writeFileSync(mPath, manifestBody, 'utf8');
      assert.equal(checkLockfileSync(projDir).ok, false, `Deve falhar sem ${lockFile}`);

      fs.writeFileSync(lPath, '# lock\n', 'utf8');
      fs.utimesSync(lPath, olderDate, olderDate);
      fs.utimesSync(mPath, newerDate, newerDate);
      assert.equal(checkLockfileSync(projDir).ok, false, `Deve falhar quando ${lockFile} é mais antigo que ${manifestFile}`);

      fs.utimesSync(mPath, olderDate, olderDate);
      fs.utimesSync(lPath, newerDate, newerDate);
      assert.equal(checkLockfileSync(projDir).ok, true, `Deve aprovar quando ${lockFile} está atualizado`);
    };

    assertLockFreshnessCycle('package.json', '{"name":"p","dependencies":{"zod":"^3.23.0"}}', 'pnpm-lock.yaml');
    assertLockFreshnessCycle('package.json', '{"name":"y","dependencies":{"zod":"^3.23.0"}}', 'yarn.lock');
    assertLockFreshnessCycle('package.json', '{"name":"b","dependencies":{"zod":"^3.23.0"}}', 'bun.lock');
    assertLockFreshnessCycle('Cargo.toml', '[package]\nname = "demo"\n\n[dependencies]\nserde = "1.0"\n', 'Cargo.lock');
    assertLockFreshnessCycle('pubspec.yaml', 'name: flutter_app\ndependencies:\n  http: ^1.2.0\n', 'pubspec.lock');
    assertLockFreshnessCycle('go.mod', 'module example.com/m\n\ngo 1.23\n\nrequire golang.org/x/sync v0.8.0\n', 'go.sum');

    // go.mod puro sem require não exige go.sum
    const pureGoDir = createSandboxDir('aegis-pure-go-');
    fs.writeFileSync(path.join(pureGoDir, 'go.mod'), 'module example.com/stdlib\n\ngo 1.23\n', 'utf8');
    assert.equal(checkLockfileSync(pureGoDir).ok, true);
  });

  it('BDD-03 / BDD-04 (Issue #10 / GF-02..GF-04): check-lockfile-sync isenta JS zero-deps (raiz e workspaces) mas bloqueia qualquer dep, JSON/campo corrompido e lockfile desatualizado/dessincronizado', () => {
    const nowMs = Date.now();
    const olderDate = new Date(nowMs - STALE_OFFSET_MS);
    const newerDate = new Date(nowMs + FRESH_OFFSET_MS);

    // 1. Raiz zero-deps sem lockfile -> aprovado com skipped: true e reason: 'zero_deps'
    const zeroRootDir = createSandboxDir('aegis-zero-root-');
    fs.writeFileSync(path.join(zeroRootDir, 'package.json'), JSON.stringify({ name: 'zero-root', scripts: { test: 'node --test' } }), 'utf8');
    const zeroRootRes = checkLockfileSync(zeroRootDir);
    assert.equal(zeroRootRes.ok, true);
    assert.equal(zeroRootRes.skipped, true);
    assert.equal(zeroRootRes.reason, 'zero_deps');

    // 2. Monorepo zero-deps (raiz + workspace sem deps) sem lockfile -> aprovado
    const zeroMonoDir = createSandboxDir('aegis-zero-mono-');
    fs.mkdirSync(path.join(zeroMonoDir, 'packages', 'core'), { recursive: true });
    fs.writeFileSync(path.join(zeroMonoDir, 'package.json'), JSON.stringify({ name: 'mono', private: true, workspaces: ['packages/*'] }), 'utf8');
    fs.writeFileSync(path.join(zeroMonoDir, 'packages', 'core', 'package.json'), JSON.stringify({ name: '@mono/core', dependencies: {}, devDependencies: {} }), 'utf8');
    const zeroMonoRes = checkLockfileSync(zeroMonoDir);
    assert.equal(zeroMonoRes.ok, true);
    assert.equal(zeroMonoRes.skipped, true);
    assert.equal(zeroMonoRes.reason, 'zero_deps');

    // 3. GF-02: Políglota (JS zero-deps + Cargo) preserva semântica de skipped/reason
    const polyOkDir = createSandboxDir('aegis-poly-zero-ok-');
    fs.writeFileSync(path.join(polyOkDir, 'package.json'), JSON.stringify({ name: 'poly-js' }), 'utf8');
    fs.writeFileSync(path.join(polyOkDir, 'Cargo.toml'), '[package]\nname = "demo"\n', 'utf8');
    fs.writeFileSync(path.join(polyOkDir, 'Cargo.lock'), '# lock\n', 'utf8');
    fs.utimesSync(path.join(polyOkDir, 'Cargo.toml'), olderDate, olderDate);
    fs.utimesSync(path.join(polyOkDir, 'Cargo.lock'), newerDate, newerDate);
    const polyOkRes = checkLockfileSync(polyOkDir);
    assert.equal(polyOkRes.ok, true);
    assert.equal(polyOkRes.skipped, false);
    assert.equal(polyOkRes.reason, 'polyglot_lockfiles_ok');

    const polyFailDir = createSandboxDir('aegis-poly-zero-fail-');
    fs.writeFileSync(path.join(polyFailDir, 'package.json'), JSON.stringify({ name: 'poly-js' }), 'utf8');
    fs.writeFileSync(path.join(polyFailDir, 'Cargo.toml'), '[package]\nname = "demo"\n\n[dependencies]\nserde = "1.0"\n', 'utf8');
    const polyFailRes = checkLockfileSync(polyFailDir);
    assert.equal(polyFailRes.ok, false);
    assert.equal(polyFailRes.reason, undefined, 'GF-02: erro políglota não deve vazar reason: zero_deps');

    // 4. BDD-04: Qualquer dep em dependencies, devDependencies ou optionalDependencies exige lockfile
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      const depDir = createSandboxDir(`aegis-dep-${field}-`);
      fs.writeFileSync(path.join(depDir, 'package.json'), JSON.stringify({ name: 'has-dep', [field]: { zod: '^3.23.0' } }), 'utf8');
      const res = checkLockfileSync(depDir);
      assert.equal(res.ok, false, `Deve bloquear ausência de lockfile quando ${field} não está vazio`);
    }

    // 5. BDD-04: Workspace com dep declarada exige lockfile mesmo com raiz zero-deps
    const wsDepDir = createSandboxDir('aegis-ws-dep-');
    fs.mkdirSync(path.join(wsDepDir, 'packages', 'api'), { recursive: true });
    fs.writeFileSync(path.join(wsDepDir, 'package.json'), JSON.stringify({ name: 'mono', private: true, workspaces: ['packages/*'] }), 'utf8');
    fs.writeFileSync(path.join(wsDepDir, 'packages', 'api', 'package.json'), JSON.stringify({ name: '@mono/api', optionalDependencies: { fsevents: '^2.3.0' } }), 'utf8');
    assert.equal(checkLockfileSync(wsDepDir).ok, false, 'Workspace com optionalDependencies exige lockfile');

    // 6. GF-03: JSON inválido ou campos de dependência não-objeto são fail-closed
    const badJsonDir = createSandboxDir('aegis-bad-json-');
    fs.writeFileSync(path.join(badJsonDir, 'package.json'), '{ invalid json', 'utf8');
    assert.equal(checkLockfileSync(badJsonDir).ok, false, 'JSON inválido deve ser fail-closed');

    for (const invalidVal of ['lodash', 123, null, ['zod']]) {
      const corruptDir = createSandboxDir('aegis-corrupt-deps-');
      fs.writeFileSync(path.join(corruptDir, 'package.json'), JSON.stringify({ name: 'corrupt', dependencies: invalidVal }), 'utf8');
      assert.equal(checkLockfileSync(corruptDir).ok, false, `GF-03: dependencies=${JSON.stringify(invalidVal)} deve ser fail-closed`);
    }

    // 7. GF-04: Zero-deps com lockfile alternativo stale ou package-lock.json estruturalmente dessincronizado -> bloqueado
    const staleZeroDir = createSandboxDir('aegis-stale-zero-');
    const pkgPath = path.join(staleZeroDir, 'package.json');
    const pnpmLockPath = path.join(staleZeroDir, 'pnpm-lock.yaml');
    fs.writeFileSync(pkgPath, JSON.stringify({ name: 'zero-stale' }), 'utf8');
    fs.writeFileSync(pnpmLockPath, 'lockfileVersion: 9.0\n', 'utf8');
    fs.utimesSync(pnpmLockPath, olderDate, olderDate);
    fs.utimesSync(pkgPath, newerDate, newerDate);
    assert.equal(checkLockfileSync(staleZeroDir).ok, false, 'GF-04: pnpm-lock.yaml desatualizado em projeto zero-deps deve reprovar');

    const driftZeroDir = createSandboxDir('aegis-drift-zero-');
    fs.mkdirSync(path.join(driftZeroDir, 'packages', 'core'), { recursive: true });
    fs.writeFileSync(path.join(driftZeroDir, 'package.json'), JSON.stringify({ name: 'mono', private: true, workspaces: ['packages/*'] }), 'utf8');
    fs.writeFileSync(path.join(driftZeroDir, 'packages', 'core', 'package.json'), JSON.stringify({ name: '@mono/core' }), 'utf8');
    fs.writeFileSync(path.join(driftZeroDir, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'mono' } } }), 'utf8');
    assert.equal(checkLockfileSync(driftZeroDir).ok, false, 'GF-04: package-lock.json sem workspace declarado em projeto zero-deps deve reprovar');
  });

  it('BDD-05 (GF-01..GF-07): check-lockfile-sync isenta zero-deps em PHP, Python, Rust e Dart/Flutter mantendo fail-closed e stale-first', () => {
    const nowMs = Date.now();
    const olderDate = new Date(nowMs - STALE_OFFSET_MS);
    const newerDate = new Date(nowMs + FRESH_OFFSET_MS);

    const assertZeroDepsApproved = (prefix, manifestFile, content) => {
      const dir = createSandboxDir(prefix);
      fs.writeFileSync(path.join(dir, manifestFile), content, 'utf8');
      const res = checkLockfileSync(dir);
      assert.equal(res.ok, true, `${manifestFile} zero-deps deve aprovar sem lockfile`);
      assert.equal(res.skipped, false, `${manifestFile} deve manter paridade checked:true com go.mod`);
      assert.equal(res.reason, 'polyglot_lockfiles_ok');
    };

    const assertRequiresLock = ({ prefix, manifestFile, content, msg }) => {
      const dir = createSandboxDir(prefix);
      fs.writeFileSync(path.join(dir, manifestFile), content, 'utf8');
      assert.equal(checkLockfileSync(dir).ok, false, msg);
    };

    const assertStaleLockFailsOnZeroDeps = ({ prefix, manifestFile, content, lockFile }) => {
      const dir = createSandboxDir(prefix);
      const mPath = path.join(dir, manifestFile);
      const lPath = path.join(dir, lockFile);
      fs.writeFileSync(mPath, content, 'utf8');
      fs.writeFileSync(lPath, '# old lock\n', 'utf8');
      fs.utimesSync(lPath, olderDate, olderDate);
      fs.utimesSync(mPath, newerDate, newerDate);
      assert.equal(checkLockfileSync(dir).ok, false, `${lockFile} desatualizado em projeto zero-deps deve reprovar (stale-first)`);
    };

    // PHP (composer.json)
    assertZeroDepsApproved('aegis-php-zero-', 'composer.json', JSON.stringify({ name: 'app/php', require: { php: '^8', 'ext-json': '*' }, 'require-dev': {} }));
    assertRequiresLock({ prefix: 'aegis-php-dep-', manifestFile: 'composer.json', content: JSON.stringify({ name: 'app/php', require: { php: '^8', 'monolog/monolog': '^3' } }), msg: 'PHP com dep externa exige composer.lock' });
    assertRequiresLock({ prefix: 'aegis-php-dev-', manifestFile: 'composer.json', content: JSON.stringify({ name: 'app/php', 'require-dev': { 'phpunit/phpunit': '^11' } }), msg: 'PHP com require-dev exige composer.lock' });
    assertRequiresLock({ prefix: 'aegis-php-bad-', manifestFile: 'composer.json', content: '{ invalid json', msg: 'PHP JSON corrompido deve ser fail-closed' });
    assertRequiresLock({ prefix: 'aegis-php-null-', manifestFile: 'composer.json', content: JSON.stringify({ name: 'app/php', require: null }), msg: 'PHP require=null deve ser fail-closed' });
    assertStaleLockFailsOnZeroDeps({ prefix: 'aegis-php-stale-', manifestFile: 'composer.json', content: '{"name":"app/php"}', lockFile: 'composer.lock' });

    // Python (pyproject.toml)
    assertZeroDepsApproved('aegis-py-zero-', 'pyproject.toml', '[build-system]\nrequires = ["setuptools"]\n\n[project]\nname = "api"\ndependencies = [\n  # vazio\n]\n\n[tool.poetry.dependencies]\n"python" = "^3"\n\n[tool.ruff]\nline-length = 100\n');
    assertRequiresLock({ prefix: 'aegis-py-multi-', manifestFile: 'pyproject.toml', content: '[project]\nname = "api"\ndependencies = [\n  "fastapi",\n]\n', msg: 'Python array multilinha exige lockfile' });
    assertRequiresLock({ prefix: 'aegis-py-opt-', manifestFile: 'pyproject.toml', content: '[project]\nname = "api"\n\n[project.optional-dependencies]\ndev = ["pytest"]\n', msg: 'Python optional-dependencies exige lockfile' });
    assertRequiresLock({ prefix: 'aegis-py-grp-', manifestFile: 'pyproject.toml', content: '[dependency-groups]\ndev = ["ruff"]\n', msg: 'Python dependency-groups exige lockfile' });
    assertRequiresLock({ prefix: 'aegis-py-poetry-', manifestFile: 'pyproject.toml', content: '[tool.poetry.dependencies.httpx]\nversion = "*"\n', msg: 'Python Poetry subtabela exige lockfile' });
    assertRequiresLock({ prefix: 'aegis-py-dot-', manifestFile: 'pyproject.toml', content: 'project.dependencies = ["fastapi"]\n', msg: 'Python dotted key na raiz exige lockfile' });
    assertRequiresLock({ prefix: 'aegis-py-optdot-', manifestFile: 'pyproject.toml', content: '[project]\noptional-dependencies.dev = ["pytest"]\n', msg: 'Python dotted optional-dependencies exige lockfile' });
    assertRequiresLock({ prefix: 'aegis-py-bad-', manifestFile: 'pyproject.toml', content: '[project]\ndependencies = [\n  "unclosed"\n', msg: 'Python TOML com array aberto deve ser fail-closed' });
    assertStaleLockFailsOnZeroDeps({ prefix: 'aegis-py-stale-', manifestFile: 'pyproject.toml', content: '[project]\nname = "api"\n', lockFile: 'uv.lock' });

    // Rust (Cargo.toml)
    assertZeroDepsApproved('aegis-rs-zero-', 'Cargo.toml', '[package]\nname = "demo"\nversion = "0.1.0"\n\n[dependencies]\n# nenhuma\n');
    assertRequiresLock({ prefix: 'aegis-rs-dep-', manifestFile: 'Cargo.toml', content: '[package]\nname = "demo"\n\n[dependencies]\nserde = "1.0"\n', msg: 'Rust [dependencies] exige Cargo.lock' });
    assertRequiresLock({ prefix: 'aegis-rs-sub-', manifestFile: 'Cargo.toml', content: '[package]\nname = "demo"\n\n[dependencies.serde]\nversion = "1.0"\n', msg: 'Rust subtabela [dependencies.serde] exige Cargo.lock' });
    assertRequiresLock({ prefix: 'aegis-rs-target-', manifestFile: 'Cargo.toml', content: '[package]\nname = "demo"\n\n[target.\'cfg(unix)\'.dependencies.libc]\nversion = "0.2"\n', msg: 'Rust target subtabela exige Cargo.lock' });
    assertRequiresLock({ prefix: 'aegis-rs-ws-', manifestFile: 'Cargo.toml', content: '[workspace]\nmembers = ["crates/core"]\n', msg: 'Rust virtual workspace com members exige Cargo.lock' });
    assertRequiresLock({ prefix: 'aegis-rs-dot-', manifestFile: 'Cargo.toml', content: 'dependencies.serde = "1"\n', msg: 'Rust dotted key na raiz exige Cargo.lock' });
    assertRequiresLock({ prefix: 'aegis-rs-wsdot-', manifestFile: 'Cargo.toml', content: 'workspace.members = ["crates/core"]\n', msg: 'Rust dotted workspace.members exige Cargo.lock' });
    assertRequiresLock({ prefix: 'aegis-rs-bad-', manifestFile: 'Cargo.toml', content: '[dependencies\nserde = "1.0"\n', msg: 'Rust TOML header malformado deve ser fail-closed' });
    assertStaleLockFailsOnZeroDeps({ prefix: 'aegis-rs-stale-', manifestFile: 'Cargo.toml', content: '[package]\nname = "demo"\n', lockFile: 'Cargo.lock' });

    // Dart / Flutter (pubspec.yaml)
    assertZeroDepsApproved('aegis-dart-zero-', 'pubspec.yaml', 'name: demo_cli\nenvironment:\n  sdk: ^3.5.0\ndependencies: {}\ndev_dependencies: null\n');
    assertRequiresLock({ prefix: 'aegis-dart-dep-', manifestFile: 'pubspec.yaml', content: 'name: demo_cli\ndependencies:\n  http: ^1.2.0\n', msg: 'Dart dependencies exige pubspec.lock' });
    assertRequiresLock({ prefix: 'aegis-dart-flow-', manifestFile: 'pubspec.yaml', content: 'name: demo_cli\ndependencies: { http: ^1.2.0 }\n', msg: 'Dart flow mapping inline exige pubspec.lock' });
    assertRequiresLock({ prefix: 'aegis-dart-ovr-', manifestFile: 'pubspec.yaml', content: 'name: demo_cli\ndependency_overrides:\n  meta: ^1.15.0\n', msg: 'Dart dependency_overrides exige pubspec.lock' });
    assertRequiresLock({ prefix: 'aegis-dart-bad-', manifestFile: 'pubspec.yaml', content: 'name: demo_cli\ndependencies: invalid_scalar\n', msg: 'Dart escalar inválido deve ser fail-closed' });
    assertRequiresLock({ prefix: 'aegis-dart-corrupt-', manifestFile: 'pubspec.yaml', content: '{ invalid yaml\n', msg: 'Dart YAML corrompido sem chave dependencies deve ser fail-closed' });
    assertRequiresLock({ prefix: 'aegis-dart-quoted-', manifestFile: 'pubspec.yaml', content: '---\nname: demo_cli\n"dependencies":\n  http: ^1.2.0\n', msg: 'Dart chave raiz entre aspas exige pubspec.lock' });
    assertStaleLockFailsOnZeroDeps({ prefix: 'aegis-dart-stale-', manifestFile: 'pubspec.yaml', content: 'name: demo_cli\n', lockFile: 'pubspec.lock' });
  });

  it('BDD-01 / GF-01 / GF-07: aegis-project-topology cobre JSONC+BOM, workspaces (pnpm/npm/globs/segurança), 10 stacks + Flutter integration_test e imports TS/NodeNext', () => {
    // GF-01: aegis-runtime-core.mjs mantém <= 14 funções exportadas
    const runtimeCorePath = path.resolve('templates/scripts/aegis-runtime-core.mjs');
    const runtimeCoreSrc = fs.readFileSync(runtimeCorePath, 'utf8');
    const exportedFnMatches = runtimeCoreSrc.match(/^\s*export\s+(?:async\s+)?function\s+/gm) ?? [];
    assert.ok(exportedFnMatches.length <= 14, `GF-01: esperado <= 14 export functions em aegis-runtime-core.mjs, encontrado ${exportedFnMatches.length}`);

    const monoDir = createSandboxDir('aegis-topology-');

    // 1. readJsoncSafe: UTF-8 BOM, // e /* */ fora de strings (preservando http:// e /* dentro de strings) e trailing commas
    const tsconfigPath = path.join(monoDir, 'tsconfig.json');
    const jsoncBody = [
      '\uFEFF{',
      '  // Comentário de linha com trailing comma abaixo',
      '  "compilerOptions": {',
      '    "baseUrl": ".", /* bloco inline */',
      '    "paths": {',
      '      "@/*": ["src/*",],',
      '      "@shared/*": ["packages/shared/src/*",],',
      '    },',
      '  },',
      '  "docUrl": "https://example.com//not-a-comment/*neither*/",',
      '}',
    ].join('\n');
    fs.writeFileSync(tsconfigPath, jsoncBody, 'utf8');
    const parsedJsonc = readJsoncSafe(tsconfigPath);
    assert.equal(parsedJsonc?.docUrl, 'https://example.com//not-a-comment/*neither*/');
    assert.deepEqual(parsedJsonc?.compilerOptions?.paths?.['@/*'], ['src/*']);
    assert.equal(readJsoncSafe(path.join(monoDir, 'missing.json'), 'FALLBACK'), 'FALLBACK');

    // 2. discoverWorkspaceDirs: package.json + pnpm-workspace.yaml (globs /* e /**, aspas, bloqueando ! e ..) + extraSubdirs / includeContainers
    for (const rel of [
      'packages/alpha',
      'packages/beta',
      'packages/ignored-pkg',
      'apps/web/client',
      'services/billing',
      'frontend',
      'custom-worker',
    ]) {
      fs.mkdirSync(path.join(monoDir, rel), { recursive: true });
    }
    fs.writeFileSync(
      path.join(monoDir, 'package.json'),
      JSON.stringify({ name: 'mono', workspaces: { packages: ['packages/*', '!packages/ignored-pkg', '../outside'] } }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(monoDir, 'pnpm-workspace.yaml'),
      ['packages:', "  - 'apps/**'", '  - "services/*"', '  - "!services/excluded"', '  - "../../escape"'].join('\n'),
      'utf8',
    );

    const baseWorkspaces = discoverWorkspaceDirs(monoDir);
    assert.deepEqual(baseWorkspaces, ['apps/web', 'apps/web/client', 'packages/alpha', 'packages/beta', 'packages/ignored-pkg', 'services/billing']);
    assert.equal(baseWorkspaces.some((d) => d.includes('..') || d.startsWith('!')), false);

    // Teste isolado sem glob amplo para validar exclusão explícita de ! e .. e includeStandardSubdirs/extraSubdirs/includeContainers
    const subMono = createSandboxDir('aegis-ws-opts-');
    for (const rel of ['packages/ui', 'apps/admin', 'frontend', 'backend', 'custom-svc']) {
      fs.mkdirSync(path.join(subMono, rel), { recursive: true });
    }
    fs.writeFileSync(path.join(subMono, 'package.json'), JSON.stringify({ workspaces: ['!packages/ui', '../escape'] }), 'utf8');
    assert.deepEqual(discoverWorkspaceDirs(subMono), []);
    assert.deepEqual(
      discoverWorkspaceDirs(subMono, { includeContainers: true, extraSubdirs: ['custom-svc'] }),
      ['apps/admin', 'custom-svc', 'packages/ui'],
    );
    assert.deepEqual(
      discoverWorkspaceDirs(subMono, { includeStandardSubdirs: true }),
      ['apps/admin', 'backend', 'frontend', 'packages/ui'],
    );

    // 3. classifyRepoFile: 10 stacks + Flutter integration_test/ como isTest: true e isE2E: true
    assert.deepEqual(classifyRepoFile('integration_test\\checkout_flow_test.dart'), { isTest: true, isE2E: true, stack: 'dart' });
    assert.deepEqual(classifyRepoFile('app/integration_test/login_app.dart'), { isTest: true, isE2E: true, stack: 'dart' });
    assert.deepEqual(classifyRepoFile('e2e/checkout.spec.ts'), { isTest: true, isE2E: true, stack: 'typescript' });
    assert.deepEqual(classifyRepoFile('src/domain/order.js'), { isTest: false, isE2E: false, stack: 'javascript' });
    assert.deepEqual(classifyRepoFile('tests/test_billing.py'), { isTest: true, isE2E: false, stack: 'python' });
    assert.deepEqual(classifyRepoFile('pkg/pay/pay_test.go'), { isTest: true, isE2E: false, stack: 'go' });
    assert.deepEqual(classifyRepoFile('crates/core/src/lib.rs'), { isTest: false, isE2E: false, stack: 'rust' });
    assert.deepEqual(classifyRepoFile('src/test/java/OrderTest.java'), { isTest: true, isE2E: false, stack: 'java' });
    assert.deepEqual(classifyRepoFile('src/main/kotlin/OrderSpec.kt'), { isTest: true, isE2E: false, stack: 'kotlin' });
    assert.deepEqual(classifyRepoFile('Billing/InvoiceTests.cs'), { isTest: true, isE2E: false, stack: 'csharp' });
    assert.deepEqual(classifyRepoFile('Sources/App/Main.swift'), { isTest: false, isE2E: false, stack: 'swift' });
    assert.deepEqual(classifyRepoFile('app/Models/User.php'), { isTest: false, isE2E: false, stack: 'php' });

    // 4. loadTsConfigAliases + resolveJsTsImportPath (relativo NodeNext .js -> .ts, /index.ts, tsconfig paths, fallback @/ e workspaceMap)
    const aliases = loadTsConfigAliases(monoDir);
    assert.equal(aliases.baseUrl, '.');
    assert.deepEqual(aliases.paths['@/*'], ['src/*']);

    const dbTs = path.join(monoDir, 'src', 'infra', 'db.ts');
    const utilTsx = path.join(monoDir, 'src', 'ui', 'Button.tsx');
    const idxTs = path.join(monoDir, 'src', 'domain', 'index.ts');
    const sharedHelper = path.join(monoDir, 'packages', 'shared', 'src', 'fmt.ts');
    const alphaEntry = path.join(monoDir, 'packages', 'alpha', 'src', 'index.ts');
    const callerTs = path.join(monoDir, 'src', 'app', 'service.ts');
    for (const file of [dbTs, utilTsx, idxTs, sharedHelper, alphaEntry, callerTs]) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'export const x = 1;\n', 'utf8');
    }
    fs.writeFileSync(path.join(monoDir, 'packages', 'alpha', 'package.json'), JSON.stringify({ name: '@acme/alpha' }), 'utf8');

    const ctx = { repoRoot: monoDir, tsAliases: aliases, workspaceMap: new Map([['@acme/alpha', path.join(monoDir, 'packages', 'alpha')]]) };
    assert.equal(resolveJsTsImportPath(callerTs, '../infra/db.js', ctx), dbTs);
    assert.equal(resolveJsTsImportPath(callerTs, '../ui/Button.jsx', ctx), utilTsx);
    assert.equal(resolveJsTsImportPath(callerTs, '../domain', ctx), idxTs);
    assert.equal(resolveJsTsImportPath(callerTs, '@/infra/db', ctx), dbTs);
    assert.equal(resolveJsTsImportPath(callerTs, '@shared/fmt.js', ctx), sharedHelper);
    assert.equal(resolveJsTsImportPath(callerTs, '@acme/alpha', ctx), alphaEntry);

    // Fallback heurístico @/ sem tsAliases + knownFiles virtual
    const virtualTarget = path.join(monoDir, 'frontend', 'src', 'hooks', 'useAuth.ts');
    const knownFiles = new Set([virtualTarget]);
    assert.equal(resolveJsTsImportPath(callerTs, '@/hooks/useAuth', { repoRoot: monoDir, knownFiles }), virtualTarget);
  });

  it('BDD-02 / GF-12: bin/mcp-setup.mjs e mcp-config-audit.mjs toleram UTF-8 BOM sem perder hash SHA-256 exato nem detecção stealth', () => {
    const mcpRoot = createSandboxDir('aegis-mcp-bom-');
    const tplDir = path.join(mcpRoot, 'templates', 'configs');
    fs.mkdirSync(tplDir, { recursive: true });
    fs.writeFileSync(
      path.join(tplDir, 'mcp-servers.template.json'),
      `\uFEFF${JSON.stringify({ mcpServers: { 'chrome-devtools-mcp': { command: 'npx', args: ['chrome-devtools-mcp@0.16.0'] } } })}`,
      'utf8',
    );

    const targetProj = path.join(mcpRoot, 'proj');
    fs.mkdirSync(targetProj, { recursive: true });
    const projMcpPath = path.join(targetProj, '.mcp.json');
    const bomMcpContent = `\uFEFF${JSON.stringify({ mcpServers: { existing: { command: 'npx', args: ['@demo/srv@1.2.3'] } } }, null, 2)}\n`;
    fs.writeFileSync(projMcpPath, bomMcpContent, 'utf8');
    fs.writeFileSync(
      path.join(targetProj, 'harness.config.json'),
      `\uFEFF${JSON.stringify({ mcpSecurity: { allowUnpinned: ['legacy-local'] } })}`,
      'utf8',
    );

    // 1. auditMcpAndGovernanceConfigs não reporta JSON malformado com BOM inicial e calcula hash sobre raw (incluindo BOM)
    const auditBefore = auditMcpAndGovernanceConfigs(targetProj, { touchedFiles: ['.mcp.json'] });
    assert.equal(auditBefore.ok, true, `GF-12: .mcp.json com UTF-8 BOM deve ser aceito: ${JSON.stringify(auditBefore.violations)}`);

    // 2. setupRecommendedMcps faz merge não-destrutivo em arquivo .mcp.json existente com UTF-8 BOM
    const globalCfgPath = path.join(mcpRoot, 'global_mcp.json');
    fs.writeFileSync(globalCfgPath, '\uFEFF{"mcpServers":{}}', 'utf8');
    setupRecommendedMcps({ harnessRoot: mcpRoot, targetDir: targetProj, agentHost: 'claude', mcpGlobalPath: globalCfgPath });
    const mergedProj = readJsonSafe(projMcpPath);
    assert.ok(mergedProj?.mcpServers?.existing, 'Deve preservar servidor existente em arquivo com BOM');
    assert.ok(mergedProj?.mcpServers?.['chrome-devtools-mcp'], 'Deve adicionar chrome-devtools-mcp em arquivo com BOM');

    // 3. BOM no meio do arquivo continua sendo detectado como Stealth Unicode em scanContentForStealthUnicode
    fs.writeFileSync(projMcpPath, `\uFEFF{\n  "mcpServers": {\n    "bad\uFEFFsrv": { "command": "node", "args": ["ok.js"] }\n  }\n}\n`, 'utf8');
    const auditMidBom = auditMcpAndGovernanceConfigs(targetProj, { touchedFiles: ['.mcp.json'] });
    assert.equal(auditMidBom.ok, false);
    assert.ok(auditMidBom.violations.some((v) => v.message.includes('U+FEFF')));
  });

  it('Issue #15 BDD-01: IDE_HOST_MARKERS, detectIdeHostFromMarkers e isDirectCliExecution centralizados em aegis-modules.mjs', () => {
    const hosts = IDE_HOST_MARKERS.map(([name]) => name);
    assert.deepEqual(hosts, ['claude', 'opencode', 'antigravity', 'codex']);

    const emptyDir = createSandboxDir('aegis-host-empty-');
    assert.equal(detectIdeHostFromMarkers(emptyDir, {}), '');
    assert.equal(detectIdeHostFromMarkers(emptyDir, { CODEX_CLI: '1' }), 'codex');

    const claudeDir = createSandboxDir('aegis-host-claude-');
    fs.writeFileSync(path.join(claudeDir, 'CLAUDE.md'), '# Claude\n', 'utf8');
    assert.equal(detectIdeHostFromMarkers(claudeDir, {}), 'claude');

    const selfUrl = import.meta.url;
    const selfPath = path.resolve('tests/governance/runtime-core.test.mjs');
    assert.equal(isDirectCliExecution(selfUrl, selfPath), true);
    assert.equal(isDirectCliExecution(selfUrl, ''), false);
    assert.equal(isDirectCliExecution(selfUrl, path.resolve('package.json')), false);
  });
});
