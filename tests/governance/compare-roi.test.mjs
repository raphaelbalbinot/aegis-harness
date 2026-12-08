import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  collectConversationTreeMetrics,
  extractChildConversationIds,
  formatRoiComparisonMarkdown,
  parseCliArguments,
  recordFinOpsHistory,
  resolveCommitLabel,
  sanitizeMarkdownCell,
} from '../../templates/scripts/compare-roi.mjs';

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
