// @ts-check
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  classifyMutationTarget,
  isTestFileRelPath,
  resolveAutoMutationRunner,
  resolveMutatorWorktreeDir,
  runDifferentialMutationCheck,
  selectOperatorMutations,
} from '../../templates/scripts/aegis-diff-mutator.mjs';
import { syncDetectedStacksToConfig } from '../../templates/scripts/audit-verify.mjs';
import { checkUiDesignCompliance } from '../../templates/scripts/ui-design-sensor.mjs';

function initGitRepo(dir) {
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore', shell: false });
  execFileSync('git', ['config', 'user.email', 'aegis@example.com'], { cwd: dir, stdio: 'ignore', shell: false });
  execFileSync('git', ['config', 'user.name', 'Aegis Test'], { cwd: dir, stdio: 'ignore', shell: false });
}

function commitAll(dir, message) {
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore', shell: false });
  execFileSync('git', ['commit', '-m', message], { cwd: dir, stdio: 'ignore', shell: false });
}

function createTempGitRepo(prefix) {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  initGitRepo(repoDir);
  return repoDir;
}

function unlinkIfJunction(linkPath) {
  try {
    if (fs.lstatSync(linkPath).isSymbolicLink()) fs.unlinkSync(linkPath);
  } catch {
    // link inexistente
  }
}

function safeRemoveDir(dirPath) {
  if (!fs.existsSync(dirPath)) return;
  unlinkIfJunction(path.join(dirPath, 'node_modules'));
  for (const container of ['packages', 'apps']) {
    const absContainer = path.join(dirPath, container);
    if (!fs.existsSync(absContainer)) continue;
    for (const entry of fs.readdirSync(absContainer, { withFileTypes: true })) {
      if (entry.isDirectory()) unlinkIfJunction(path.join(absContainer, entry.name, 'node_modules'));
    }
  }
  fs.rmSync(dirPath, { recursive: true, force: true });
}

describe('Worktree Mutator Isolado (GF-03 / BDD-07 / BDD-07b)', () => {
  /** @type {string[]} */
  const tempDirs = [];
  const prevOffline = process.env.AEGIS_FINOPS_OFFLINE;

  before(() => {
    process.env.AEGIS_FINOPS_OFFLINE = '1';
  });

  after(() => {
    if (prevOffline === undefined) delete process.env.AEGIS_FINOPS_OFFLINE;
    else process.env.AEGIS_FINOPS_OFFLINE = prevOffline;
    for (const dir of tempDirs) {
      safeRemoveDir(resolveMutatorWorktreeDir(dir));
      safeRemoveDir(dir);
    }
  });

  it('isola mutações em os.tmpdir(), preserva mtime/conteúdo no working tree mesmo após falha e suporta testes untracked', () => {
    const repo = createTempGitRepo('aegis-wt-mutator-');
    tempDirs.push(repo);
    const wtDir = resolveMutatorWorktreeDir(repo);
    assert.ok(wtDir.startsWith(os.tmpdir()), 'Worktree deve residir em os.tmpdir() e nunca em .git/');

    fs.mkdirSync(path.join(repo, 'src', 'auth'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'node_modules', 'demo-pkg'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'node_modules', 'demo-pkg', 'index.mjs'), 'export const MIN_AGE = 18;\n', 'utf8');
    fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n', 'utf8');

    const guardFile = path.join(repo, 'src', 'auth', 'access-guard.mjs');
    fs.writeFileSync(guardFile, 'export function allow(age) {\n  return age >= 0;\n}\n', 'utf8');
    commitAll(repo, 'feat: base guard');

    // Modifica arquivo alvo e cria teste UNTRACKED (não commitado e não staged) que importa node_modules
    const updatedSource = 'import { MIN_AGE } from "../../node_modules/demo-pkg/index.mjs";\nexport function allow(age) {\n  return age >= MIN_AGE;\n}\n';
    fs.writeFileSync(guardFile, updatedSource, 'utf8');
    const fixedDate = new Date('2026-12-02T10:30:00.000Z');
    fs.utimesSync(guardFile, fixedDate, fixedDate);
    const shaBefore = crypto.createHash('sha256').update(fs.readFileSync(guardFile)).digest('hex');

    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    const untrackedTest = path.join(repo, 'tests', 'access-guard.test.mjs');
    fs.writeFileSync(
      untrackedTest,
      [
        'import assert from "node:assert/strict";',
        'import fs from "node:fs";',
        'import { it } from "node:test";',
        'import { allow } from "../src/auth/access-guard.mjs";',
        `const MAIN_FILE = ${JSON.stringify(guardFile)};`,
        `const EXPECTED_MAIN = ${JSON.stringify(updatedSource)};`,
        'it("verifica isolamento do main working tree e teste fraco", () => {',
        '  assert.equal(fs.readFileSync(MAIN_FILE, "utf8"), EXPECTED_MAIN, "Working tree principal não pode ser mutado!");',
        '  assert.equal(allow(25), true);',
        '});',
      ].join('\n'),
      'utf8',
    );

    const firstRes = runDifferentialMutationCheck({ repoRoot: repo });
    assert.equal(firstRes.ok, false, 'Teste fraco em arquivo de segurança deve falhar na mutação');
    assert.equal(firstRes.cached, false);
    assert.equal(firstRes.total, 1);

    const shaAfter = crypto.createHash('sha256').update(fs.readFileSync(guardFile)).digest('hex');
    assert.equal(shaAfter, shaBefore, 'Conteúdo no working tree principal deve permanecer intacto');
    assert.equal(Math.round(fs.statSync(guardFile).mtimeMs), fixedDate.getTime(), 'mtime do working tree principal não deve mudar');
    assert.equal(fs.existsSync(path.join(wtDir, 'node_modules')), false, 'Junction node_modules deve ser desvinculada no finally');
    assert.ok(fs.existsSync(path.join(repo, '.git', 'aegis-mutation-cache.json')), 'Deve gravar cache segregado em aegis-mutation-cache.json');
    assert.equal(fs.existsSync(path.join(repo, '.git', 'aegis-gate-cache.json')), false, 'Nunca deve escrever em aegis-gate-cache.json');

    // 2ª execução idêntica deve retornar cached: true (0ms)
    const secondRes = runDifferentialMutationCheck({ repoRoot: repo });
    assert.equal(secondRes.cached, true);
    assert.equal(secondRes.ok, false);
    assert.equal(secondRes.total, 1);

    // Fortalece o teste untracked -> invalida cache e aprova!
    fs.writeFileSync(
      untrackedTest,
      [
        'import assert from "node:assert/strict";',
        'import { it } from "node:test";',
        'import { allow } from "../src/auth/access-guard.mjs";',
        'it("mata mutante >= para >", () => {',
        '  assert.equal(allow(18), true);',
        '  assert.equal(allow(17), false);',
        '});',
      ].join('\n'),
      'utf8',
    );
    const thirdRes = runDifferentialMutationCheck({ repoRoot: repo });
    assert.equal(thirdRes.cached, false);
    assert.equal(thirdRes.ok, true);
    assert.equal(thirdRes.killed, 1);
  });

  it('rejeita metacaracteres CWE-78, flags de eval e binários fora da whitelist em mutationRunner', () => {
    const repo = createTempGitRepo('aegis-mutator-cwe78-');
    tempDirs.push(repo);
    const unsafeCommands = [
      'node --test; echo pwned',
      'node --test && calc',
      'node --test | cat',
      'node -e "process.exit(0)"',
      'node --eval=process.exit(0)',
      'node --print=1',
      'node --import=data:text/javascript,1',
      'python3 -c "import os"',
      '.venv/bin/python -c "import os"',
      '.venv/Scripts/python.exe -c "import os"',
      'bash -c "exit 0"',
    ];
    for (const badCmd of unsafeCommands) {
      fs.writeFileSync(path.join(repo, 'harness.config.json'), JSON.stringify({ mutationRunner: badCmd }), 'utf8');
      const res = runDifferentialMutationCheck({ repoRoot: repo });
      assert.equal(res.ok, false, `Deve bloquear comando inseguro: ${badCmd}`);
      assert.equal(res.violations.length, 1);
      assert.match(res.violations[0].message, /mutationRunner/i);
    }

    // GF-04: dotnet test -c Release (-c de Configuration) e objeto { command } são aceitos
    fs.writeFileSync(
      path.join(repo, 'harness.config.json'),
      JSON.stringify({ mutationRunner: 'dotnet test -c Release' }),
      'utf8',
    );
    assert.equal(runDifferentialMutationCheck({ repoRoot: repo }).ok, true);

    fs.writeFileSync(
      path.join(repo, 'harness.config.json'),
      JSON.stringify({ mutationRunner: { command: 'node --test' } }),
      'utf8',
    );
    const safeRes = runDifferentialMutationCheck({ repoRoot: repo });
    assert.equal(safeRes.ok, true);
    assert.equal(safeRes.skipped, true);
  });

  it('BDD-07 / GF-07: cobre as 10 stacks + .tsx/.jsx, tabelas de operadores por linguagem e pula UI visual pura', () => {
    assert.equal(classifyMutationTarget('frontend/components/Button.tsx').eligible, false, 'GF-07: UI visual pura deve ser pulada');
    assert.equal(classifyMutationTarget('src/ui/Card.jsx').eligible, false, 'GF-07: JSX visual puro deve ser pulado');
    assert.equal(classifyMutationTarget('src/auth/LoginGuard.tsx').eligible, true, 'GF-07: TSX de auth deve ser mutado');
    assert.equal(classifyMutationTarget('src/domain/Pricing.tsx').eligible, true, 'GF-07: TSX de domínio deve ser mutado');
    assert.equal(classifyMutationTarget('src/domain/Contest.java').eligible, true, 'Contest.java não é arquivo de teste');

    const tenStackSources = [
      'src/domain/calc.ts', 'src/auth/guard.py', 'src/domain/engine.go', 'src/auth/token.rs',
      'src/auth/TokenVerifier.java', 'src/auth/Guard.kt', 'src/domain/Pricing.cs',
      'src/domain/billing.dart', 'src/auth/SessionGuard.swift', 'src/domain/Pricing.php',
    ];
    for (const src of tenStackSources) {
      assert.equal(classifyMutationTarget(src).eligible, true, `Deve habilitar mutação para ${src}`);
    }

    const tenStackTests = [
      'src/auth/LoginGuard.test.tsx', 'src/auth/test_guard.py', 'src/domain/engine_test.go',
      'tests/token_integration.rs', 'src/auth/TokenVerifierTest.java', 'src/auth/TokenVerifierTests.java',
      'src/auth/GuardTest.kt', 'src/domain/PricingTests.cs', 'test/billing_test.dart',
      'Tests/SessionGuardTests.swift', 'tests/PricingTest.php',
    ];
    for (const testRel of tenStackTests) {
      assert.equal(isTestFileRelPath(testRel), true, `Deve reconhecer teste ${testRel}`);
      assert.equal(classifyMutationTarget(testRel).eligible, false, `Nunca deve mutar arquivo de teste ${testRel}`);
    }

    const pyOps = selectOperatorMutations('src/auth/guard.py');
    assert.ok(pyOps.some(([orig, mut]) => orig === ' and ' && mut === ' or '), 'Python deve mutar " and " -> " or "');
    assert.ok(!pyOps.some(([orig]) => orig === '==='), 'Python não possui ===');

    const jsOps = selectOperatorMutations('src/auth/LoginGuard.tsx');
    const strictIdx = jsOps.findIndex(([orig]) => orig === '===');
    const looseIdx = jsOps.findIndex(([orig]) => orig === '==');
    assert.ok(strictIdx >= 0 && strictIdx < looseIdx, 'JS/TS/PHP deve testar === antes de ==');

    const rsOps = selectOperatorMutations('src/auth/token.rs');
    assert.ok(rsOps.some(([orig, mut]) => orig === '==' && mut === '!='), 'Rust deve mutar == -> !=');
    assert.ok(!rsOps.some(([orig]) => orig === '==='), 'Rust não possui ===');

    const emptyRepo = createTempGitRepo('aegis-runners-10stacks-');
    tempDirs.push(emptyRepo);
    assert.equal(resolveAutoMutationRunner(emptyRepo, 'src/auth/guard_test.go').bin, 'go');
    assert.equal(resolveAutoMutationRunner(emptyRepo, 'tests/auth_flow.rs').bin, 'cargo');
    assert.equal(resolveAutoMutationRunner(emptyRepo, 'tests/PricingTests.cs').bin, 'dotnet');
    assert.equal(resolveAutoMutationRunner(emptyRepo, 'src/test/AuthTest.kt').bin, 'gradle');
    assert.equal(resolveAutoMutationRunner(emptyRepo, 'test/calc_test.dart').bin, 'dart');
    assert.equal(resolveAutoMutationRunner(emptyRepo, 'Tests/AuthTests.swift').bin, 'swift');
    assert.equal(resolveAutoMutationRunner(emptyRepo, 'tests/AuthTest.php').bin, 'phpunit');
    fs.writeFileSync(path.join(emptyRepo, 'pom.xml'), '<project/>\n', 'utf8');
    assert.equal(resolveAutoMutationRunner(emptyRepo, 'src/test/AuthTest.java').bin, 'mvn');
    fs.writeFileSync(path.join(emptyRepo, 'pubspec.yaml'), 'name: ui\nflutter:\n  uses-material-design: true\n', 'utf8');
    assert.equal(resolveAutoMutationRunner(emptyRepo, 'test/widget_test.dart').bin, 'flutter');
  });

  it('BDD-07: vincula junctions packages/*/node_modules no worktree e muta === sem colidir com ==', () => {
    const repo = createTempGitRepo('aegis-wt-ws-nm-');
    tempDirs.push(repo);
    const wtDir = resolveMutatorWorktreeDir(repo);
    const pkgDir = path.join(repo, 'packages', 'auth-core');
    fs.mkdirSync(path.join(pkgDir, 'src', 'auth'), { recursive: true });
    fs.mkdirSync(path.join(pkgDir, 'tests'), { recursive: true });
    fs.mkdirSync(path.join(pkgDir, 'node_modules', 'role-const'), { recursive: true });
    fs.writeFileSync(path.join(pkgDir, 'node_modules', 'role-const', 'index.mjs'), 'export const ADMIN_ROLE = "admin";\n', 'utf8');
    fs.writeFileSync(path.join(repo, '.gitignore'), '**/node_modules/\n', 'utf8');

    const guardPath = path.join(pkgDir, 'src', 'auth', 'role-guard.mjs');
    fs.writeFileSync(guardPath, 'export function isAdmin(role) {\n  return Boolean(role);\n}\n', 'utf8');
    commitAll(repo, 'feat: init workspace');

    fs.writeFileSync(
      guardPath,
      'import { ADMIN_ROLE } from "../../node_modules/role-const/index.mjs";\nexport function isAdmin(role) {\n  return role === ADMIN_ROLE;\n}\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(pkgDir, 'tests', 'role-guard.test.mjs'),
      [
        'import assert from "node:assert/strict";',
        'import { it } from "node:test";',
        'import { isAdmin } from "../src/auth/role-guard.mjs";',
        'it("valida igualdade estrita", () => {',
        '  assert.equal(isAdmin("admin"), true);',
        '  assert.equal(isAdmin("guest"), false);',
        '});',
      ].join('\n'),
      'utf8',
    );

    const res = runDifferentialMutationCheck({ repoRoot: repo });
    assert.equal(res.ok, true);
    assert.equal(res.killed, 1);
    assert.equal(fs.existsSync(path.join(wtDir, 'packages', 'auth-core', 'node_modules')), false, 'Junction de workspace deve ser limpa no finally');
    assert.equal(fs.existsSync(path.join(pkgDir, 'node_modules', 'role-const', 'index.mjs')), true, 'node_modules real do pacote deve permanecer intacto');
  });

  it('BDD-07b: syncDetectedStacksToConfig descobre packages/*, apps/* e workspaces de forma aditiva e idempotente', () => {
    const monoRepo = createTempGitRepo('aegis-autosync-ws-');
    tempDirs.push(monoRepo);
    const cfgPath = path.join(monoRepo, 'harness.config.json');
    fs.writeFileSync(cfgPath, JSON.stringify({ gates: [{ name: 'Root Tests', command: 'npm test' }] }), 'utf8');
    fs.writeFileSync(path.join(monoRepo, 'package.json'), JSON.stringify({ private: true, workspaces: ['services/*'] }), 'utf8');

    fs.mkdirSync(path.join(monoRepo, 'packages', 'web-portal'), { recursive: true });
    fs.writeFileSync(path.join(monoRepo, 'packages', 'web-portal', 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' } }), 'utf8');
    fs.mkdirSync(path.join(monoRepo, 'apps', 'ml-engine'), { recursive: true });
    fs.writeFileSync(path.join(monoRepo, 'apps', 'ml-engine', 'pyproject.toml'), '[project]\nname = "ml"\n', 'utf8');
    fs.mkdirSync(path.join(monoRepo, 'services', 'ledger-net'), { recursive: true });
    fs.writeFileSync(path.join(monoRepo, 'services', 'ledger-net', 'Ledger.csproj'), '<Project/>\n', 'utf8');

    const firstAdded = syncDetectedStacksToConfig(monoRepo, cfgPath);
    const addedCmds = firstAdded.map((g) => g.command);
    assert.ok(addedCmds.includes('npm --prefix packages/web-portal test'));
    assert.ok(addedCmds.includes('pytest apps/ml-engine'));
    assert.ok(addedCmds.includes('dotnet test services/ledger-net'));

    const secondAdded = syncDetectedStacksToConfig(monoRepo, cfgPath);
    assert.equal(secondAdded.length, 0, 'Segunda sincronização deve ser 100% idempotente');
  });

  it('não aplica hardcode interno Aegis (watermark.mjs fora de domínio/segurança é ignorado)', () => {
    const repo = createTempGitRepo('aegis-mutator-nohardcode-');
    tempDirs.push(repo);
    fs.mkdirSync(path.join(repo, 'src', 'utils'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'utils', 'watermark.mjs'), 'export const ok = (n) => n >= 1;\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'tests', 'watermark.test.mjs'), 'import assert from "node:assert/strict";\nimport { it } from "node:test";\nit("ok", () => assert.equal(1, 1));\n', 'utf8');
    commitAll(repo, 'feat: util watermark');

    fs.writeFileSync(path.join(repo, 'src', 'utils', 'watermark.mjs'), 'export const ok = (n) => n >= 10;\n', 'utf8');
    const res = runDifferentialMutationCheck({ repoRoot: repo });
    assert.equal(res.skipped, true, 'watermark.mjs genérico não deve mais ser hardcoded em CORE_DOMAIN_RE');
  });
});

describe('Sensor Reativo UI Design (ui-design-sensor.mjs / GF-03 / GF-04)', () => {
  /** @type {string[]} */
  const tempDirs = [];

  after(() => {
    for (const dir of tempDirs) safeRemoveDir(dir);
  });

  it('reprova transition: all, 100vw, animation sem prefers-reduced-motion e outline: none sem :focus-visible com → Como corrigir:', () => {
    const repo = createTempGitRepo('aegis-ui-sensor-fail-');
    tempDirs.push(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# Demo\n', 'utf8');
    commitAll(repo, 'chore: init');

    fs.mkdirSync(path.join(repo, 'src', 'styles'), { recursive: true });
    const cssPath = path.join(repo, 'src', 'styles', 'landing.css');
    fs.writeFileSync(
      cssPath,
      [
        '.hero { width: 100vw; transition: all 200ms ease; }',
        '.pulse { animation: fade 1s ease; }',
        'button:focus { outline: none; }',
      ].join('\n') + '\n',
      'utf8',
    );

    const htmlPath = path.join(repo, 'src', 'index.html');
    fs.writeFileSync(
      htmlPath,
      [
        '<!doctype html>',
        '<html>',
        '<head>',
        '<style>',
        '.card { transition: all 150ms ease; }',
        '</style>',
        '</head>',
        '<body><h1>Hello</h1></body>',
        '</html>',
      ].join('\n') + '\n',
      'utf8',
    );

    const failRes = checkUiDesignCompliance(repo);
    assert.equal(failRes.ok, false);
    assert.equal(failRes.skipped, false);
    const cssViolations = failRes.violations.filter((v) => v.file === 'src/styles/landing.css');
    const htmlViolations = failRes.violations.filter((v) => v.file === 'src/index.html');
    assert.equal(cssViolations.length, 4);
    assert.ok(htmlViolations.some((v) => v.line === 5 && /transition: all/.test(v.message)), 'Deve reportar linha exata do <style> via baseLine');
    const messages = failRes.violations.map((v) => v.message).join('\n');
    assert.match(messages, /transition: all/);
    assert.match(messages, /100vw/);
    assert.match(messages, /prefers-reduced-motion/);
    assert.match(messages, /:focus-visible/);
    for (const v of failRes.violations) {
      assert.match(v.message, /→ Como corrigir:/);
      assert.match(v.remediation, /gemini-frontend-design/);
    }
  });

  it('aprova CSS limpo, HTML sem <style>, Tailwind puro e repo com DESIGN.md sem exigir carimbo Hallmark', () => {
    const repo = createTempGitRepo('aegis-ui-sensor-pass-');
    tempDirs.push(repo);
    fs.mkdirSync(path.join(repo, 'src', 'styles'), { recursive: true });
    const legacyCss = path.join(repo, 'src', 'styles', 'legacy.css');
    fs.writeFileSync(legacyCss, '.legacy { transition: all 150ms ease; }\n', 'utf8');
    commitAll(repo, 'feat: legacy css');

    // Edição em arquivo pré-existente (status M) não deve disparar falso positivo
    fs.writeFileSync(legacyCss, '.legacy { transition: all 200ms ease; }\n', 'utf8');
    const modifiedLegacyRes = checkUiDesignCompliance(repo);
    assert.equal(modifiedLegacyRes.ok, true);
    assert.equal(modifiedLegacyRes.skipped, true);

    // Novo CSS limpo + HTML sem <style> + Tailwind puro passam sem carimbo Hallmark
    fs.writeFileSync(
      path.join(repo, 'src', 'styles', 'clean.css'),
      [
        'body { background: #faf9f6; color: #18181b; }',
        '.btn { transition: transform 200ms ease; }',
        '.btn:focus-visible { outline: 2px solid #18181b; }',
        '@media (prefers-reduced-motion: reduce) { .btn { transition: none; } }',
      ].join('\n') + '\n',
      'utf8',
    );
    fs.writeFileSync(path.join(repo, 'src', 'index.html'), '<!doctype html><html><body><h1>Hello</h1></body></html>\n', 'utf8');
    fs.writeFileSync(
      path.join(repo, 'src', 'styles', 'globals.css'),
      '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n',
      'utf8',
    );
    const cleanRes = checkUiDesignCompliance(repo);
    assert.equal(cleanRes.ok, true);
    assert.equal(cleanRes.violations.length, 0);

    // Novo CSS com violação passa automaticamente se DESIGN.md travar o design system
    fs.writeFileSync(path.join(repo, 'src', 'styles', 'custom.css'), '.card { width: 100vw; }\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'DESIGN.md'), '# Locked Design System\n', 'utf8');
    const designLockedRes = checkUiDesignCompliance(repo);
    assert.equal(designLockedRes.ok, true);
    assert.equal(designLockedRes.skipped, true);
  });

  it('aprova CSS utilitário Tailwind puro (@tailwind / @import "tailwindcss") com 0 violações', () => {
    const repo = createTempGitRepo('aegis-ui-sensor-tailwind-');
    tempDirs.push(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# Demo\n', 'utf8');
    commitAll(repo, 'chore: init');

    fs.mkdirSync(path.join(repo, 'src', 'styles'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'src', 'styles', 'tailwind.css'),
      '@import "tailwindcss";\n@tailwind utilities;\n',
      'utf8',
    );

    const twRes = checkUiDesignCompliance(repo);
    assert.equal(twRes.ok, true);
    assert.equal(twRes.violations.length, 0);
  });

  it('ignora entradas NUL de 2 caminhos em git mv (rename R) sem falso positivo em CSS legado renomeado', () => {
    const repo = createTempGitRepo('aegis-ui-sensor-rename-');
    tempDirs.push(repo);
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'A legacy.css'), '.btn { width: 100vw; }\n', 'utf8');
    commitAll(repo, 'feat: legacy css with A prefix');

    execFileSync('git', ['mv', 'src/A legacy.css', 'src/renamed.css'], { cwd: repo, stdio: 'ignore', shell: false });
    const renameRes = checkUiDesignCompliance(repo);
    assert.equal(renameRes.ok, true);
    assert.equal(renameRes.skipped, true, 'Rename R não deve tratar origPath ou destino legado como novo arquivo A/??');
  });

  it('audit-verify.mjs executa ui-design-sensor sempre (sem flag) e mantém livingDocs como opt-in em harness.config.json', () => {
    const repo = createTempGitRepo('aegis-optin-verify-');
    tempDirs.push(repo);
    const auditScript = path.resolve(process.cwd(), 'templates', 'scripts', 'audit-verify.mjs');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'ok.mjs'), 'export const ok = 1;\n', 'utf8');
    commitAll(repo, 'chore: init');

    // Novo CSS com violação + cabeçalho cronológico em docs/PRD.md
    const cssPath = path.join(repo, 'src', 'landing.css');
    fs.writeFileSync(cssPath, '.hero { transition: all 200ms ease; }\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'docs', 'PRD.md'), '# PRD\n## Atualização 2026-12-10\n', 'utf8');
    const baseCfg = { gates: [{ name: 'Noop', command: 'node --version' }] };

    // 1. Sem modules -> ui-design-sensor roda sempre e bloqueia CSS inválido
    fs.writeFileSync(path.join(repo, 'harness.config.json'), JSON.stringify(baseCfg), 'utf8');
    let uiBlocked = false;
    try {
      execFileSync(process.execPath, [auditScript, '--root', repo, '--no-cache'], { cwd: repo, stdio: 'pipe', encoding: 'utf8', shell: false });
    } catch (err) {
      uiBlocked = true;
      assert.match(String(err.stderr ?? ''), /ui_design_failed/);
    }
    assert.equal(uiBlocked, true, 'audit-verify deve bloquear CSS inválido via ui-design-sensor sempre ativo');

    // 2. Com CSS limpo e sem modules.livingDocs -> audit-verify aprova
    fs.writeFileSync(cssPath, 'body { color: #111; }\n', 'utf8');
    execFileSync(process.execPath, [auditScript, '--root', repo, '--no-cache'], { cwd: repo, stdio: 'pipe', shell: false });

    // 3. Com livingDocs: true -> audit-verify executa checkLivingDocsHealth e bloqueia Anti-Tripona
    fs.writeFileSync(path.join(repo, 'harness.config.json'), JSON.stringify({ ...baseCfg, modules: { livingDocs: true } }), 'utf8');
    let livingDocsBlocked = false;
    try {
      execFileSync(process.execPath, [auditScript, '--root', repo, '--no-cache'], { cwd: repo, stdio: 'pipe', encoding: 'utf8', shell: false });
    } catch (err) {
      livingDocsBlocked = true;
      assert.match(String(err.stderr ?? ''), /living_docs_failed/);
    }
    assert.equal(livingDocsBlocked, true, 'audit-verify deve bloquear quando modules.livingDocs = true');
  });
});
