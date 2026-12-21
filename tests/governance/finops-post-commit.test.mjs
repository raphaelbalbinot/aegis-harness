import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { copyTemplateScripts, installGitPostCommitHook, installGitPreCommitHook } from '../../bin/init-harness.mjs';
import { runAegisCommit } from '../../templates/scripts/aegis-commit.mjs';
import { recordGateStamp } from '../../templates/scripts/aegis-hook-guard.mjs';
import { recordBlastRadiusStamp } from '../../templates/scripts/blast-radius.mjs';
import * as compareRoiModule from '../../templates/scripts/compare-roi.mjs';
import { parseCliArguments, recordFinOpsHistory } from '../../templates/scripts/compare-roi.mjs';
import { computeIssueFinOpsMarkdown } from '../../templates/scripts/aegis-finops-telemetry.mjs';
import { loadPricingCatalog } from '../../templates/scripts/finops-pricing-engine.mjs';
import * as watermarkModule from '../../templates/scripts/finops-watermark.mjs';
import {
  discoverProjectConversations,
  loadFinOpsWatermarkState,
  recordFinOpsHistory as watermarkRecordFinOpsHistory,
  recordPreCommitFinOpsDelta,
  resolveHeadCommitInfo,
  runPostCommitFinOpsRecorder,
} from '../../templates/scripts/finops-watermark.mjs';
import { createGitSeedFactory, removeTempDirSafe } from './helpers/git-seed.mjs';

const REPO_ROOT_SRC = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..');
const TEMPLATE_HISTORY_DOC = `# FinOps History\n\n<!-- FINOPS-HISTORY:ROWS -->\n| Data | Cenário | Entrega | Chamadas | Subagentes | Input Novo | Cache Hit % | Output | Custo Real (US$) | Defeitos | Tempo (s) | Desvios (%) | Testes |\n| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |\n`;

const trackedRepoSeed = createGitSeedFactory({
  prefix: 'aegis-finops-seed-tracked-',
  files: { '.gitignore': 'scratch/\n', 'docs/FINOPS_HISTORY.md': TEMPLATE_HISTORY_DOC, 'README.md': '# test\n' },
});
const ignoredRepoSeed = createGitSeedFactory({
  prefix: 'aegis-finops-seed-ignored-',
  files: { '.gitignore': 'docs/FINOPS_HISTORY.md\nscratch/\n', 'README.md': '# test\n' },
  untrackedFiles: { 'docs/FINOPS_HISTORY.md': TEMPLATE_HISTORY_DOC },
});

function createTempGitRepo(prefix, { ignoreHistory = false } = {}) {
  return (ignoreHistory ? ignoredRepoSeed : trackedRepoSeed).clone(prefix);
}

function installRepoFinOpsBundle(repo) {
  const configsDir = path.join(repo, 'configs');
  fs.mkdirSync(configsDir, { recursive: true });
  copyTemplateScripts(repo, { force: true, withFinops: true });
  const targetScriptsDir = path.join(repo, '.agents', 'scripts');
  fs.mkdirSync(targetScriptsDir, { recursive: true });
  fs.copyFileSync(
    path.join(REPO_ROOT_SRC, 'templates', 'scripts', 'finops-ide-adapters.mjs'),
    path.join(targetScriptsDir, 'finops-ide-adapters.mjs'),
  );
  fs.copyFileSync(
    path.join(REPO_ROOT_SRC, 'templates', 'configs', 'finops-pricing.json'),
    path.join(configsDir, 'finops-pricing.json'),
  );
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

describe('FinOps Post-Commit Watermark Auto-Recorder & Zero-Amend Integrity (GF-01..GF-10, BDD-04)', () => {
  const createdDirs = [];
  const prevOffline = process.env.AEGIS_FINOPS_OFFLINE;

  before(() => {
    process.env.AEGIS_FINOPS_OFFLINE = '1';
  });

  after(() => {
    if (prevOffline === undefined) delete process.env.AEGIS_FINOPS_OFFLINE;
    else process.env.AEGIS_FINOPS_OFFLINE = prevOffline;
    trackedRepoSeed.cleanup();
    ignoredRepoSeed.cleanup();
    for (const dir of createdDirs) removeTempDirSafe(dir);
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

    writeTranscript(brainDir, 'conv-parent', [
      modelStep(0, new Date(Date.now() + 8000).toISOString(), { input: 12000, output: 1200, content: `Repo: ${repo}` }),
    ]);
    makeCommit(repo, { fileName: 's3.txt', content: '3', message: 'feat: after compact C3' });
    const r3 = await runPostCommitFinOpsRecorder({ repoRoot: repo, brainDir, noAutoSync: true, recordFn: recordFinOpsHistory });
    assert.equal(r3.skipped, false);
    assert.equal(r3.metrics.calls, 1);
    assert.equal(r3.metrics.inputTokens, 12000);

    // Regressão: subagentes descobertos em depth: 0 (filho antes do pai, pai -> builder -> goldfish, e filho sem delta ignorado)
    const builderId = '00000000-1111-2222-3333-444444444444';
    const goldfishId = 'ffffffff-eeee-dddd-cccc-bbbbbbbbbbbb';
    const idleChildId = '99999999-8888-7777-6666-555555555555';
    const t4 = new Date(Date.now() + 12000).toISOString();
    writeTranscript(brainDir, 'conv-parent-depth0', [
      { step_index: 0, type: 'USER_INPUT', created_at: t4, content: `Repo: ${repo}` },
      { ...modelStep(1, t4, { input: 5000, output: 500 }), tool_calls: [{ name: 'invoke_subagent', result: `{"conversationId":"${builderId}"}` }, { name: 'invoke_subagent', result: `{"conversationId":"${idleChildId}"}` }] },
    ]);
    writeTranscript(brainDir, builderId, [
      { step_index: 0, type: 'USER_INPUT', created_at: t4, content: `Repo: ${repo}` },
      { ...modelStep(1, t4, { input: 7000, output: 700 }), tool_calls: [{ name: 'invoke_subagent', result: `{"conversationId":"${goldfishId}"}` }] },
    ]);
    writeTranscript(brainDir, goldfishId, [
      { step_index: 0, type: 'USER_INPUT', created_at: t4, content: `Repo: ${repo}` },
      modelStep(1, t4, { input: 3000, output: 300 }),
    ]);
    writeTranscript(brainDir, idleChildId, []);

    makeCommit(repo, { fileName: 's4.txt', content: '4', message: 'feat: depth0 nested subagents C4' });
    const r4 = await runPostCommitFinOpsRecorder({ repoRoot: repo, brainDir, noAutoSync: true, recordFn: recordFinOpsHistory });
    assert.equal(r4.skipped, false);
    assert.equal(r4.metrics.calls, 3);
    assert.equal(r4.metrics.subagents, 2);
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

  it('Zero --amend: exports zumbis removidos e post-commit jamais reescreve HEAD ou altera docs/FINOPS_HISTORY.md (BDD-04)', async () => {
    assert.equal('amendFinOpsHistoryDoc' in compareRoiModule, false);
    assert.equal('isSafeToAmend' in watermarkModule, false);
    assert.equal('amend' in parseCliArguments(['--post-commit', '--amend']), false);

    const trackedRepo = createTempGitRepo('aegis-finops-zero-amend-', { ignoreHistory: false });
    const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-brain-zero-amend-'));
    createdDirs.push(trackedRepo, brainDir);

    const t1 = new Date(Date.now() + 2000).toISOString();
    writeTranscript(brainDir, 'conv-trk-zero', [modelStep(0, t1, { input: 30000, output: 3000, content: trackedRepo })]);
    makeCommit(trackedRepo, { fileName: 'y.txt', content: '1', message: 'feat: immutable sha commit' });
    const hashBefore = resolveHeadCommitInfo(trackedRepo).hash;
    const docBefore = fs.readFileSync(path.join(trackedRepo, 'docs', 'FINOPS_HISTORY.md'), 'utf8');

    const res = await runPostCommitFinOpsRecorder({ repoRoot: trackedRepo, brainDir, noAutoSync: true, recordFn: recordFinOpsHistory });
    assert.equal(res.skipped, false);
    assert.equal(res.amended, false);
    assert.equal(resolveHeadCommitInfo(trackedRepo).hash, hashBefore);
    assert.equal(fs.readFileSync(path.join(trackedRepo, 'docs', 'FINOPS_HISTORY.md'), 'utf8'), docBefore);
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: trackedRepo, encoding: 'utf8' }).trim(), '');

    const saved = loadFinOpsWatermarkState(path.join(trackedRepo, '.git', 'aegis-finops-pending.json')).state;
    assert.deepEqual(saved.recordedCommits, [hashBefore]);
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
    assert.doesNotMatch(initialHook, /--amend/, 'Hook post-commit v2.3 não pode usar --amend');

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

    installRepoFinOpsBundle(repo);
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
    const hookEnv = {
      ...process.env,
      ...(process.platform === 'win32' ? {} : { HOME: fakeHome }),
      AEGIS_FINOPS_BRAIN_DIR: fakeBrainDir,
      AEGIS_FINOPS_CLAUDE_DIR: path.join(fakeHome, '.claude'),
      AEGIS_FINOPS_CODEX_DIR: path.join(fakeHome, '.codex'),
      AEGIS_FINOPS_OPENCODE_DIR: path.join(fakeHome, '.local', 'share', 'opencode'),
      AEGIS_FINOPS_OFFLINE: '1',
    };
    const commitRun = spawnSync('git', ['commit', '-m', 'feat: e2e jsonl only'], {
      cwd: repo,
      encoding: 'utf8',
      shell: false,
      env: hookEnv,
    });
    assert.equal(commitRun.status, 0, `git commit falhou: ${commitRun.stderr}`);
    if (process.platform === 'win32' && /fatal error - add_item/i.test(commitRun.stderr ?? '')) {
      // Issue #3 (bug MinGit MSYS2 sh.exe errno 1 em mount_info::add_item sob carga paralela no Windows): re-executa o hook real instalado
      const hookPath = path.join(repo, '.git', 'hooks', 'post-commit');
      const gitExecPath = execFileSync('git', ['--exec-path'], { cwd: repo, encoding: 'utf8', shell: false }).trim();
      const gitShCandidate = path.resolve(gitExecPath, '..', '..', '..', 'usr', 'bin', 'sh.exe');
      const shBin = fs.existsSync(gitShCandidate) ? gitShCandidate : 'sh';
      const pauseBuf = new Int32Array(new SharedArrayBuffer(4));
      for (let attempt = 0; attempt < 4 && !fs.existsSync(path.join(repo, 'scratch', 'finops_history.jsonl')); attempt += 1) {
        Atomics.wait(pauseBuf, 0, 0, 200 * (attempt + 1));
        spawnSync(shBin, [hookPath], { cwd: repo, encoding: 'utf8', shell: false, env: hookEnv });
      }
    }

    const porcelain = execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' }).trim();
    assert.equal(porcelain, '');
    const committedFiles = execFileSync('git', ['show', '--name-only', '--pretty='], { cwd: repo, encoding: 'utf8' }).trim().split(/\r?\n/);
    assert.ok(committedFiles.includes('feature.txt'));
    assert.equal(committedFiles.includes('docs/FINOPS_HISTORY.md'), false, 'post-commit não deve fazer --amend de docs/FINOPS_HISTORY.md');

    const jsonlPath = path.join(repo, 'scratch', 'finops_history.jsonl');
    const pendingPath = path.join(repo, '.git', 'aegis-finops-pending.json');
    const pendingRaw = fs.existsSync(pendingPath) ? fs.readFileSync(pendingPath, 'utf8') : 'NONE';
    const prevCommitIso = execFileSync('git', ['log', '-1', '--format=%cI', 'HEAD~1'], { cwd: repo, encoding: 'utf8' }).trim();
    assert.ok(
      fs.existsSync(jsonlPath),
      `scratch/finops_history.jsonl deve ser gravado pelo post-commit (t1=${t1}, prevCommit=${prevCommitIso}, stdout=${JSON.stringify(commitRun.stdout)}, stderr=${JSON.stringify(commitRun.stderr)}, pending=${pendingRaw})`,
    );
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

    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    installRepoFinOpsBundle(repo);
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

  it('aegis-commit.mjs preserva integridade de commit único imutável em 2 entregas sequenciais sem duplicar linhas (BDD-04, GF-10)', async () => {
    const repo = createTempGitRepo('aegis-commit-seq-');
    const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-brain-seq-'));
    createdDirs.push(repo, brainDir);

    const canonicalRepo = fs.realpathSync.native(repo);
    const t1 = new Date(Date.now() + 2000).toISOString();
    writeTranscript(brainDir, 'conv-seq-commit', [
      { step_index: 0, type: 'USER_INPUT', created_at: t1, content: `Repo: ${canonicalRepo}` },
      modelStep(1, t1, { input: 30000, output: 3000 }),
    ]);

    fs.writeFileSync(path.join(repo, 'step1.txt'), 'one\n', 'utf8');
    const c1 = await runAegisCommit({ repoRoot: repo, message: 'feat: sequential C1', files: ['step1.txt'], brainDir, noAutoSync: true });
    assert.equal(c1.committed, true);
    assert.equal(c1.finops.amended, false);

    const t2 = new Date(Date.now() + 6000).toISOString();
    writeTranscript(brainDir, 'conv-seq-commit', [
      { step_index: 0, type: 'USER_INPUT', created_at: t1, content: `Repo: ${canonicalRepo}` },
      modelStep(1, t1, { input: 30000, output: 3000 }),
      modelStep(2, t2, { input: 20000, output: 2000 }),
    ]);
    fs.writeFileSync(path.join(repo, 'step2.txt'), 'two\n', 'utf8');
    const c2 = await runAegisCommit({ repoRoot: repo, message: 'feat: sequential C2', files: ['step2.txt'], brainDir, noAutoSync: true });
    assert.equal(c2.committed, true);
    assert.notEqual(c2.commitHash, c1.commitHash);
    assert.equal(c2.finops.metrics.calls, 1);

    const totalCommits = Number(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim());
    assert.equal(totalCommits, 3);
    const jsonlRows = fs.readFileSync(path.join(repo, 'scratch', 'finops_history.jsonl'), 'utf8').trim().split(/\r?\n/);
    assert.equal(jsonlRows.length, 2);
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

  it('discoverProjectConversations isola sessões cross-repo quando outro repositório domina o transcript', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-cross-repo-finops-'));
    const repoA = path.join(tmpRoot, 'repo-owner');
    const repoB = path.join(tmpRoot, 'repo-target');
    const brainDir = path.join(tmpRoot, 'brain');
    createdDirs.push(tmpRoot);
    fs.mkdirSync(path.join(repoA, '.git'), { recursive: true });
    fs.mkdirSync(path.join(repoB, '.git'), { recursive: true });
    const convA = path.join(brainDir, 'conv-owner', '.system_generated', 'logs');
    const convB = path.join(brainDir, 'conv-target', '.system_generated', 'logs');
    fs.mkdirSync(convA, { recursive: true });
    fs.mkdirSync(convB, { recursive: true });

    const normA = repoA.replace(/\\/g, '/');
    const normB = repoB.replace(/\\/g, '/');
    // Conversa aberta no repoA (5 referências) que apenas rodou um comando mencionando repoB (1 referência)
    fs.writeFileSync(
      path.join(convA, 'transcript.jsonl'),
      [
        JSON.stringify({ step_index: 1, content: `Editing ${normA}/src/a.ts ${normA}/src/b.ts ${normA}/src/c.ts ${normA}/src/d.ts ${normA}/src/e.ts` }),
        JSON.stringify({ step_index: 2, content: `npx aegis --upgrade --target ${normB}` }),
      ].join('\n'),
      'utf8',
    );
    // Conversa própria do repoB
    fs.writeFileSync(
      path.join(convB, 'transcript.jsonl'),
      JSON.stringify({ step_index: 1, content: `Editing ${normB}/src/index.ts` }),
      'utf8',
    );

    const forB = discoverProjectConversations({ brainDir, repoRoot: repoB, cutoffMs: 0, knownIds: [] });
    assert.deepEqual(forB.map((c) => c.conversationId ?? c.id ?? c), ['conv-target'], 'Sessão dominada por repoA não pode vazar custos para repoB');
    const forA = discoverProjectConversations({ brainDir, repoRoot: repoA, cutoffMs: 0, knownIds: [] });
    assert.deepEqual(forA.map((c) => c.conversationId ?? c.id ?? c), ['conv-owner'], 'Sessão dominada por repoA deve permanecer atribuída a repoA');
  });

  it('BDD-03 + GF-04: recordFinOpsHistory unificado em finops-watermark.mjs (re-exportado em compare-roi.mjs) suporta passive (13 cols com deviationsPct/testsCount), ab (7/10 cols), sanitização e options.recordFn opcional', async () => {
    assert.equal(typeof watermarkRecordFinOpsHistory, 'function');
    assert.equal(watermarkRecordFinOpsHistory, recordFinOpsHistory, 'compare-roi.mjs deve re-exportar a mesma referência canônica');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-unified-ledger-'));
    createdDirs.push(tmpDir);
    const passiveDoc = path.join(tmpDir, 'PASSIVE.md');
    const abLegacyDoc = path.join(tmpDir, 'AB_LEGACY.md');
    const abEnrichedDoc = path.join(tmpDir, 'AB_ENRICHED.md');
    const jsonlPath = path.join(tmpDir, 'scratch', 'finops_history.jsonl');
    fs.writeFileSync(passiveDoc, TEMPLATE_HISTORY_DOC, 'utf8');
    fs.writeFileSync(abLegacyDoc, '| 1 | 2 | 3 | 4 | 5 | 6 | 7 |\n| :--- | :---: | :--- | :---: | :---: | :---: | :---: |\n<!-- FINOPS-AB:ROWS -->\n', 'utf8');
    fs.writeFileSync(abEnrichedDoc, '| 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |\n| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |\n<!-- FINOPS-AB:ROWS -->\n', 'utf8');

    const sampleAegis = { calls: 3, subagents: 1, inputTokens: 12000, cacheReadTokens: 38000, outputTokens: 2000, cacheHitPct: 76, realUsd: 0.35, wallClockSeconds: 45, unmappedModels: [] };
    const sampleBaseline = { calls: 6, subagents: 0, inputTokens: 40000, cacheReadTokens: 10000, outputTokens: 5000, cacheHitPct: 20, realUsd: 1.0, wallClockSeconds: 90, unmappedModels: [] };

    watermarkRecordFinOpsHistory(
      { date: '2026-12-10', mode: 'passive', scenario: 'issue', label: 'feat | line\nbreak <x>', defects: 0, deviationsPct: 12.5, testsCount: 34, aegis: sampleAegis },
      { historyDocPath: passiveDoc, jsonlPath },
    );
    const passiveRow = fs.readFileSync(passiveDoc, 'utf8').split(/\r?\n/).find((l) => l.includes('feat \\| line break &lt;x&gt;')) ?? '';
    assert.equal(passiveRow.split(/(?<!\\)\|/).filter((c) => c.trim() !== '').length, 13);
    assert.match(passiveRow, /`45s`\s*\|\s*`12\.5%`\s*\|\s*`34`\s*\|$/);

    watermarkRecordFinOpsHistory(
      { date: '2026-12-10', mode: 'ab', scenario: 'epic', label: 'AB Legacy', defects: 1, deviationsPct: 8, testsCount: 15, specDriftPct: 10, baseline: sampleBaseline, aegis: sampleAegis },
      { historyDocPath: abLegacyDoc, jsonlPath },
    );
    watermarkRecordFinOpsHistory(
      { date: '2026-12-10', mode: 'ab', scenario: 'epic', label: 'AB Enriched', defects: 0, deviationsPct: 8, testsCount: 15, specDriftPct: 10, baseline: sampleBaseline, aegis: sampleAegis },
      { historyDocPath: abEnrichedDoc, jsonlPath },
    );
    const abLegacyRow = fs.readFileSync(abLegacyDoc, 'utf8').split(/\r?\n/).find((l) => l.includes('AB Legacy')) ?? '';
    const abEnrichedRow = fs.readFileSync(abEnrichedDoc, 'utf8').split(/\r?\n/).find((l) => l.includes('AB Enriched')) ?? '';
    assert.equal(abLegacyRow.split('|').filter(Boolean).length, 7);
    assert.equal(abEnrichedRow.split('|').filter(Boolean).length, 10);
    assert.match(abEnrichedRow, /`8%`\s*\|\s*`15`\s*\|\s*`10%`\s*\|$/);
    assert.equal(fs.readFileSync(jsonlPath, 'utf8').trim().split(/\r?\n/).length, 3);

    const repo = createTempGitRepo('aegis-finops-spy-');
    const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-brain-spy-'));
    createdDirs.push(repo, brainDir);
    const t1 = new Date(Date.now() + 2000).toISOString();
    writeTranscript(brainDir, 'conv-spy-1', [
      { step_index: 0, type: 'USER_INPUT', created_at: t1, content: `Workspace: ${repo}` },
      modelStep(1, t1, { input: 20000, output: 2000 }),
    ]);
    makeCommit(repo, { fileName: 'spy.txt', content: 'ok', message: 'feat: default recordFn' });
    const defaultRes = await runPostCommitFinOpsRecorder({ repoRoot: repo, brainDir, noAutoSync: true });
    assert.equal(defaultRes.skipped, false);
    assert.ok(fs.existsSync(path.join(repo, 'scratch', 'finops_history.jsonl')), 'Deve gravar via recordFinOpsHistory padrão sem injetar recordFn');

    const spyCalls = [];
    const t2 = new Date(Date.now() + 5000).toISOString();
    writeTranscript(brainDir, 'conv-spy-1', [
      { step_index: 0, type: 'USER_INPUT', created_at: t1, content: `Workspace: ${repo}` },
      modelStep(1, t1, { input: 20000, output: 2000 }),
      modelStep(2, t2, { input: 10000, output: 1000 }),
    ]);
    await recordPreCommitFinOpsDelta({
      repoRoot: repo, brainDir, noAutoSync: true, label: 'feat: spy pre-commit',
      deviationsPct: 4.2, testsCount: 19,
      recordFn: (arg1, arg2) => spyCalls.push([arg1, arg2]),
    });
    assert.equal(spyCalls.length, 1, 'options.recordFn opcional deve ser honrado quando injetado');
  });

  it('BDD-04: finops-pricing.json com UTF-8 BOM é parseado sem falha e avisos/CLI usam node .agents/scripts/...', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-bom-pricing-'));
    createdDirs.push(tmpDir);
    const bomCatalogPath = path.join(tmpDir, 'finops-pricing.json');
    const rawCatalog = JSON.stringify({
      updatedAt: '2020-01-01',
      staleAfterDays: 30,
      models: {
        'bom-test-model': { provider: 'custom', modality: 'text', billingMode: 'token', tierLabel: '🔹 BOM', rates: { input: 1.5, cacheRead: 0.15, output: 6.0 } },
      },
      aliases: { 'bom-alias': 'bom-test-model' },
    });
    fs.writeFileSync(bomCatalogPath, `\uFEFF${rawCatalog}`, 'utf8');

    const catalog = loadPricingCatalog({ rootDir: tmpDir, catalogPath: bomCatalogPath });
    assert.ok(catalog.models['bom-test-model'], 'Catálogo precedido por UTF-8 BOM deve ser carregado sem retornar null');
    assert.equal(catalog.aliases['bom-alias'], 'bom-test-model');

    const md = computeIssueFinOpsMarkdown(
      [{ type: 'PLANNER_RESPONSE', model: 'unmapped-xyz-model', input_tokens: 1000, cache_read_tokens: 0, output_tokens: 200 }],
      { catalog, referenceDate: '2026-12-10' },
    );
    assert.match(md, /node \.agents\/scripts\/sync-finops-pricing\.mjs/);
    assert.doesNotMatch(md, /node scripts\/sync-finops-pricing\.mjs/);

    const compareRoiSrc = fs.readFileSync(path.join(REPO_ROOT_SRC, 'templates', 'scripts', 'compare-roi.mjs'), 'utf8');
    assert.match(compareRoiSrc, /node \.agents\/scripts\/compare-roi\.mjs/);
    assert.doesNotMatch(compareRoiSrc, /Uso: node scripts\/compare-roi\.mjs/);
  });
});
