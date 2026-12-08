import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { copyTemplateScripts, installGitPostCommitHook, installGitPreCommitHook } from '../../bin/init-harness.mjs';
import { recordGateStamp } from '../../templates/scripts/aegis-hook-guard.mjs';
import { recordBlastRadiusStamp } from '../../templates/scripts/blast-radius.mjs';
import { amendFinOpsHistoryDoc, recordFinOpsHistory } from '../../templates/scripts/compare-roi.mjs';
import {
  discoverProjectConversations,
  loadFinOpsWatermarkState,
  resolveHeadCommitInfo,
  runPostCommitFinOpsRecorder,
} from '../../templates/scripts/finops-watermark.mjs';

const TEMPLATE_HISTORY_DOC = `# FinOps History\n\n<!-- FINOPS-HISTORY:ROWS -->\n| Data | Cenário | Entrega | Chamadas | Subagentes | Input Novo | Cache Hit % | Output | Custo Real (US$) | Defeitos | Tempo (s) | Desvios (%) | Testes |\n| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |\n`;

function createTempGitRepo(prefix, { ignoreHistory = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'aegis-test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Aegis Test'], { cwd: dir, stdio: 'ignore' });
  if (ignoreHistory) fs.writeFileSync(path.join(dir, '.gitignore'), 'docs/FINOPS_HISTORY.md\nscratch/\n', 'utf8');
  else fs.writeFileSync(path.join(dir, '.gitignore'), 'scratch/\n', 'utf8');
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs', 'FINOPS_HISTORY.md'), TEMPLATE_HISTORY_DOC, 'utf8');
  fs.writeFileSync(path.join(dir, 'README.md'), '# test\n', 'utf8');
  execFileSync('git', ['add', '.gitignore', 'README.md'], { cwd: dir, stdio: 'ignore' });
  if (!ignoreHistory) execFileSync('git', ['add', 'docs/FINOPS_HISTORY.md'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'chore: init repo'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

function makeCommit(repoDir, { fileName, content, message }) {
  fs.writeFileSync(path.join(repoDir, fileName), content, 'utf8');
  execFileSync('git', ['add', '--', fileName], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', message], { cwd: repoDir, stdio: 'ignore' });
}

function writeTranscript(brainDir, convId, steps) {
  const logsDir = path.join(brainDir, convId, '.system_generated', 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  fs.writeFileSync(path.join(logsDir, 'transcript.jsonl'), `${steps.map((s) => JSON.stringify(s)).join('\n')}\n`, 'utf8');
}

function modelStep(stepIndex, createdAt, { model = 'gemini-4-neon-medium', input = 100000, cache = 0, output = 10000, content = '' } = {}) {
  return { step_index: stepIndex, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: createdAt, model, input_tokens: input, cache_read_tokens: cache, output_tokens: output, content };
}

describe('FinOps Post-Commit Watermark Auto-Recorder (GF-01..GF-08)', () => {
  const createdDirs = [];
  const prevOffline = process.env.AEGIS_FINOPS_OFFLINE;

  before(() => {
    process.env.AEGIS_FINOPS_OFFLINE = '1';
  });

  after(() => {
    if (prevOffline === undefined) delete process.env.AEGIS_FINOPS_OFFLINE;
    else process.env.AEGIS_FINOPS_OFFLINE = prevOffline;
    for (const dir of createdDirs) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('1 conversa -> 2 commits sequenciais contabiliza apenas o delta (zero contagem dupla)', async () => {
    const repo = createTempGitRepo('aegis-finops-delta-');
    const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-brain-delta-'));
    createdDirs.push(repo, brainDir);

    const t1 = new Date(Date.now() + 2000).toISOString();
    const t2 = new Date(Date.now() + 12000).toISOString();
    const convId = 'conv-single-1';
    writeTranscript(brainDir, convId, [
      { step_index: 0, type: 'USER_INPUT', created_at: t1, content: `Workspace: ${repo}` },
      modelStep(1, t1, { input: 100000, output: 10000 }),
      modelStep(2, t2, { input: 100000, output: 10000 }),
    ]);

    makeCommit(repo, { fileName: 'a.txt', content: 'v1', message: 'feat: commit C1' });
    const res1 = await runPostCommitFinOpsRecorder({ repoRoot: repo, brainDir, noAutoSync: true, recordFn: recordFinOpsHistory });
    assert.equal(res1.skipped, false);
    assert.equal(res1.metrics.calls, 2);
    assert.equal(res1.metrics.inputTokens, 200000);

    const t3 = new Date(Date.now() + 22000).toISOString();
    writeTranscript(brainDir, convId, [
      { step_index: 0, type: 'USER_INPUT', created_at: t1, content: `Workspace: ${repo}` },
      modelStep(1, t1, { input: 100000, output: 10000 }),
      modelStep(2, t2, { input: 100000, output: 10000 }),
      modelStep(3, t3, { input: 50000, output: 5000 }),
    ]);

    makeCommit(repo, { fileName: 'b.txt', content: 'v2', message: 'feat: commit C2' });
    const res2 = await runPostCommitFinOpsRecorder({ repoRoot: repo, brainDir, noAutoSync: true, recordFn: recordFinOpsHistory });
    assert.equal(res2.skipped, false);
    assert.equal(res2.metrics.calls, 1);
    assert.equal(res2.metrics.inputTokens, 50000);

    const state = loadFinOpsWatermarkState(path.join(repo, '.git', 'aegis-finops-pending.json')).state;
    assert.equal(state.watermarks[convId].lastStepIndex, 3);
  });

  it('2 conversas do mesmo projeto -> 1 commit agrega ambas e ignora conversa de outro projeto (GF-04)', async () => {
    const repo = createTempGitRepo('aegis-finops-multi-');
    const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-brain-multi-'));
    createdDirs.push(repo, brainDir);

    const nowIso = new Date(Date.now() + 2000).toISOString();
    writeTranscript(brainDir, 'conv-proj-A', [
      { step_index: 0, type: 'USER_INPUT', created_at: nowIso, content: `Root: ${repo}` },
      modelStep(1, nowIso, { input: 40000, output: 4000 }),
    ]);
    writeTranscript(brainDir, 'conv-proj-B', [
      { step_index: 0, type: 'USER_INPUT', created_at: nowIso, content: `Root: ${repo}\\src\\index.js` },
      modelStep(1, nowIso, { input: 60000, output: 6000 }),
    ]);
    writeTranscript(brainDir, 'conv-other-v2', [
      { step_index: 0, type: 'USER_INPUT', created_at: nowIso, content: `Root: ${repo}-v2\\src\\index.js` },
      modelStep(1, nowIso, { input: 999999, output: 99999 }),
    ]);

    makeCommit(repo, { fileName: 'feature.txt', content: 'ok', message: 'feat: aggregated multi-conv' });
    const discovered = discoverProjectConversations({ brainDir, repoRoot: repo, cutoffMs: 0 });
    assert.deepEqual(discovered.sort(), ['conv-proj-A', 'conv-proj-B']);

    const res = await runPostCommitFinOpsRecorder({ repoRoot: repo, brainDir, noAutoSync: true, recordFn: recordFinOpsHistory });
    assert.equal(res.skipped, false);
    assert.equal(res.metrics.calls, 2);
    assert.equal(res.metrics.inputTokens, 100000);
  });

  it('Subagente filho contínuo pós-commit é acompanhado sem contagem dupla e reset de /compact é suportado (GF-03/GF-05)', async () => {
    const repo = createTempGitRepo('aegis-finops-sub-');
    const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-brain-sub-'));
    createdDirs.push(repo, brainDir);

    const childId = '11111111-2222-3333-4444-555555555555';
    const t1 = new Date(Date.now() + 2000).toISOString();
    writeTranscript(brainDir, 'conv-parent', [
      { step_index: 0, type: 'USER_INPUT', created_at: t1, content: `Repo: ${repo}` },
      { ...modelStep(1, t1, { input: 20000, output: 2000 }), tool_calls: [{ name: 'invoke_subagent', result: `{"conversationId":"${childId}"}` }] },
    ]);
    writeTranscript(brainDir, childId, [
      modelStep(0, t1, { input: 10000, output: 1000 }),
    ]);

    makeCommit(repo, { fileName: 's1.txt', content: '1', message: 'feat: with subagent C1' });
    const r1 = await runPostCommitFinOpsRecorder({ repoRoot: repo, brainDir, noAutoSync: true, recordFn: recordFinOpsHistory });
    assert.equal(r1.metrics.calls, 2);
    assert.equal(r1.metrics.subagents, 1);

    const t2 = new Date(Date.now() + 5000).toISOString();
    writeTranscript(brainDir, childId, [
      modelStep(0, t1, { input: 10000, output: 1000 }),
      modelStep(1, t2, { input: 15000, output: 1500 }),
    ]);
    makeCommit(repo, { fileName: 's2.txt', content: '2', message: 'feat: subagent continued C2' });
    const r2 = await runPostCommitFinOpsRecorder({ repoRoot: repo, brainDir, noAutoSync: true, recordFn: recordFinOpsHistory });
    assert.equal(r2.skipped, false);
    assert.equal(r2.metrics.calls, 1);
    assert.equal(r2.metrics.inputTokens, 15000);

    // Simula /compact reiniciando step_index do pai para 0
    writeTranscript(brainDir, 'conv-parent', [
      modelStep(0, new Date(Date.now() + 8000).toISOString(), { input: 12000, output: 1200, content: `Repo: ${repo}` }),
    ]);
    makeCommit(repo, { fileName: 's3.txt', content: '3', message: 'feat: after compact C3' });
    const r3 = await runPostCommitFinOpsRecorder({ repoRoot: repo, brainDir, noAutoSync: true, recordFn: recordFinOpsHistory });
    assert.equal(r3.skipped, false);
    assert.equal(r3.metrics.calls, 1);
    assert.equal(r3.metrics.inputTokens, 12000);
  });

  it('Commit sem delta não polui histórico; idempotência e AEGIS_POST_COMMIT_ACTIVE bloqueiam loop (GF-01)', async () => {
    const repo = createTempGitRepo('aegis-finops-guard-');
    const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-brain-guard-'));
    createdDirs.push(repo, brainDir);

    makeCommit(repo, { fileName: 'human.txt', content: 'manual', message: 'chore: human only commit' });
    const noDelta = await runPostCommitFinOpsRecorder({ repoRoot: repo, brainDir, noAutoSync: true, recordFn: recordFinOpsHistory });
    assert.equal(noDelta.skipped, true);
    assert.equal(noDelta.reason, 'no-delta-steps');

    const dup = await runPostCommitFinOpsRecorder({ repoRoot: repo, brainDir, noAutoSync: true, recordFn: recordFinOpsHistory });
    assert.equal(dup.skipped, true);
    assert.equal(dup.reason, 'already-recorded');

    process.env.AEGIS_POST_COMMIT_ACTIVE = '1';
    try {
      const guarded = await runPostCommitFinOpsRecorder({ repoRoot: repo, brainDir, noAutoSync: true, recordFn: recordFinOpsHistory });
      assert.equal(guarded.skipped, true);
      assert.equal(guarded.reason, 'reentrant-guard');
    } finally {
      delete process.env.AEGIS_POST_COMMIT_ACTIVE;
    }
  });

  it('Amend condicional pula quando docs/FINOPS_HISTORY.md está no .gitignore e faz amend + grava H2 quando rastreado (GF-01)', async () => {
    const ignoredRepo = createTempGitRepo('aegis-finops-ign-', { ignoreHistory: true });
    const trackedRepo = createTempGitRepo('aegis-finops-trk-', { ignoreHistory: false });
    const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-brain-amend-'));
    createdDirs.push(ignoredRepo, trackedRepo, brainDir);

    const t1 = new Date(Date.now() + 2000).toISOString();
    writeTranscript(brainDir, 'conv-ign', [modelStep(0, t1, { input: 30000, output: 3000, content: ignoredRepo })]);
    makeCommit(ignoredRepo, { fileName: 'x.txt', content: '1', message: 'feat: ignored history' });
    const resIgn = await runPostCommitFinOpsRecorder({ repoRoot: ignoredRepo, brainDir, noAutoSync: true, amend: true, recordFn: recordFinOpsHistory, amendFn: amendFinOpsHistoryDoc });
    assert.equal(resIgn.skipped, false);
    assert.equal(resIgn.amended, false);

    writeTranscript(brainDir, 'conv-trk', [modelStep(0, t1, { input: 30000, output: 3000, content: trackedRepo })]);
    makeCommit(trackedRepo, { fileName: 'y.txt', content: '1', message: 'feat: tracked history' });
    const hashBefore = resolveHeadCommitInfo(trackedRepo).hash;
    const resTrk = await runPostCommitFinOpsRecorder({ repoRoot: trackedRepo, brainDir, noAutoSync: true, amend: true, recordFn: recordFinOpsHistory, amendFn: amendFinOpsHistoryDoc });
    assert.equal(resTrk.skipped, false);
    assert.equal(resTrk.amended, true);
    const hashAfter = resolveHeadCommitInfo(trackedRepo).hash;
    assert.notEqual(hashAfter, hashBefore);
    assert.equal(resTrk.commitHash, hashAfter);
    const saved = loadFinOpsWatermarkState(path.join(trackedRepo, '.git', 'aegis-finops-pending.json')).state;
    assert.ok(saved.recordedCommits.includes(hashBefore));
    assert.ok(saved.recordedCommits.includes(hashAfter));
  });

  it('installGitPostCommitHook instala hook JSONL-only (sem --amend), resolve .agents/scripts -> .agent/scripts -> scripts -> templates/scripts, atualiza legado no --upgrade e preserva customizado (GF-07/BDD-04)', () => {
    const repo = createTempGitRepo('aegis-finops-hook-');
    createdDirs.push(repo);
    const hookPath = path.join(repo, '.git', 'hooks', 'post-commit');

    installGitPostCommitHook(repo, { force: false, upgrade: false });
    assert.ok(fs.existsSync(hookPath));
    const initialHook = fs.readFileSync(hookPath, 'utf8');
    assert.match(initialHook, /\.agents\/scripts\/compare-roi\.mjs --post-commit --no-auto-sync/);
    assert.match(initialHook, /\.agent\/scripts\/compare-roi\.mjs --post-commit --no-auto-sync/);
    assert.match(initialHook, /scripts\/compare-roi\.mjs --post-commit --no-auto-sync/);
    assert.match(initialHook, /templates\/scripts\/compare-roi\.mjs --post-commit --no-auto-sync/);
    assert.doesNotMatch(initialHook, /--amend/, 'Hook post-commit v2.2 não pode usar --amend');

    fs.writeFileSync(hookPath, '#!/usr/bin/env sh\nnode scripts/compare-roi.mjs --post-commit --amend --no-auto-sync || true\n', 'utf8');
    installGitPostCommitHook(repo, { force: false, upgrade: true });
    const upgradedHook = fs.readFileSync(hookPath, 'utf8');
    assert.match(upgradedHook, /\.agents\/scripts\/compare-roi\.mjs --post-commit --no-auto-sync/);
    assert.doesNotMatch(upgradedHook, /--amend/, 'Upgrade deve remover --amend do post-commit legado');

    fs.writeFileSync(hookPath, '#!/usr/bin/env sh\necho custom-user-hook\n', 'utf8');
    installGitPostCommitHook(repo, { force: false, upgrade: true });
    assert.match(fs.readFileSync(hookPath, 'utf8'), /custom-user-hook/);
  });

  it('Hook post-commit real grava JSONL-only em scratch/finops_history.jsonl sem --amend, preservando HEAD e árvore limpa (BDD-04)', () => {
    const repo = createTempGitRepo('aegis-finops-e2e-');
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-home-e2e-'));
    createdDirs.push(repo, fakeHome);

    const configsDir = path.join(repo, 'configs');
    fs.mkdirSync(configsDir, { recursive: true });
    const repoRootSrc = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..');
    copyTemplateScripts(repo, { force: true, withFinops: true });
    fs.copyFileSync(path.join(repoRootSrc, 'templates', 'configs', 'finops-pricing.json'), path.join(configsDir, 'finops-pricing.json'));
    execFileSync('git', ['add', '.agents/scripts', 'configs'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'chore: install finops scripts'], { cwd: repo, stdio: 'ignore' });

    installGitPostCommitHook(repo, { force: true });
    const fakeBrainDir = path.join(fakeHome, '.gemini', 'antigravity', 'brain');
    const canonicalRepo = fs.realpathSync.native(repo);
    const t1 = new Date(Date.now() + 2000).toISOString();
    writeTranscript(fakeBrainDir, 'conv-e2e-hook', [
      { step_index: 0, type: 'USER_INPUT', created_at: t1, content: `Repo: ${canonicalRepo}` },
      modelStep(1, t1, { input: 45000, output: 4500 }),
    ]);

    fs.writeFileSync(path.join(repo, 'feature.txt'), 'deliverable\n', 'utf8');
    execFileSync('git', ['add', 'feature.txt'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'feat: e2e jsonl only'], {
      cwd: repo,
      stdio: 'ignore',
      env: { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome, AEGIS_FINOPS_BRAIN_DIR: fakeBrainDir, AEGIS_FINOPS_OFFLINE: '1' },
    });

    const porcelain = execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' }).trim();
    assert.equal(porcelain, '');
    const committedFiles = execFileSync('git', ['show', '--name-only', '--pretty='], { cwd: repo, encoding: 'utf8' }).trim().split(/\r?\n/);
    assert.ok(committedFiles.includes('feature.txt'));
    assert.equal(committedFiles.includes('docs/FINOPS_HISTORY.md'), false, 'post-commit não deve fazer --amend de docs/FINOPS_HISTORY.md');

    const jsonlPath = path.join(repo, 'scratch', 'finops_history.jsonl');
    assert.ok(fs.existsSync(jsonlPath), 'scratch/finops_history.jsonl deve ser gravado pelo post-commit');
    const jsonlRows = fs.readFileSync(jsonlPath, 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line));
    assert.equal(jsonlRows.length, 1);
    assert.equal(jsonlRows[0].label, 'feat: e2e jsonl only');

    const saved = loadFinOpsWatermarkState(path.join(repo, '.git', 'aegis-finops-pending.json')).state;
    assert.equal(saved.recordedCommits.length, 1, 'Sem --amend, apenas 1 SHA é registrado');
    assert.equal(saved.lastCommitHash, resolveHeadCommitInfo(repo).hash);
  });

  it('E2E aegis-commit.mjs com pre-commit ativo (aegis-hook-guard.mjs) aprova linha FinOps aditiva em 1 único commit sem --amend (GF-01/BDD-04)', () => {
    const repo = createTempGitRepo('aegis-commit-precommit-');
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-home-commit-'));
    createdDirs.push(repo, fakeHome);

    const configsDir = path.join(repo, 'configs');
    fs.mkdirSync(configsDir, { recursive: true });
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    const repoRootSrc = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..');
    copyTemplateScripts(repo, { force: true, withFinops: true });
    fs.copyFileSync(path.join(repoRootSrc, 'templates', 'configs', 'finops-pricing.json'), path.join(configsDir, 'finops-pricing.json'));
    fs.writeFileSync(path.join(repo, 'src', 'feature.mjs'), 'export const value = 1;\n', 'utf8');
    execFileSync('git', ['add', '.agents/scripts', 'configs', 'src/feature.mjs'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'chore: setup finops + feature'], { cwd: repo, stdio: 'ignore' });

    installGitPreCommitHook(repo, { force: true });
    installGitPostCommitHook(repo, { force: true });

    fs.writeFileSync(path.join(repo, 'src', 'feature.mjs'), 'export const value = 2;\n', 'utf8');
    recordBlastRadiusStamp(repo, { ceremonyTier: 'XS_EXPRESS', planGoldfishRequired: false, codeGoldfishRequired: true, evaluatedFiles: ['src/feature.mjs'] });
    recordGateStamp(repo, 'planValidatedAt');
    recordGateStamp(repo, 'auditVerifyPassedAt');
    recordGateStamp(repo, 'reviewDossierGeneratedAt');
    recordGateStamp(repo, 'goldfishApprovedAt');

    const fakeBrainDir = path.join(fakeHome, '.gemini', 'antigravity', 'brain');
    const canonicalRepo = fs.realpathSync.native(repo);
    const t1 = new Date(Date.now() + 2000).toISOString();
    writeTranscript(fakeBrainDir, 'conv-aegis-commit-e2e', [
      { step_index: 0, type: 'USER_INPUT', created_at: t1, content: `Repo: ${canonicalRepo}` },
      modelStep(1, t1, { input: 50000, output: 5000 }),
    ]);

    const commitsBefore = Number(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim());
    const out = execFileSync(
      process.execPath,
      [path.join(repo, '.agents', 'scripts', 'aegis-commit.mjs'), '-m', 'feat: single commit finops (#99)', '--no-auto-sync', '--', 'src/feature.mjs'],
      {
        cwd: repo,
        encoding: 'utf8',
        shell: false,
        env: { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome, AEGIS_FINOPS_BRAIN_DIR: fakeBrainDir, AEGIS_FINOPS_OFFLINE: '1' },
      },
    );
    assert.match(out, /concluído/i);

    const commitsAfter = Number(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim());
    assert.equal(commitsAfter, commitsBefore + 1, 'Deve concluir em exatamente 1 único commit sem --amend');
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' }).trim(), '');

    const committedFiles = execFileSync('git', ['show', '--name-only', '--pretty='], { cwd: repo, encoding: 'utf8' }).trim().split(/\r?\n/);
    assert.ok(committedFiles.includes('src/feature.mjs'));
    assert.ok(committedFiles.includes('docs/FINOPS_HISTORY.md'), 'Linha aditiva FinOps deve entrar no mesmo commit único');

    const docRows = fs.readFileSync(path.join(repo, 'docs', 'FINOPS_HISTORY.md'), 'utf8')
      .split(/\r?\n/)
      .filter((line) => line.includes('feat: single commit finops (#99)'));
    assert.equal(docRows.length, 1);

    const saved = loadFinOpsWatermarkState(path.join(repo, '.git', 'aegis-finops-pending.json')).state;
    assert.equal(saved.recordedCommits.length, 1);
    assert.equal(saved.lastCommitHash, resolveHeadCommitInfo(repo).hash);
  });

  it('Falha no git commit --amend faz rollback do index e preserva watermark (GF-01/BDD-02)', async () => {
    const repo = createTempGitRepo('aegis-finops-rollback-');
    const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-brain-rollback-'));
    createdDirs.push(repo, brainDir);

    const t1 = new Date(Date.now() + 2000).toISOString();
    writeTranscript(brainDir, 'conv-rb', [modelStep(0, t1, { input: 25000, output: 2500, content: repo })]);
    makeCommit(repo, { fileName: 'rb.txt', content: 'v1', message: 'feat: amend fail rollback' });
    const hashBefore = resolveHeadCommitInfo(repo).hash;

    execFileSync('git', ['config', 'commit.gpgsign', 'true'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'gpg.program', 'false'], { cwd: repo, stdio: 'ignore' });

    const res = await runPostCommitFinOpsRecorder({
      repoRoot: repo, brainDir, noAutoSync: true, amend: true, recordFn: recordFinOpsHistory, amendFn: amendFinOpsHistoryDoc,
    });
    assert.equal(res.skipped, false);
    assert.equal(res.amended, false);
    assert.ok(Boolean(res.amendError));
    assert.equal(res.commitHash, hashBefore);

    const staged = execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: repo, encoding: 'utf8' }).trim();
    assert.equal(staged, '');
    const saved = loadFinOpsWatermarkState(path.join(repo, '.git', 'aegis-finops-pending.json')).state;
    assert.equal(saved.lastCommitHash, hashBefore);
    assert.ok(saved.recordedCommits.includes(hashBefore));
  });

  it('Opt-out AEGIS_FINOPS_NO_AMEND=1, MERGE_HEAD ativo e docs/FINOPS_HISTORY.md sujo pulam amend com segurança (GF-02/BDD-03)', async () => {
    const repo = createTempGitRepo('aegis-finops-guards-');
    const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-brain-guards-'));
    createdDirs.push(repo, brainDir);

    let amendCalls = 0;
    const spyAmend = () => { amendCalls += 1; };

    const t1 = new Date(Date.now() + 2000).toISOString();
    writeTranscript(brainDir, 'conv-g1', [modelStep(0, t1, { input: 10000, output: 1000, content: repo })]);
    makeCommit(repo, { fileName: 'g1.txt', content: '1', message: 'feat: opt-out env' });
    process.env.AEGIS_FINOPS_NO_AMEND = '1';
    try {
      const r1 = await runPostCommitFinOpsRecorder({ repoRoot: repo, brainDir, noAutoSync: true, amend: true, recordFn: recordFinOpsHistory, amendFn: spyAmend });
      assert.equal(r1.amended, false);
      assert.equal(amendCalls, 0);
    } finally {
      delete process.env.AEGIS_FINOPS_NO_AMEND;
    }

    const t2 = new Date(Date.now() + 5000).toISOString();
    writeTranscript(brainDir, 'conv-g2', [modelStep(0, t2, { input: 10000, output: 1000, content: repo })]);
    execFileSync('git', ['checkout', '--', 'docs/FINOPS_HISTORY.md'], { cwd: repo, stdio: 'ignore' });
    makeCommit(repo, { fileName: 'g2.txt', content: '2', message: 'feat: merge active' });
    const mergeHeadPath = path.join(repo, '.git', 'MERGE_HEAD');
    fs.writeFileSync(mergeHeadPath, `${resolveHeadCommitInfo(repo).hash}\n`, 'utf8');
    try {
      const r2 = await runPostCommitFinOpsRecorder({ repoRoot: repo, brainDir, noAutoSync: true, amend: true, recordFn: recordFinOpsHistory, amendFn: spyAmend });
      assert.equal(r2.amended, false);
      assert.equal(amendCalls, 0);
    } finally {
      fs.rmSync(mergeHeadPath, { force: true });
    }

    const t3 = new Date(Date.now() + 8000).toISOString();
    writeTranscript(brainDir, 'conv-g3', [modelStep(0, t3, { input: 10000, output: 1000, content: repo })]);
    execFileSync('git', ['checkout', '--', 'docs/FINOPS_HISTORY.md'], { cwd: repo, stdio: 'ignore' });
    makeCommit(repo, { fileName: 'g3.txt', content: '3', message: 'feat: pre-dirty history doc' });
    fs.appendFileSync(path.join(repo, 'docs', 'FINOPS_HISTORY.md'), '\n<!-- manual unstaged note -->\n', 'utf8');
    const r3 = await runPostCommitFinOpsRecorder({ repoRoot: repo, brainDir, noAutoSync: true, amend: true, recordFn: recordFinOpsHistory, amendFn: spyAmend });
    assert.equal(r3.amended, false);
    assert.equal(amendCalls, 0);
  });

  it('loadFinOpsWatermarkState rejeita chaves de Prototype Pollution (__proto__, constructor) (GF-08)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-proto-'));
    createdDirs.push(tmpDir);
    const statePath = path.join(tmpDir, 'finops_pending.json');
    fs.writeFileSync(statePath, '{"schemaVersion":1,"watermarks":{"__proto__":{"lastStepIndex":99},"constructor":{"lastStepIndex":5},"valid-id":{"lastStepIndex":7}}}', 'utf8');
    const { state } = loadFinOpsWatermarkState(statePath);
    assert.equal(Object.prototype.hasOwnProperty.call(state.watermarks, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(state.watermarks, 'constructor'), false);
    assert.equal(state.watermarks['valid-id'].lastStepIndex, 7);
  });
});
