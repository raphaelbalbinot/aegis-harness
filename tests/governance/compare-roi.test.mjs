import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runAegisCommit, parseAegisCommitArgs } from '../../templates/scripts/aegis-commit.mjs';
import { aggregateStepsIntoBuckets, loadLatestConversationSteps } from '../../templates/scripts/aegis-finops-telemetry.mjs';
import {
  collectConversationTreeMetrics,
  extractChildConversationIds,
  formatRoiComparisonMarkdown,
  parseCliArguments,
  recordFinOpsHistory,
  renderFinOpsReport,
  resolveCommitLabel,
  resolveRepoRootFromScriptDir,
  sanitizeMarkdownCell,
} from '../../templates/scripts/compare-roi.mjs';
import {
  detectTelemetryHost,
  discoverIdeSessions,
  parseIdeSessionSteps,
} from '../../templates/scripts/finops-ide-adapters.mjs';
import { resolveDefaultCatalogPath } from '../../templates/scripts/finops-pricing-engine.mjs';
import {
  loadFinOpsWatermarkState,
  resolveDefaultWatermarkPath,
  resolveHeadCommitInfo,
  runPostCommitFinOpsRecorder,
} from '../../templates/scripts/finops-watermark.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const COMPARE_ROI_CLI = path.resolve(TEST_DIR, '..', '..', 'templates', 'scripts', 'compare-roi.mjs');
const TEMPLATE_HISTORY_DOC = [
  '# FinOps History',
  '',
  '<!-- FINOPS-HISTORY:ROWS -->',
  '| Data | Cenário | Entrega | Chamadas | Subagentes | Input Novo | Cache Hit % | Output | Custo Real (US$) | Defeitos | Tempo (s) | Desvios (%) | Testes |',
  '| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |',
  '',
].join('\n');

function initTempGitRepo(prefix, { ignoreHistory = false } = {}) {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  execFileSync('git', ['init'], { cwd: repoDir, shell: false, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@aegis.local'], { cwd: repoDir, shell: false, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Aegis Test'], { cwd: repoDir, shell: false, stdio: 'ignore' });
  const gitignore = ignoreHistory ? 'scratch/\ndocs/FINOPS_HISTORY.md\n' : 'scratch/\n';
  fs.writeFileSync(path.join(repoDir, '.gitignore'), gitignore, 'utf8');
  fs.mkdirSync(path.join(repoDir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(repoDir, 'docs', 'FINOPS_HISTORY.md'), TEMPLATE_HISTORY_DOC, 'utf8');
  fs.writeFileSync(path.join(repoDir, 'README.md'), '# temp repo\n', 'utf8');
  execFileSync('git', ['add', '.gitignore', 'README.md'], { cwd: repoDir, shell: false, stdio: 'ignore' });
  if (!ignoreHistory) execFileSync('git', ['add', 'docs/FINOPS_HISTORY.md'], { cwd: repoDir, shell: false, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'chore: init'], { cwd: repoDir, shell: false, stdio: 'ignore' });
  return repoDir;
}

/**
 * Grava um `transcript.jsonl` sintético em `brainDir/<id>/.system_generated/logs/transcript.jsonl`.
 * @param {{ brainDir: string; id: string; steps: Array<Record<string, any>> }} options
 */
function writeSyntheticTranscript({ brainDir, id, steps }) {
  const logDir = path.join(brainDir, id, '.system_generated', 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  const payload = steps.map((step) => JSON.stringify(step)).join('\n');
  fs.writeFileSync(path.join(logDir, 'transcript.jsonl'), `${payload}\n`, 'utf8');
}

describe('scripts/compare-roi.mjs — Instrumentação de ROI Real & Histórico FinOps', () => {
  it('agrega recursivamente conversa pai + subagentes filhos sem loop infinito', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-roi-tree-'));
    try {
      const parentId = '11111111-1111-1111-1111-111111111111';
      const childId = '22222222-2222-2222-2222-222222222222';
      writeSyntheticTranscript({
        brainDir: tmpDir,
        id: parentId,
        steps: [
          { type: 'PLANNER_RESPONSE', model: 'gemini-4-argon-low', input_tokens: 10000, cache_read_tokens: 40000, output_tokens: 2000, timestamp: '2026-12-06T12:00:00Z' },
          { type: 'TOOL_RESULT', content: `{"conversationId":"${childId}"}`, timestamp: '2026-12-06T12:02:00Z' },
        ],
      });
      writeSyntheticTranscript({
        brainDir: tmpDir,
        id: childId,
        steps: [
          { type: 'PLANNER_RESPONSE', model: 'gemini-3.8-flash', input_tokens: 5000, cache_read_tokens: 15000, output_tokens: 1000, timestamp: '2026-12-06T12:01:00Z' },
          { type: 'TOOL_RESULT', content: `{"conversationId":"${parentId}"}` },
        ],
      });

      const metrics = collectConversationTreeMetrics({ conversationIds: [parentId], brainDir: tmpDir });
      assert.equal(metrics.calls, 2);
      assert.equal(metrics.subagents, 1);
      assert.equal(metrics.inputTokens, 15000);
      assert.equal(metrics.cacheReadTokens, 55000);
      assert.equal(metrics.outputTokens, 3000);
      assert.equal(metrics.wallClockSeconds, 120);
      assert.ok(metrics.realUsd > 0 && metrics.realUsd < metrics.noCacheUsd);
      assert.equal(metrics.byModel.length, 2);
      assert.deepEqual(metrics.unmappedModels, []);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('gera tabela Markdown A/B e curva por issue + retrocompatibilidade de cabeçalhos (GF-03)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-roi-doc-'));
    try {
      const baseId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
      const epicIssue1 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
      const epicIssue2 = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
      writeSyntheticTranscript({
        brainDir: tmpDir,
        id: baseId,
        steps: [{ type: 'PLANNER_RESPONSE', model: 'gemini-4-argon-low', input_tokens: 100000, cache_read_tokens: 100000, output_tokens: 20000 }],
      });
      writeSyntheticTranscript({
        brainDir: tmpDir,
        id: epicIssue1,
        steps: [{ type: 'PLANNER_RESPONSE', model: 'gemini-3.8-flash', input_tokens: 20000, cache_read_tokens: 80000, output_tokens: 5000 }],
      });
      writeSyntheticTranscript({
        brainDir: tmpDir,
        id: epicIssue2,
        steps: [{ type: 'PLANNER_RESPONSE', model: 'gemini-3.8-flash', input_tokens: 20000, cache_read_tokens: 80000, output_tokens: 5000 }],
      });

      const baseline = collectConversationTreeMetrics({ conversationIds: [baseId], brainDir: tmpDir });
      const aegis = collectConversationTreeMetrics({ conversationIds: [epicIssue1, epicIssue2], brainDir: tmpDir });
      const markdown = formatRoiComparisonMarkdown({ label: 'Épico Teste', scenario: 'epic', baseline, aegis });
      assert.match(markdown, /Comparativo ROI Real — Épico Teste/);
      assert.match(markdown, /Tempo de Máquina \(s\)/);
      assert.match(markdown, /Curva por Issue \(Com Aegis\)/);

      const legacyDoc = path.join(tmpDir, 'LEGACY.md');
      const enrichedDoc = path.join(tmpDir, 'ENRICHED.md');
      const jsonlPath = path.join(tmpDir, 'finops_history.jsonl');
      fs.writeFileSync(legacyDoc, '| a | b | c | d | e | f | g |\n| :--- | :---: | :--- | :---: | :---: | :---: | :---: |\n<!-- FINOPS-AB:ROWS -->\n', 'utf8');
      fs.writeFileSync(enrichedDoc, '| 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |\n| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |\n<!-- FINOPS-AB:ROWS -->\n', 'utf8');

      recordFinOpsHistory({
        historyDocPath: legacyDoc,
        jsonlPath,
        record: { date: '2026-12-06', mode: 'ab', scenario: 'epic', label: 'Épico Legado', defects: 0, deviationsPct: 11.5, testsCount: 21, specDriftPct: 40, baseline, aegis },
      });
      recordFinOpsHistory({
        historyDocPath: enrichedDoc,
        jsonlPath,
        record: { date: '2026-12-06', mode: 'ab', scenario: 'epic', label: 'Épico Enriquecido', defects: 0, deviationsPct: 11.5, testsCount: 21, specDriftPct: null, baseline, aegis },
      });

      const legacyRow = fs.readFileSync(legacyDoc, 'utf8').split(/\r?\n/).find((l) => l.includes('Épico Legado')) ?? '';
      const enrichedRow = fs.readFileSync(enrichedDoc, 'utf8').split(/\r?\n/).find((l) => l.includes('Épico Enriquecido')) ?? '';
      assert.equal(legacyRow.split('|').filter(Boolean).length, 7);
      assert.equal(enrichedRow.split('|').filter(Boolean).length, 10);
      assert.match(enrichedRow, /`11\.5%`.*`21`.*-/);
      assert.deepEqual(extractChildConversationIds([{ content: '"conversationId":"12345678-aaaa"' }]), ['12345678-aaaa']);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('valida flags numéricas (--deviations-pct, --spec-drift-pct, --tests-count) e sanitiza células Markdown (GF-05, GF-06)', () => {
    const parsed = parseCliArguments(['--aegis', 'id1', '--deviations-pct', '15.4', '--spec-drift-pct', '40', '--tests-count', '12', '--record', '--json']);
    assert.equal(parsed.deviationsPct, 15.4);
    assert.equal(parsed.specDriftPct, 40);
    assert.equal(parsed.testsCount, 12);
    assert.equal(parsed.record, true);
    assert.equal(parsed.json, true);

    assert.throws(() => parseCliArguments(['--aegis', 'id1', '--deviations-pct', '-1']), RangeError);
    assert.throws(() => parseCliArguments(['--aegis', 'id1', '--deviations-pct', '101']), RangeError);
    assert.throws(() => parseCliArguments(['--aegis', 'id1', '--spec-drift-pct', 'NaN']), RangeError);
    assert.throws(() => parseCliArguments(['--aegis', 'id1', '--tests-count', '2.5']), RangeError);
    assert.throws(() => parseCliArguments(['--aegis', 'id1', '--tests-count']), RangeError);
    assert.equal(sanitizeMarkdownCell('A | B\n<script>'), 'A \\| B &lt;script&gt;');
  });

  it('resolve automaticamente o título do commit HEAD e suporta flag --amend', () => {
    const parsed = parseCliArguments(['--aegis', 'id1', '--record', '--amend']);
    assert.equal(parsed.label, null);
    assert.equal(parsed.record, true);
    assert.equal(parsed.amend, true);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-roi-git-'));
    try {
      assert.equal(resolveCommitLabel(tmpDir), 'Entrega sem rótulo');
      execFileSync('git', ['init'], { cwd: tmpDir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 'test@aegis.local'], { cwd: tmpDir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Aegis Test'], { cwd: tmpDir, stdio: 'ignore' });
      fs.writeFileSync(path.join(tmpDir, 'README.md'), 'ok\n', 'utf8');
      execFileSync('git', ['add', 'README.md'], { cwd: tmpDir, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'feat(finops): fechar ROI automaticamente'], { cwd: tmpDir, stdio: 'ignore' });
      assert.equal(resolveCommitLabel(tmpDir), 'feat(finops): fechar ROI automaticamente');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('finops-ide-adapters.mjs — Adaptadores Multi-IDE & Degradação Graciosa (BDD-04b, GF-07b)', () => {
  it('suporta Antigravity, Claude Code JSONL, Codex CLI JSONL e OpenCode best-effort normalizando para aggregateStepsIntoBuckets', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-ide-adapters-'));
    try {
      const fakeRepo = path.join(tmpDir, 'my-project');
      fs.mkdirSync(fakeRepo, { recursive: true });

      // 1. Antigravity
      const brainDir = path.join(tmpDir, 'brain');
      writeSyntheticTranscript({
        brainDir,
        id: 'ag-conv-1',
        steps: [
          { type: 'PLANNER_RESPONSE', model: 'gemini-3.8-flash', input_tokens: 10000, cache_read_tokens: 30000, output_tokens: 1500, timestamp: '2026-12-08T10:00:00Z', content: `Repo: ${fakeRepo}` },
        ],
      });
      assert.equal(detectTelemetryHost({ brainDir }), 'antigravity');
      const agDiscovered = discoverIdeSessions({ brainDir, repoRoot: fakeRepo });
      assert.equal(agDiscovered.supported, true);
      assert.equal(agDiscovered.host, 'antigravity');
      assert.equal(agDiscovered.conversations.length, 1);
      const agSteps = parseIdeSessionSteps({ host: 'antigravity', filePath: agDiscovered.conversations[0].filePath });
      assert.equal(agSteps.length, 1);
      assert.equal(agSteps[0].input_tokens, 10000);
      assert.equal(agSteps[0].cache_read_tokens, 30000);

      // 2. Claude Code JSONL
      const claudeDir = path.join(tmpDir, 'claude');
      const claudeProjDir = path.join(claudeDir, 'projects', 'tmp-my-project');
      fs.mkdirSync(claudeProjDir, { recursive: true });
      fs.writeFileSync(path.join(claudeProjDir, 'sess-001.jsonl'), [
        JSON.stringify({ type: 'user', cwd: fakeRepo, timestamp: '2026-12-08T11:00:00Z' }),
        JSON.stringify({
          type: 'assistant',
          timestamp: '2026-12-08T11:01:00Z',
          message: {
            model: 'claude-sonnet-4-5',
            usage: { input_tokens: 4000, cache_creation_input_tokens: 1000, cache_read_input_tokens: 20000, output_tokens: 1200 },
          },
        }),
      ].join('\n') + '\n', 'utf8');
      assert.equal(detectTelemetryHost({ claudeDir }), 'claude');
      const claudeDiscovered = discoverIdeSessions({ claudeDir, repoRoot: fakeRepo });
      assert.equal(claudeDiscovered.supported, true);
      assert.equal(claudeDiscovered.host, 'claude');
      assert.equal(claudeDiscovered.conversations.length, 1);
      const claudeSteps = parseIdeSessionSteps({ host: 'claude', filePath: claudeDiscovered.conversations[0].filePath });
      assert.equal(claudeSteps.length, 1);
      assert.equal(claudeSteps[0].model, 'claude-sonnet-4-5');
      assert.equal(claudeSteps[0].input_tokens, 5000);
      assert.equal(claudeSteps[0].cache_read_tokens, 20000);
      assert.equal(claudeSteps[0].output_tokens, 1200);
      const claudeBuckets = aggregateStepsIntoBuckets(claudeSteps);
      assert.equal(claudeBuckets.totalBucket.calls, 1);
      assert.ok(claudeBuckets.totalBucket.realUsd > 0);
      assert.equal(loadLatestConversationSteps({ host: 'claude', claudeDir, repoRoot: fakeRepo }).length, 1);

      // 3. Codex CLI JSONL
      const codexDir = path.join(tmpDir, 'codex');
      const codexSessDir = path.join(codexDir, 'sessions', '2026', '12', '08');
      fs.mkdirSync(codexSessDir, { recursive: true });
      fs.writeFileSync(path.join(codexSessDir, 'rollout-1.jsonl'), [
        JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-4o', cwd: fakeRepo }, timestamp: '2026-12-08T12:00:00Z' }),
        JSON.stringify({
          type: 'event_msg',
          timestamp: '2026-12-08T12:00:30Z',
          payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 8000, cached_input_tokens: 12000, output_tokens: 900 } } },
        }),
      ].join('\n') + '\n', 'utf8');
      assert.equal(detectTelemetryHost({ codexDir }), 'codex');
      const codexDiscovered = discoverIdeSessions({ codexDir, repoRoot: fakeRepo });
      assert.equal(codexDiscovered.supported, true);
      assert.equal(codexDiscovered.host, 'codex');
      assert.equal(codexDiscovered.conversations.length, 1);
      const codexSteps = parseIdeSessionSteps({ host: 'codex', filePath: codexDiscovered.conversations[0].filePath });
      assert.equal(codexSteps.length, 1);
      assert.equal(codexSteps[0].model, 'gpt-4o');
      assert.equal(codexSteps[0].input_tokens, 8000);
      assert.equal(codexSteps[0].cache_read_tokens, 12000);
      assert.equal(codexSteps[0].output_tokens, 900);
      const codexBuckets = aggregateStepsIntoBuckets(codexSteps);
      assert.equal(codexBuckets.totalBucket.calls, 1);

      // 4. OpenCode best-effort JSON (incluindo schema desconhecido e JSON corrompido sem throw)
      const opencodeDir = path.join(tmpDir, 'opencode');
      const ocStorageDir = path.join(opencodeDir, 'storage', 'message', 'ses-1');
      fs.mkdirSync(ocStorageDir, { recursive: true });
      fs.writeFileSync(path.join(ocStorageDir, 'msg-ok.json'), JSON.stringify({
        directory: fakeRepo,
        modelID: 'gemini-3.8-flash',
        tokens: { input: 3000, output: 600, cache: { read: 9000, write: 200 } },
        time: { created: Date.parse('2026-12-08T13:00:00Z') },
      }), 'utf8');
      fs.writeFileSync(path.join(ocStorageDir, 'msg-unknown.json'), JSON.stringify({ directory: fakeRepo, unexpectedSchema: true }), 'utf8');
      fs.writeFileSync(path.join(ocStorageDir, 'msg-corrupt.json'), '{not-valid-json', 'utf8');
      const ocDiscovered = discoverIdeSessions({ opencodeDir, repoRoot: fakeRepo });
      assert.equal(ocDiscovered.supported, true);
      assert.equal(ocDiscovered.host, 'opencode');
      const okFile = ocDiscovered.conversations.find((c) => c.filePath.endsWith('msg-ok.json'));
      assert.ok(okFile);
      const ocSteps = parseIdeSessionSteps({ host: 'opencode', filePath: okFile.filePath });
      assert.equal(ocSteps.length, 1);
      assert.equal(ocSteps[0].input_tokens, 3200);
      assert.equal(ocSteps[0].cache_read_tokens, 9000);
      assert.equal(ocSteps[0].output_tokens, 600);
      assert.deepEqual(parseIdeSessionSteps({ host: 'opencode', filePath: path.join(ocStorageDir, 'msg-unknown.json') }), []);
      assert.deepEqual(parseIdeSessionSteps({ host: 'opencode', filePath: path.join(ocStorageDir, 'msg-corrupt.json') }), []);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('degrada graciosamente para hosts não suportados (cursor, copilot, kiro, desconhecido) sem lançar exceção', () => {
    for (const unsupportedHost of ['cursor', 'copilot', 'kiro', 'windsurf-unknown']) {
      const result = discoverIdeSessions({ host: unsupportedHost });
      assert.deepEqual(result, { supported: false, host: unsupportedHost, reason: 'host-unsupported', conversations: [] });
      assert.deepEqual(parseIdeSessionSteps({ host: unsupportedHost, filePath: 'nonexistent.jsonl' }), []);
      assert.deepEqual(loadLatestConversationSteps({ host: unsupportedHost }), []);
    }
  });
});

describe('Resolução de raiz 2 níveis & --render-report idempotente (GF-02, GF-11)', () => {
  it('resolveDefaultCatalogPath encontra configs/finops-pricing.json a partir de .agents/scripts/ e .agent/scripts/', () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-root-resolve-'));
    try {
      const catalogFile = path.join(tmpRepo, 'configs', 'finops-pricing.json');
      fs.mkdirSync(path.dirname(catalogFile), { recursive: true });
      fs.writeFileSync(catalogFile, '{"models":{},"aliases":{}}\n', 'utf8');

      const dotAgentsScripts = path.join(tmpRepo, '.agents', 'scripts');
      const dotAgentScripts = path.join(tmpRepo, '.agent', 'scripts');
      const templatesScripts = path.join(tmpRepo, 'templates', 'scripts');
      const rootScripts = path.join(tmpRepo, 'scripts');

      assert.equal(resolveDefaultCatalogPath(undefined, dotAgentsScripts), catalogFile);
      assert.equal(resolveDefaultCatalogPath(undefined, dotAgentScripts), catalogFile);
      assert.equal(resolveRepoRootFromScriptDir(dotAgentsScripts), tmpRepo);
      assert.equal(resolveRepoRootFromScriptDir(dotAgentScripts), tmpRepo);
      assert.equal(resolveRepoRootFromScriptDir(templatesScripts), tmpRepo);
      assert.equal(resolveRepoRootFromScriptDir(rootScripts), tmpRepo);
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it('compare-roi.mjs --render-report atualiza tabela FINOPS-HISTORY:ROWS de forma idempotente', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-render-report-'));
    try {
      const historyDocPath = path.join(tmpDir, 'docs', 'FINOPS_HISTORY.md');
      const jsonlPath = path.join(tmpDir, 'scratch', 'finops_history.jsonl');
      fs.mkdirSync(path.dirname(historyDocPath), { recursive: true });
      fs.mkdirSync(path.dirname(jsonlPath), { recursive: true });
      fs.writeFileSync(historyDocPath, TEMPLATE_HISTORY_DOC, 'utf8');

      const sampleRecord1 = {
        date: '2026-12-08', mode: 'passive', scenario: 'issue', label: 'feat: primeira entrega', commitHash: 'aaa111',
        defects: 0, deviationsPct: null, testsCount: 12,
        aegis: { calls: 4, subagents: 1, inputTokens: 12000, cacheReadTokens: 48000, outputTokens: 2000, cacheHitPct: 80, realUsd: 0.42, wallClockSeconds: 90, unmappedModels: [] },
      };
      const sampleRecord2 = {
        date: '2026-12-08', mode: 'passive', scenario: 'epic', label: 'feat: segunda entrega', commitHash: 'bbb222',
        defects: 0, deviationsPct: 5.5, testsCount: 20,
        aegis: { calls: 8, subagents: 2, inputTokens: 24000, cacheReadTokens: 96000, outputTokens: 4000, cacheHitPct: 80, realUsd: 0.84, wallClockSeconds: 180, unmappedModels: [] },
      };
      fs.writeFileSync(jsonlPath, `${JSON.stringify(sampleRecord1)}\n${JSON.stringify(sampleRecord2)}\n`, 'utf8');

      const first = renderFinOpsReport({ historyDocPath, jsonlPath });
      assert.equal(first.rendered, 2);
      const afterFirst = fs.readFileSync(historyDocPath, 'utf8');
      assert.match(afterFirst, /feat: segunda entrega/);
      assert.match(afterFirst, /feat: primeira entrega/);

      // Execução via CLI uma segunda vez deve ser 100% idempotente
      const cliOut = execFileSync('node', [COMPARE_ROI_CLI, '--render-report', '--history-doc', historyDocPath, '--jsonl-path', jsonlPath, '--json'], {
        shell: false,
        encoding: 'utf8',
      });
      const parsedCli = JSON.parse(cliOut);
      assert.equal(parsedCli.rendered, 2);
      const afterSecond = fs.readFileSync(historyDocPath, 'utf8');
      assert.equal(afterSecond, afterFirst);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('aegis-commit.mjs — Commit Cirúrgico Único + FinOps Pré-Commit (BDD-04, GF-10)', () => {
  it('registra JSONL + docs/FINOPS_HISTORY.md com rótulo exato em 1 único commit imutável sem --amend', async () => {
    const repoDir = initTempGitRepo('aegis-commit-happy-');
    const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-commit-brain-'));
    try {
      const canonicalRepo = fs.realpathSync.native(repoDir);
      writeSyntheticTranscript({
        brainDir,
        id: 'conv-pre-commit-1',
        steps: [
          { step_index: 0, type: 'USER_INPUT', created_at: '2026-12-08T14:00:00Z', content: `Workspace: ${canonicalRepo}` },
          { step_index: 1, type: 'PLANNER_RESPONSE', model: 'gemini-3.8-flash', input_tokens: 40000, cache_read_tokens: 160000, output_tokens: 5000, created_at: '2026-12-08T14:01:00Z' },
        ],
      });
      fs.writeFileSync(path.join(repoDir, 'feature.txt'), 'conteudo entregue\n', 'utf8');
      const countBefore = Number(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: repoDir, shell: false, encoding: 'utf8' }).trim());

      const outcome = await runAegisCommit({
        repoRoot: repoDir,
        message: 'feat(commit): entrega cirurgica unica',
        scenario: 'issue',
        files: ['feature.txt'],
        brainDir,
        noAutoSync: true,
      });

      assert.equal(outcome.committed, true);
      assert.equal(outcome.finops.skipped, false);
      assert.equal(outcome.finops.amended, false);
      assert.equal(outcome.finops.docUpdated, true);
      const countAfter = Number(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: repoDir, shell: false, encoding: 'utf8' }).trim());
      assert.equal(countAfter, countBefore + 1);

      const headInfo = resolveHeadCommitInfo(repoDir);
      assert.equal(outcome.commitHash, headInfo.hash);
      assert.equal(headInfo.subject, 'feat(commit): entrega cirurgica unica');

      const committedFiles = execFileSync('git', ['show', '--name-only', '--pretty='], { cwd: repoDir, shell: false, encoding: 'utf8' }).trim().split(/\r?\n/);
      assert.ok(committedFiles.includes('feature.txt'));
      assert.ok(committedFiles.includes('docs/FINOPS_HISTORY.md'));
      assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: repoDir, shell: false, encoding: 'utf8' }).trim(), '');

      const docContent = fs.readFileSync(path.join(repoDir, 'docs', 'FINOPS_HISTORY.md'), 'utf8');
      assert.match(docContent, /feat\(commit\): entrega cirurgica unica/);
      const jsonlLines = fs.readFileSync(path.join(repoDir, 'scratch', 'finops_history.jsonl'), 'utf8').trim().split(/\r?\n/);
      assert.equal(jsonlLines.length, 1);
      assert.equal(JSON.parse(jsonlLines[0]).label, 'feat(commit): entrega cirurgica unica');

      const watermark = loadFinOpsWatermarkState(resolveDefaultWatermarkPath(repoDir)).state;
      assert.equal(watermark.lastCommitHash, headInfo.hash);
      assert.ok(watermark.recordedCommits.includes(headInfo.hash));
      assert.equal(watermark.watermarks['conv-pre-commit-1'].lastStepIndex, 1);
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true });
      fs.rmSync(brainDir, { recursive: true, force: true });
    }
  });

  it('recusa staging em scratch/, traversal e flags proibidas (-a, --all, --no-verify, -n) (GF-10)', async () => {
    assert.throws(() => parseAegisCommitArgs(['-a', '-m', 'bad', '--', 'README.md']), RangeError);
    assert.throws(() => parseAegisCommitArgs(['--all', '-m', 'bad', '--', 'README.md']), RangeError);
    assert.throws(() => parseAegisCommitArgs(['--no-verify', '-m', 'bad', '--', 'README.md']), RangeError);
    assert.throws(() => parseAegisCommitArgs(['-n', '-m', 'bad', '--', 'README.md']), RangeError);
    assert.throws(() => parseAegisCommitArgs(['-am', 'bad', '--', 'README.md']), RangeError);

    const repoDir = initTempGitRepo('aegis-commit-guard-');
    try {
      await assert.rejects(
        () => runAegisCommit({ repoRoot: repoDir, message: 'chore: bad scratch', files: ['scratch/temp.txt'], noFinops: true }),
        RangeError,
      );
      await assert.rejects(
        () => runAegisCommit({ repoRoot: repoDir, message: 'chore: bad scratch win', files: ['scratch\\finops_history.jsonl'], noFinops: true }),
        RangeError,
      );
      await assert.rejects(
        () => runAegisCommit({ repoRoot: repoDir, message: 'chore: traversal', files: ['../outside.txt'], noFinops: true }),
        RangeError,
      );
      await assert.rejects(
        () => runAegisCommit({ repoRoot: repoDir, message: '', files: ['README.md'], noFinops: true }),
        RangeError,
      );

      // Host não suportado (cursor) degrada graciosamente e conclui commit sem erro
      fs.writeFileSync(path.join(repoDir, 'cursor-ok.txt'), 'ok\n', 'utf8');
      const cursorRes = await runAegisCommit({ repoRoot: repoDir, message: 'chore: cursor host', files: ['cursor-ok.txt'], host: 'cursor', noAutoSync: true });
      assert.equal(cursorRes.committed, true);
      assert.equal(cursorRes.finops.skipped, true);
      assert.equal(cursorRes.finops.reason, 'host-unsupported');
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it('runPostCommitFinOpsRecorder sem amend:true grava apenas JSONL sem modificar docs/FINOPS_HISTORY.md nem reescrever HEAD', async () => {
    const repoDir = initTempGitRepo('aegis-post-no-amend-');
    const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-post-brain-'));
    try {
      const canonicalRepo = fs.realpathSync.native(repoDir);
      const t1 = new Date(Date.now() + 2000).toISOString();
      writeSyntheticTranscript({
        brainDir,
        id: 'conv-post-safe',
        steps: [
          { step_index: 0, type: 'USER_INPUT', created_at: t1, content: `Repo: ${canonicalRepo}` },
          { step_index: 1, type: 'PLANNER_RESPONSE', model: 'gemini-3.8-flash', input_tokens: 20000, cache_read_tokens: 80000, output_tokens: 2000, created_at: t1 },
        ],
      });
      fs.writeFileSync(path.join(repoDir, 'work.txt'), 'v1\n', 'utf8');
      execFileSync('git', ['add', 'work.txt'], { cwd: repoDir, shell: false, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'feat: post without amend'], { cwd: repoDir, shell: false, stdio: 'ignore' });
      const shaBefore = resolveHeadCommitInfo(repoDir).hash;
      const docBefore = fs.readFileSync(path.join(repoDir, 'docs', 'FINOPS_HISTORY.md'), 'utf8');

      const res = await runPostCommitFinOpsRecorder({ repoRoot: repoDir, brainDir, noAutoSync: true, recordFn: recordFinOpsHistory });
      assert.equal(res.skipped, false);
      assert.equal(res.amended, false);
      assert.equal(resolveHeadCommitInfo(repoDir).hash, shaBefore);
      assert.equal(fs.readFileSync(path.join(repoDir, 'docs', 'FINOPS_HISTORY.md'), 'utf8'), docBefore);
      assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: repoDir, shell: false, encoding: 'utf8' }).trim(), '');
      assert.ok(fs.existsSync(path.join(repoDir, 'scratch', 'finops_history.jsonl')));
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true });
      fs.rmSync(brainDir, { recursive: true, force: true });
    }
  });
});
