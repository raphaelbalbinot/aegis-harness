import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  loadActivePlans,
  registerPlanScope,
  releasePlanScope,
  snapshotSliceBaseline,
  verifySliceWhitelist,
} from '../../templates/scripts/plan-collision.mjs';

const ORIGINAL_CWD = process.cwd();

function commitFile(repoDir, relFile, content) {
  const fullPath = path.join(repoDir, relFile);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, 'utf8');
  execFileSync('git', ['add', relFile], { cwd: repoDir, stdio: 'ignore', shell: false });
  execFileSync('git', ['commit', '-m', `chore: seed ${relFile}`], { cwd: repoDir, stdio: 'ignore', shell: false });
}

test('GF-01 / BDD-01 Sandbox: Plan Collision Slice Concurrency & Wave Isolation', async (t) => {
  const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-plan-sandbox-'));

  execFileSync('git', ['init'], { cwd: sandboxDir, stdio: 'ignore', shell: false });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: sandboxDir, stdio: 'ignore', shell: false });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: sandboxDir, stdio: 'ignore', shell: false });
  commitFile(sandboxDir, 'README.md', '# Sandbox\n');

  t.after(() => {
    process.chdir(ORIGINAL_CWD);
    if (fs.existsSync(sandboxDir)) {
      fs.rmSync(sandboxDir, { recursive: true, force: true });
    }
  });

  await t.test('BDD-01: aprova fatia limpa dentro da whitelist', () => {
    const sliceId = 'f1';
    const allowed = ['src/a.ts'];

    fs.mkdirSync(path.join(sandboxDir, 'src'), { recursive: true });
    snapshotSliceBaseline({ sliceId, allowedFiles: allowed, rootDir: sandboxDir });
    fs.writeFileSync(path.join(sandboxDir, 'src/a.ts'), 'export const a = 1;\n', 'utf8');

    const res = verifySliceWhitelist({ sliceId, allowedFiles: allowed, revertUnauthorized: false, rootDir: sandboxDir });
    assert.equal(res.ok, true);
    assert.deepEqual(res.unauthorizedFiles, []);
    fs.rmSync(path.join(sandboxDir, 'src/a.ts'), { force: true });
    releasePlanScope({ issue: 'cleanup-1', rootDir: sandboxDir });
  });

  await t.test('GF-01: restaura baseline dirty pré-existente e remove arquivo intruso', () => {
    const sliceId = 'f2';
    const allowed = ['src/allowed.ts'];
    const dirtyContent = 'wave 1 dirty content';
    fs.writeFileSync(path.join(sandboxDir, 'src/wave1-dirty.ts'), dirtyContent, 'utf8');

    snapshotSliceBaseline({ sliceId, allowedFiles: allowed, rootDir: sandboxDir });
    fs.writeFileSync(path.join(sandboxDir, 'src/wave1-dirty.ts'), 'corrupted by wave 2', 'utf8');
    fs.writeFileSync(path.join(sandboxDir, 'src/intruso.ts'), 'arquivo nao permitido', 'utf8');

    const res = verifySliceWhitelist({ sliceId, allowedFiles: allowed, revertUnauthorized: true, rootDir: sandboxDir });
    assert.equal(res.ok, false);
    assert.ok(res.unauthorizedFiles.includes('src/intruso.ts'));
    assert.ok(res.unauthorizedFiles.includes('src/wave1-dirty.ts'));
    assert.equal(fs.existsSync(path.join(sandboxDir, 'src/intruso.ts')), false);
    assert.equal(fs.readFileSync(path.join(sandboxDir, 'src/wave1-dirty.ts'), 'utf8'), dirtyContent);

    fs.rmSync(path.join(sandboxDir, 'src/wave1-dirty.ts'), { force: true });
    releasePlanScope({ issue: 'cleanup-2', rootDir: sandboxDir });
  });

  await t.test('BDD-01 / GF-01: F1 termina antes de F2 com --revert-unauthorized sem apagar F1 nem vazar onda futura de state.plans', () => {
    registerPlanScope({
      issue: '42',
      files: ['src/a.ts', 'src/b.ts', 'src/future-wave2.ts'],
      rootDir: sandboxDir,
    });

    snapshotSliceBaseline({ sliceId: 'F1', allowedFiles: ['src/a.ts'], rootDir: sandboxDir });
    snapshotSliceBaseline({ sliceId: 'F2', allowedFiles: ['src/b.ts'], rootDir: sandboxDir });

    fs.writeFileSync(path.join(sandboxDir, 'src/a.ts'), 'export const sliceA = "intact";\n', 'utf8');
    fs.writeFileSync(path.join(sandboxDir, 'src/b.ts'), 'export const sliceB = "intact";\n', 'utf8');
    fs.writeFileSync(path.join(sandboxDir, 'src/future-wave2.ts'), 'leaked future wave\n', 'utf8');

    const resF1 = verifySliceWhitelist({
      sliceId: 'F1',
      allowedFiles: ['src/a.ts'],
      revertUnauthorized: true,
      rootDir: sandboxDir,
    });
    assert.equal(resF1.ok, false, 'Arquivo de onda futura em state.plans não pode vazar para unionAllowed da Onda 1');
    assert.deepEqual(resF1.unauthorizedFiles, ['src/future-wave2.ts']);
    assert.equal(fs.existsSync(path.join(sandboxDir, 'src/future-wave2.ts')), false);
    assert.equal(fs.existsSync(path.join(sandboxDir, 'src/b.ts')), true, 'F1 não pode apagar trabalho paralelo ativo de F2');

    const midState = loadActivePlans(path.join(sandboxDir, '.git', 'active-plans.json'));
    assert.equal(midState.slices.F1.status, 'verified');
    assert.deepEqual(midState.slices.F1.baselineFiles, {});

    fs.writeFileSync(path.join(sandboxDir, 'src/c.ts'), 'intruder during F2\n', 'utf8');
    const resF2 = verifySliceWhitelist({
      sliceId: 'F2',
      allowedFiles: ['src/b.ts'],
      revertUnauthorized: true,
      rootDir: sandboxDir,
    });
    assert.equal(resF2.ok, false);
    assert.deepEqual(resF2.unauthorizedFiles, ['src/c.ts']);
    assert.equal(fs.existsSync(path.join(sandboxDir, 'src/c.ts')), false, 'Intruso src/c.ts deve ser revertido');
    assert.equal(fs.readFileSync(path.join(sandboxDir, 'src/a.ts'), 'utf8'), 'export const sliceA = "intact";\n');
    assert.equal(fs.readFileSync(path.join(sandboxDir, 'src/b.ts'), 'utf8'), 'export const sliceB = "intact";\n');
  });

  await t.test('GF-01: poda automaticamente fatias verificadas obsoletas ao mudar HEAD ou chamar release/register', () => {
    commitFile(sandboxDir, 'src/committed-wave1.ts', 'export const done = true;\n');
    snapshotSliceBaseline({ sliceId: 'W2_F1', allowedFiles: ['src/wave2-only.ts'], rootDir: sandboxDir });
    const afterHeadChange = loadActivePlans(path.join(sandboxDir, '.git', 'active-plans.json'));
    assert.equal(afterHeadChange.slices.F1, undefined, 'Fatias verificadas do HEAD anterior devem ser podadas');
    assert.equal(afterHeadChange.slices.F2, undefined);
    assert.equal(afterHeadChange.slices.W2_F1.status, 'active');

    verifySliceWhitelist({ sliceId: 'W2_F1', allowedFiles: ['src/wave2-only.ts'], revertUnauthorized: false, rootDir: sandboxDir });
    releasePlanScope({ issue: '42', rootDir: sandboxDir });
    const afterRelease = loadActivePlans(path.join(sandboxDir, '.git', 'active-plans.json'));
    assert.equal(afterRelease.plans['42'], undefined);
    assert.deepEqual(afterRelease.slices, {});
  });
});
