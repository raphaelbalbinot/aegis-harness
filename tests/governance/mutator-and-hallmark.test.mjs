// @ts-check
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  resolveMutatorWorktreeDir,
  runDifferentialMutationCheck,
} from '../../templates/scripts/aegis-diff-mutator.mjs';
import { checkHallmarkUiCompliance } from '../../templates/scripts/hallmark-ui-sensor.mjs';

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

function safeRemoveDir(dirPath) {
  if (!fs.existsSync(dirPath)) return;
  const linkPath = path.join(dirPath, 'node_modules');
  try {
    if (fs.lstatSync(linkPath).isSymbolicLink()) fs.unlinkSync(linkPath);
  } catch {
    // ignore missing link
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
      'bash -c "exit 0"',
    ];
    for (const badCmd of unsafeCommands) {
      fs.writeFileSync(path.join(repo, 'harness.config.json'), JSON.stringify({ mutationRunner: badCmd }), 'utf8');
      const res = runDifferentialMutationCheck({ repoRoot: repo });
      assert.equal(res.ok, false, `Deve bloquear comando inseguro: ${badCmd}`);
      assert.equal(res.violations.length, 1);
      assert.match(res.violations[0].message, /mutationRunner/i);
    }

    // Também suporta objeto { command: string } seguro
    fs.writeFileSync(
      path.join(repo, 'harness.config.json'),
      JSON.stringify({ mutationRunner: { command: 'node --test' } }),
      'utf8',
    );
    const safeRes = runDifferentialMutationCheck({ repoRoot: repo });
    assert.equal(safeRes.ok, true);
    assert.equal(safeRes.skipped, true);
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

describe('Sensor Reativo Hallmark UI (GF-07a / BDD-07 / BDD-07b)', () => {
  /** @type {string[]} */
  const tempDirs = [];

  after(() => {
    for (const dir of tempDirs) safeRemoveDir(dir);
  });

  it('bloqueia novos .css/.html sem carimbo com → Como corrigir: e aprova com carimbo /* Hallmark ... */', () => {
    const repo = createTempGitRepo('aegis-hallmark-stamp-');
    tempDirs.push(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# Demo\n', 'utf8');
    commitAll(repo, 'chore: init');

    fs.mkdirSync(path.join(repo, 'src', 'styles'), { recursive: true });
    const cssPath = path.join(repo, 'src', 'styles', 'landing.css');
    const htmlPath = path.join(repo, 'src', 'index.html');
    fs.writeFileSync(cssPath, 'body { background: #ffffff; color: #111; }\n', 'utf8');
    fs.writeFileSync(htmlPath, '<!doctype html><html><body><h1>Hello</h1></body></html>\n', 'utf8');

    const failRes = checkHallmarkUiCompliance(repo);
    assert.equal(failRes.ok, false);
    assert.equal(failRes.violations.length, 2);
    assert.match(failRes.violations[0].message, /→ Como corrigir:/);
    assert.match(failRes.violations[0].remediation, /\/hallmark/);

    fs.writeFileSync(cssPath, '/* Hallmark: editorial clean */\nbody { background: #faf9f6; color: #18181b; }\n', 'utf8');
    fs.writeFileSync(htmlPath, '<!-- Hallmark: editorial clean -->\n<!doctype html><html><body><h1>Hello</h1></body></html>\n', 'utf8');
    const passRes = checkHallmarkUiCompliance(repo);
    assert.equal(passRes.ok, true);
    assert.equal(passRes.violations.length, 0);
  });

  it('respeita DESIGN.md existente, pula CSS utilitário puro @tailwind e ignora .css pré-existente', () => {
    const repo = createTempGitRepo('aegis-hallmark-skip-');
    tempDirs.push(repo);
    fs.mkdirSync(path.join(repo, 'src', 'styles'), { recursive: true });
    const legacyCss = path.join(repo, 'src', 'styles', 'legacy.css');
    fs.writeFileSync(legacyCss, '.legacy { color: #333; }\n', 'utf8');
    commitAll(repo, 'feat: legacy css');

    // Edição em arquivo pré-existente (status M) não deve disparar falso positivo
    fs.writeFileSync(legacyCss, '.legacy { color: #222; }\n', 'utf8');
    const modifiedLegacyRes = checkHallmarkUiCompliance(repo);
    assert.equal(modifiedLegacyRes.ok, true);
    assert.equal(modifiedLegacyRes.skipped, true);

    // Novo arquivo CSS apenas com diretivas Tailwind utilitárias é pulado
    const tailwindCss = path.join(repo, 'src', 'styles', 'globals.css');
    fs.writeFileSync(tailwindCss, '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n', 'utf8');
    const twRes = checkHallmarkUiCompliance(repo);
    assert.equal(twRes.ok, true);
    assert.equal(twRes.violations.length, 0);

    // Novo CSS real sem carimbo passa automaticamente se DESIGN.md travar o design system
    fs.writeFileSync(path.join(repo, 'src', 'styles', 'custom.css'), '.card { padding: 16px; }\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'DESIGN.md'), '# Locked Design System\n', 'utf8');
    const designLockedRes = checkHallmarkUiCompliance(repo);
    assert.equal(designLockedRes.ok, true);
    assert.equal(designLockedRes.skipped, true);
  });

  it('executa sloplint.mjs quando instalado em .agents/skills/hallmark/scripts/ e reporta FAIL com → Como corrigir:', () => {
    const repo = createTempGitRepo('aegis-hallmark-sloplint-');
    tempDirs.push(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# Demo\n', 'utf8');
    commitAll(repo, 'chore: init');

    const sloplintDir = path.join(repo, '.agents', 'skills', 'hallmark', 'scripts');
    fs.mkdirSync(sloplintDir, { recursive: true });
    fs.writeFileSync(
      path.join(sloplintDir, 'sloplint.mjs'),
      'process.stdout.write("  FAIL contrast-floor :4 low contrast on hero | fix: darken ink\\n");\nprocess.exit(1);\n',
      'utf8',
    );
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'hero.css'), '/* Hallmark: editorial */\n.hero { color: #ccc; }\n', 'utf8');

    const lintRes = checkHallmarkUiCompliance(repo);
    assert.equal(lintRes.ok, false);
    assert.equal(lintRes.violations.length, 1);
    assert.equal(lintRes.violations[0].line, 4);
    assert.match(lintRes.violations[0].message, /FAIL contrast-floor/);
    assert.match(lintRes.violations[0].message, /→ Como corrigir:/);
  });
});
