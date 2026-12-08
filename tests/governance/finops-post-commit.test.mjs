import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { installGitPostCommitHook } from '../../bin/init-harness.mjs';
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

  it('installGitPostCommitHook instala novo hook e preserva hook customizado de terceiros no --upgrade (GF-07)', () => {
    const repo = createTempGitRepo('aegis-finops-hook-');
    createdDirs.push(repo);
    const hookPath = path.join(repo, '.git', 'hooks', 'post-commit');

    installGitPostCommitHook(repo, { force: false, upgrade: false });
    assert.ok(fs.existsSync(hookPath));
    assert.match(fs.readFileSync(hookPath, 'utf8'), /compare-roi\.mjs --post-commit --no-auto-sync/);

    fs.writeFileSync(hookPath, '#!/usr/bin/env sh\necho custom-user-hook\n', 'utf8');
    installGitPostCommitHook(repo, { force: false, upgrade: true });
    assert.match(fs.readFileSync(hookPath, 'utf8'), /custom-user-hook/);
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
