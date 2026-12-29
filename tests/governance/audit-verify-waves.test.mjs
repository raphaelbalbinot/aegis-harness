// @ts-check
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  computeMedian,
  formatHeartbeatLine,
  partitionGateWaves,
  recordGateDurationAndCheckRegression,
  runGateCommandStreaming,
  runWaveParallel,
} from '../../templates/scripts/aegis-gate-runner.mjs';
import { computeAdaptiveTestConcurrency } from '../../scripts/run-tests.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const AUDIT_VERIFY_BIN = path.join(REPO_ROOT, 'templates', 'scripts', 'audit-verify.mjs');
const MAX_CLI_FAILFAST_MS = 5500;
const MAX_PID_SPAWN_WAIT_MS = 2500;
const MAX_SYNC_ABORT_LATENCY_WIN_MS = 3500;
const MAX_SYNC_ABORT_LATENCY_POSIX_MS = 1800;
const MAX_SYNC_ABORT_LATENCY_MS = process.platform === 'win32' ? MAX_SYNC_ABORT_LATENCY_WIN_MS : MAX_SYNC_ABORT_LATENCY_POSIX_MS;

/**
 * Cria repositório temporário mínimo com git e scripts auxiliares para testar audit-verify.mjs.
 * @param {string} prefix
 * @param {Record<string, any>} config
 * @param {Record<string, string>} [extraFiles]
 */
function createVerifyFixture(prefix, config, extraFiles = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  execFileSync('git', ['-c', 'init.defaultBranch=main', 'init'], { cwd: dir, stdio: 'ignore', shell: false });
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Agents\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'harness.config.json'), `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  for (const [relPath, content] of Object.entries(extraFiles)) {
    const absPath = path.join(dir, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content, 'utf8');
  }
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore', shell: false });
  execFileSync(
    'git',
    ['-c', 'user.name=Aegis Test', '-c', 'user.email=aegis@example.com', 'commit', '-m', 'chore: fixture'],
    { cwd: dir, stdio: 'ignore', shell: false },
  );
  return dir;
}

function cleanChildEnv() {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return env;
}

describe('audit-verify.mjs + aegis-gate-runner.mjs — Ondas Fail-Fast, Heartbeat & Concorrência (Issue #8)', () => {
  /** @type {string[]} */
  const tempDirs = [];

  after(() => {
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it('BDD-01: Onda 0 (sensores in-process) aborta em fail-fast sem disparar gates da Onda 1 ou Onda 2', () => {
    const dir = createVerifyFixture(
      'aegis-wave0-failfast-',
      {
        language: 'javascript',
        autoSyncStacks: false,
        gates: [
          { name: 'Static Gate', command: 'node scripts/touch-static.mjs' },
          { name: 'Test Suite', command: 'node --test tests/sample.test.mjs' },
        ],
      },
      {
        'AGENTS.md': `# Oversized\n${'X'.repeat(25000)}\n`,
        'scripts/touch-static.mjs': "import fs from 'node:fs'; fs.writeFileSync('wave1-ran.txt', '1');\n",
        'tests/sample.test.mjs': "import fs from 'node:fs'; fs.writeFileSync('wave2-ran.txt', '1');\n",
      },
    );
    tempDirs.push(dir);

    const res = spawnSync(process.execPath, [AUDIT_VERIFY_BIN, '--root', dir, '--no-cache'], {
      cwd: dir,
      encoding: 'utf8',
      shell: false,
      env: cleanChildEnv(),
    });
    assert.notEqual(res.status, 0, 'Onda 0 deve reprovar AGENTS.md acima de 22 KB');
    assert.equal(fs.existsSync(path.join(dir, 'wave1-ran.txt')), false, 'Onda 1 não deve rodar após falha na Onda 0');
    assert.equal(fs.existsSync(path.join(dir, 'wave2-ran.txt')), false, 'Onda 2 não deve rodar após falha na Onda 0');
  });

  it('BDD-02: falha na Onda 1 aborta em fail-fast sem disparar Onda 2; sucesso/ratchet libera Onda 2', () => {
    const failDir = createVerifyFixture(
      'aegis-wave1-failfast-',
      {
        language: 'javascript',
        autoSyncStacks: false,
        gates: [
          { name: 'Static Fail', command: 'node scripts/static-fail.mjs' },
          { name: 'Test Suite', command: 'node --test tests/sample.test.mjs' },
        ],
      },
      {
        'scripts/static-fail.mjs': "process.stderr.write('lint error\\n'); process.exit(1);\n",
        'tests/sample.test.mjs': "import fs from 'node:fs'; import { it } from 'node:test'; it('ok', () => { fs.writeFileSync('wave2-ran.txt', '1'); });\n",
      },
    );
    tempDirs.push(failDir);

    const failRes = spawnSync(process.execPath, [AUDIT_VERIFY_BIN, '--root', failDir, '--no-cache'], {
      cwd: failDir,
      encoding: 'utf8',
      shell: false,
      env: cleanChildEnv(),
    });
    assert.notEqual(failRes.status, 0);
    assert.equal(fs.existsSync(path.join(failDir, 'wave2-ran.txt')), false, 'Onda 2 não pode iniciar se Onda 1 falhar');

    // GF-08: Baseline ratchet aceita violação congelada na Onda 1 e executa Onda 2
    const baselinePayload = {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      gates: { 'Static Fail::node scripts/static-fail.mjs': 2 },
    };
    fs.writeFileSync(path.join(failDir, '.aegis-baseline.json'), JSON.stringify(baselinePayload), 'utf8');

    const ratchetRes = spawnSync(process.execPath, [AUDIT_VERIFY_BIN, '--root', failDir, '--no-cache'], {
      cwd: failDir,
      encoding: 'utf8',
      shell: false,
      env: cleanChildEnv(),
    });
    assert.equal(ratchetRes.status, 0, `Baseline ratchet deve permitir Onda 2: ${ratchetRes.stderr}`);
    assert.equal(fs.existsSync(path.join(failDir, 'wave2-ran.txt')), true, `Onda 2 deve executar após Onda 1 aprovada. stdout=${ratchetRes.stdout} stderr=${ratchetRes.stderr}`);
    assert.match(ratchetRes.stdout, /baseline-ratchet/);
  });

  it('BDD-02b: partitionGateWaves separa corretamente gates estáticos (Onda 1) e suítes de teste (Onda 2)', () => {
    const { staticWave, testWave } = partitionGateWaves([
      { label: 'Lint', gate: { command: 'node templates/scripts/check-dead-code.mjs' } },
      { label: 'Tests', gate: { command: 'npm test' } },
      { label: 'Node Test', gate: { command: 'node --test tests/governance/foo.test.mjs' } },
      { label: 'Boundaries', gate: { command: 'node templates/scripts/check-architecture-boundaries.mjs' } },
    ]);
    assert.deepEqual(staticWave.map((g) => g.label), ['Lint', 'Boundaries']);
    assert.deepEqual(testWave.map((g) => g.label), ['Tests', 'Node Test']);
  });

  it('BDD-03: IDLE_TIMEOUT encerra processo travado e processo emitindo saída permanece vivo acima de idleTimeoutMs', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-idle-watchdog-'));
    tempDirs.push(tmpDir);
    fs.writeFileSync(path.join(tmpDir, 'hang.mjs'), 'setTimeout(() => {}, 30000);\n', 'utf8');
    fs.writeFileSync(
      path.join(tmpDir, 'active.mjs'),
      `process.stdout.write('start\\n'); let n = 0; const t = setInterval(() => { n += 1; process.stdout.write('tick-' + n + '\\n'); if (n >= 6) { clearInterval(t); process.exit(0); } }, 350);\n`,
      'utf8',
    );

    await assert.rejects(
      () => runGateCommandStreaming('node hang.mjs', tmpDir, { idleTimeoutMs: 300, hardTimeoutMs: 5000 }),
      (err) => {
        assert.equal(/** @type {any} */ (err).code, 'IDLE_TIMEOUT');
        assert.match(String(err.message), /IDLE_TIMEOUT/);
        return true;
      },
    );

    let activityCalls = 0;
    const out = await runGateCommandStreaming('node active.mjs', tmpDir, {
      idleTimeoutMs: 1800,
      hardTimeoutMs: 15000,
      onActivity: () => { activityCalls += 1; },
    });
    assert.match(out, /tick-6/);
    assert.ok(activityCalls >= 6, 'onActivity deve ser chamado a cada chunk emitido');

    const hb = formatHeartbeatLine('Governance Test Suite', 45200, 3100);
    assert.equal(hb, '[audit-verify] ⏳ Governance Test Suite (45.2s | última atividade há 3.1s)');
  });

  it('BDD-04: HARD_TIMEOUT encerra loop barulhento e validateSafeCommand bloqueia CWE-78 antes do spawn', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-hard-timeout-'));
    tempDirs.push(tmpDir);
    fs.writeFileSync(
      path.join(tmpDir, 'noisy.mjs'),
      `setInterval(() => { process.stdout.write('noise\\n'); }, 40);\n`,
      'utf8',
    );

    await assert.rejects(
      () => runGateCommandStreaming('node noisy.mjs', tmpDir, { idleTimeoutMs: 5000, hardTimeoutMs: 280 }),
      (err) => {
        assert.equal(/** @type {any} */ (err).code, 'HARD_TIMEOUT');
        assert.match(String(err.message), /HARD_TIMEOUT/);
        return true;
      },
    );

    await assert.rejects(
      () => runGateCommandStreaming('node noisy.mjs; echo pwned', tmpDir, { idleTimeoutMs: 1000, hardTimeoutMs: 2000 }),
      (err) => {
        assert.equal(/** @type {any} */ (err).cause, 'unsafe_command');
        return true;
      },
    );
  });

  it('BDD-05: mediana histórica emite [WARN] > 3x mediana (>10s), protege contra prototype pollution e lê cache legado', () => {
    assert.equal(computeMedian([15000, 14000, 16000]), 15000);
    assert.equal(computeMedian([10000, 20000, 30000, 40000]), 25000);

    /** @type {Record<string, any>} */
    const cacheEntries = { 'Legacy::node a.mjs': 'abc123' };
    const key = 'Tests::npm test';
    assert.equal(recordGateDurationAndCheckRegression({ cacheEntries, cacheKey: key, label: 'Tests', durationMs: 14000 }), null);
    assert.equal(recordGateDurationAndCheckRegression({ cacheEntries, cacheKey: key, label: 'Tests', durationMs: 15000 }), null);
    assert.equal(recordGateDurationAndCheckRegression({ cacheEntries, cacheKey: key, label: 'Tests', durationMs: 16000 }), null);

    // 25s <= 3 * 15s -> sem alerta
    assert.equal(recordGateDurationAndCheckRegression({ cacheEntries, cacheKey: key, label: 'Tests', durationMs: 25000 }), null);

    // 50s > 3 * 15s (e > 10s) -> emite WARN
    const warn = recordGateDurationAndCheckRegression({ cacheEntries, cacheKey: key, label: 'Tests', durationMs: 50000 });
    assert.ok(warn && warn.includes('Regressão de performance') && warn.includes('Tests'), `Esperado WARN, recebido: ${warn}`);
    assert.equal(cacheEntries['Legacy::node a.mjs'], 'abc123', 'Entradas legadas de hash devem ser preservadas');

    // Proteção contra Prototype Pollution
    recordGateDurationAndCheckRegression({ cacheEntries, cacheKey: '__proto__', label: 'Proto', durationMs: 15000 });
    assert.equal(({}).polluted, undefined);
  });

  it('BDD-06: computeAdaptiveTestConcurrency calibra 3–4 workers no Windows, até 8 no POSIX e respeita override', () => {
    assert.equal(computeAdaptiveTestConcurrency({ platform: 'win32', cpuCount: 16, envOverride: '' }), 4);
    assert.equal(computeAdaptiveTestConcurrency({ platform: 'win32', cpuCount: 8, envOverride: '' }), 4);
    assert.equal(computeAdaptiveTestConcurrency({ platform: 'win32', cpuCount: 6, envOverride: '' }), 3);
    assert.equal(computeAdaptiveTestConcurrency({ platform: 'win32', cpuCount: 4, envOverride: '' }), 3);
    assert.equal(computeAdaptiveTestConcurrency({ platform: 'win32', cpuCount: 2, envOverride: '' }), 2);
    assert.equal(computeAdaptiveTestConcurrency({ platform: 'linux', cpuCount: 16, envOverride: '' }), 8);
    assert.equal(computeAdaptiveTestConcurrency({ platform: 'darwin', cpuCount: 6, envOverride: '' }), 5);
    assert.equal(computeAdaptiveTestConcurrency({ platform: 'win32', cpuCount: 16, envOverride: '2' }), 2);
  });

  it('BDD-01 (Issue #21): Onda 1 paralela aborta árvore irmã lenta no 1º erro muito antes de 8s e não gera scratch/review_prompt.md em --prepare-review', async () => {
    const dir = createVerifyFixture(
      'aegis-parallel-sibling-abort-',
      {
        language: 'javascript',
        autoSyncStacks: false,
        gates: [
          { name: 'Fast Fail Gate', command: 'node scripts/fast-fail.mjs' },
          { name: 'Slow Tree Gate', command: 'node scripts/slow-tree.mjs' },
        ],
      },
      {
        'implementation_plan.md': '# Plano\n## 🎯 Confidence Gate (≥ 95%)\n- Global: 99%\nDado A Quando B Então C\n',
        'scripts/fast-fail.mjs': "setTimeout(() => { process.stderr.write('fast-fail-boom\\n'); process.exit(1); }, 80);\n",
        'scripts/slow-child.mjs': "import fs from 'node:fs'; process.on('SIGTERM', () => {}); fs.writeFileSync('grandchild-pid.txt', String(process.pid)); setTimeout(() => { fs.writeFileSync('slow-grandchild-finished.txt', '1'); }, 8000);\n",
        'scripts/slow-tree.mjs': [
          "import { spawn } from 'node:child_process';",
          "import fs from 'node:fs';",
          "const child = spawn(process.execPath, ['scripts/slow-child.mjs'], { stdio: 'inherit', shell: false });",
          "process.on('SIGTERM', () => child.kill('SIGKILL'));",
          "setTimeout(() => { fs.writeFileSync('slow-parent-finished.txt', String(child.pid)); process.exit(0); }, 8000);",
          '',
        ].join('\n'),
      },
    );
    tempDirs.push(dir);

    const startedAt = Date.now();
    const res = spawnSync(
      process.execPath,
      [AUDIT_VERIFY_BIN, '--root', dir, '--no-cache', '--prepare-review', '--plan', 'implementation_plan.md'],
      { cwd: dir, encoding: 'utf8', shell: false, env: cleanChildEnv() },
    );
    const elapsedMs = Date.now() - startedAt;

    assert.notEqual(res.status, 0, 'Deve encerrar com código != 0');
    assert.match(res.stderr, /fast-fail-boom/, 'Deve preservar stderr do gate falho primário');
    assert.ok(elapsedMs < MAX_CLI_FAILFAST_MS, `Esperado fail-fast imediato (< ${MAX_CLI_FAILFAST_MS}ms vs 8000ms), levou ${elapsedMs}ms`);
    assert.equal(fs.existsSync(path.join(dir, 'scratch', 'review_prompt.md')), false, 'Não deve gerar review_prompt.md quando gate falha');
    assert.equal(fs.existsSync(path.join(dir, 'slow-parent-finished.txt')), false, 'Gate B lento deve ser abortado antes de concluir');

    const pidFile = path.join(dir, 'grandchild-pid.txt');
    if (fs.existsSync(pidFile)) fs.unlinkSync(pidFile);
    const abortController = new AbortController();
    const siblingStartedAt = Date.now();
    const siblingPromise = runGateCommandStreaming('node scripts/slow-tree.mjs', dir, {
      idleTimeoutMs: 10000,
      hardTimeoutMs: 15000,
      signal: abortController.signal,
    });
    while (!fs.existsSync(pidFile) && Date.now() - siblingStartedAt < MAX_PID_SPAWN_WAIT_MS) {
      await new Promise((r) => setTimeout(r, 20));
    }
    const grandchildPid = Number(fs.readFileSync(pidFile, 'utf8').trim());
    assert.ok(Number.isInteger(grandchildPid) && grandchildPid > 0);
    const abortTriggeredAt = Date.now();
    abortController.abort();
    await assert.rejects(
      () => siblingPromise,
      (err) => {
        assert.equal(/** @type {any} */ (err).code, 'ABORTED');
        return true;
      },
    );
    const abortLatencyMs = Date.now() - abortTriggeredAt;
    assert.ok(abortLatencyMs < MAX_SYNC_ABORT_LATENCY_MS, `Aborto síncrono da árvore irmã deve concluir em < ${MAX_SYNC_ABORT_LATENCY_MS}ms (levou ${abortLatencyMs}ms)`);
    let grandchildAliveAfterAbort = true;
    const reapDeadline = Date.now() + 200;
    while (grandchildAliveAfterAbort) {
      try {
        process.kill(grandchildPid, 0);
        if (Date.now() >= reapDeadline) break;
        await new Promise((r) => setTimeout(r, 15));
      } catch {
        grandchildAliveAfterAbort = false;
      }
    }
    assert.equal(grandchildAliveAfterAbort, false, 'Subprocesso neto deve estar encerrado após abort() (tolerando reaping assíncrono de até 200ms)');

    // Simula gate irmão lento mantendo árvore ativa + pipe herdado: sem taskkill /T /F + destroy demoraria 5s; com GF-01 encerra rápido
    fs.writeFileSync(
      path.join(dir, 'scripts', 'orphan-pipe-holder.mjs'),
      "import { spawn } from 'node:child_process'; spawn(process.execPath, ['scripts/slow-child.mjs'], { stdio: 'inherit', shell: false }); setTimeout(() => {}, 5000);\n",
      'utf8',
    );
    const raceGates = [
      { label: 'Fast Fail', cacheKey: 'fast', hash: null, gate: { command: 'node scripts/fast-fail.mjs' } },
      { label: 'Orphan Pipe Holder', cacheKey: 'orphan', hash: null, gate: { command: 'node scripts/orphan-pipe-holder.mjs' } },
    ];
    /** @type {any[]} */
    const waveErrors = [];
    const waveStartedAt = Date.now();
    await runWaveParallel({
      waveGates: raceGates,
      waveLabel: 'Onda 1 (estáticos)',
      cacheState: { cachePath: null, entries: {} },
      cwd: dir,
      config: {},
      canAcceptByBaseline: () => ({ accepted: false, count: 0, limit: 0 }),
      saveCache: () => {},
      onFailure: (err) => waveErrors.push(err),
      warnMode: false,
    });
    const waveElapsedMs = Date.now() - waveStartedAt;
    assert.equal(waveErrors.length, 1);
    assert.match(String(waveErrors[0]?.stderr ?? ''), /fast-fail-boom/);
    assert.ok(waveElapsedMs < MAX_SYNC_ABORT_LATENCY_MS, `runWaveParallel deve encerrar em fail-fast < ${MAX_SYNC_ABORT_LATENCY_MS}ms mesmo com pipe herdado (levou ${waveElapsedMs}ms)`);

    const serialRes = spawnSync(
      process.execPath,
      [AUDIT_VERIFY_BIN, '--root', dir, '--no-cache', '--serial'],
      { cwd: dir, encoding: 'utf8', shell: false, env: cleanChildEnv() },
    );
    assert.notEqual(serialRes.status, 0, 'Modo --serial deve permanecer compatível e falhar no 1º gate');
  });
});
