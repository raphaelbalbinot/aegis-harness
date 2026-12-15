import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  TEST_CACHE_SCHEMA_VERSION,
  collectTransitiveClosure,
  computeGlobalFingerprint,
  computeSuiteCombinedSha256,
  isOpaqueAlwaysRunTest,
  planAffectedTestSuites,
  readTestCacheSafe,
  recordPassedSuites,
  resolveTestCachePath,
  writeTestCacheAtomic,
} from '../../templates/scripts/aegis-test-cache.mjs';
import { evaluatePreToolUseHook } from '../../templates/scripts/aegis-hook-guard.mjs';
import {
  formatCompactFailure,
  formatTopSlowestSuites,
  parseRunTestsCliArgs,
} from '../../scripts/run-tests.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const RUN_TESTS_SCRIPT = path.join(REPO_ROOT, 'scripts', 'run-tests.mjs');
const MAX_CONSTITUTION_BYTES = 6000;

function initMiniGitRepo(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Aegis Test'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'aegis@test.local'], { cwd: dir, stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'mini-cache-repo', type: 'module' }), 'utf8');
  fs.writeFileSync(path.join(dir, 'harness.config.json'), JSON.stringify({ language: 'javascript', gates: [] }), 'utf8');
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'leaf.mjs'), 'export const leaf = () => 1;\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'mid.mjs'), "import { leaf } from './leaf.mjs';\nexport const mid = () => leaf() + 1;\n", 'utf8');
  fs.writeFileSync(path.join(dir, 'src', 'other.mjs'), 'export const other = () => 42;\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'tests', 'mid.test.mjs'), "import { mid } from '../src/mid.mjs';\nexport const ok = mid();\n", 'utf8');
  fs.writeFileSync(path.join(dir, 'tests', 'other.test.mjs'), "import { other } from '../src/other.mjs';\nexport const ok = other();\n", 'utf8');
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

describe('Issue #17 — Cache Granular de Testes, Micro-Gate Compacto & Guardrails (BDD-01..BDD-05)', () => {
  it('BDD-01: cache granular pula suítes não afetadas, reexecuta dependentes transitivos e normaliza caminhos Windows (GF-04)', () => {
    const repoDir = initMiniGitRepo('aegis-test-cache-bdd01-');
    try {
      const testFilesWin = ['tests\\mid.test.mjs', 'tests\\other.test.mjs'];
      const firstPlan = planAffectedTestSuites({ repoRoot: repoDir, testFiles: testFilesWin, mode: 'affected', env: {} });
      assert.equal(firstPlan.mode, 'affected');
      assert.equal(firstPlan.invalidated, true);
      assert.deepEqual(firstPlan.toRun, ['tests/mid.test.mjs', 'tests/other.test.mjs']);
      assert.deepEqual(firstPlan.cached, []);

      // Grava resultado verde das 2 suítes
      const saved = recordPassedSuites({
        cachePath: firstPlan.cachePath,
        globalFingerprint: firstPlan.globalFingerprint,
        previousCache: firstPlan.previousCache,
        passedResults: [
          { relFile: 'tests\\mid.test.mjs', durationMs: 120 },
          { relFile: 'tests/other.test.mjs', durationMs: 80 },
        ],
        validTestFiles: testFilesWin,
        fingerprints: firstPlan.fingerprints,
      });
      assert.equal(saved, true);

      // Sem alterações: ambas as suítes são puladas como cached
      const secondPlan = planAffectedTestSuites({ repoRoot: repoDir, testFiles: testFilesWin, mode: 'affected', env: {} });
      assert.equal(secondPlan.invalidated, false);
      assert.deepEqual(secondPlan.toRun, []);
      assert.deepEqual(secondPlan.cached, ['tests/mid.test.mjs', 'tests/other.test.mjs']);

      // Altera dependência transitiva src/leaf.mjs -> apenas tests/mid.test.mjs deve rodar; tests/other.test.mjs segue cached
      fs.writeFileSync(path.join(repoDir, 'src', 'leaf.mjs'), 'export const leaf = () => 2;\n', 'utf8');
      const thirdPlan = planAffectedTestSuites({ repoRoot: repoDir, testFiles: testFilesWin, mode: 'affected', env: {} });
      assert.deepEqual(thirdPlan.toRun, ['tests/mid.test.mjs'], 'Fecho transitivo mid.test -> mid -> leaf deve invalidar mid.test.mjs');
      assert.deepEqual(thirdPlan.cached, ['tests/other.test.mjs'], 'other.test.mjs inalterado deve permanecer cached');

      // Verifica merge seguro ao falhar 1 suíte (não persiste suíte falha e preserva cached)
      recordPassedSuites({
        cachePath: thirdPlan.cachePath,
        globalFingerprint: thirdPlan.globalFingerprint,
        previousCache: thirdPlan.previousCache,
        passedResults: [],
        failedFiles: ['tests/mid.test.mjs'],
        validTestFiles: testFilesWin,
        fingerprints: thirdPlan.fingerprints,
      });
      const afterFail = readTestCacheSafe(thirdPlan.cachePath);
      assert.equal(afterFail?.suites['tests/mid.test.mjs'], undefined, 'Suíte falha não pode ficar no cache');
      assert.ok(afterFail?.suites['tests/other.test.mjs'], 'Suíte cached válida deve ser preservada no merge');
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it('BDD-02: invalidação fail-closed em arquivos globais/não-indexados, alwaysRun, anti-dangling-symlink, Prototype Pollution e bypass CI/--full (GF-01, GF-02, GF-05)', () => {
    const repoDir = initMiniGitRepo('aegis-test-cache-bdd02-');
    const noGitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-no-git-cache-'));
    try {
      assert.equal(resolveTestCachePath(noGitDir), null, 'GF-04: repositório sem .git retorna null (fail-closed -> full)');

      // Popula cache inicial
      const testFiles = ['tests/mid.test.mjs', 'tests/other.test.mjs'];
      const p1 = planAffectedTestSuites({ repoRoot: repoDir, testFiles, mode: 'affected', env: {} });
      recordPassedSuites({
        cachePath: p1.cachePath,
        globalFingerprint: p1.globalFingerprint,
        previousCache: null,
        passedResults: testFiles.map((relFile) => ({ relFile, durationMs: 50 })),
        fingerprints: p1.fingerprints,
      });

      // 1. Bypass total em CI=true e --full
      const ciPlan = planAffectedTestSuites({ repoRoot: repoDir, testFiles, mode: 'affected', env: { CI: 'true' } });
      assert.equal(ciPlan.mode, 'full');
      assert.deepEqual(ciPlan.toRun, testFiles);
      assert.deepEqual(ciPlan.cached, []);

      const fullPlan = planAffectedTestSuites({ repoRoot: repoDir, testFiles, mode: 'full', env: {} });
      assert.equal(fullPlan.mode, 'full');
      assert.deepEqual(fullPlan.toRun, testFiles);

      // 2. alwaysRun via config e teste CLI opaco (depsCount <= 1)
      const opaquePath = path.join(repoDir, 'tests', 'cli-opaque.test.mjs');
      fs.writeFileSync(opaquePath, "import { execFileSync } from 'node:child_process';\nexecFileSync('node', ['-v']);\n", 'utf8');
      assert.equal(isOpaqueAlwaysRunTest({ repoRoot: repoDir, testRelPath: 'tests/cli-opaque.test.mjs', depsCount: 1 }), true);
      assert.equal(isOpaqueAlwaysRunTest({
        repoRoot: repoDir,
        testRelPath: 'tests/other.test.mjs',
        config: { testCache: { alwaysRun: ['other.test.mjs'] } },
        depsCount: 2,
      }), true);

      // 3. Invalidação fail-closed em arquivo dirty não-indexado (.md / template — GF-01)
      const fpBefore = computeGlobalFingerprint(repoDir, { files: { 'src/leaf.mjs': { sha256: 'a' } } });
      fs.writeFileSync(path.join(repoDir, 'template-rule.md'), '# modified template\n', 'utf8');
      const fpAfterNonIndexed = computeGlobalFingerprint(repoDir, { files: { 'src/leaf.mjs': { sha256: 'a' } } });
      assert.notEqual(fpBefore, fpAfterNonIndexed, 'GF-01: arquivo não-indexado dirty deve invalidar globalFingerprint');
      fs.rmSync(path.join(repoDir, 'template-rule.md'), { force: true });

      // 4. Invalidação fail-closed em package.json
      fs.writeFileSync(path.join(repoDir, 'package.json'), JSON.stringify({ name: 'mini-cache-repo', version: '2.0.0', type: 'module' }), 'utf8');
      const afterPkg = planAffectedTestSuites({ repoRoot: repoDir, testFiles, mode: 'affected', env: {} });
      assert.equal(afterPkg.invalidated, true, 'Mudança em package.json invalida todo o cache');
      assert.deepEqual(afterPkg.toRun, testFiles);

      // 5. Prototype Pollution & schemaVersion inválida (GF-05)
      const cachePath = p1.cachePath;
      assert.ok(cachePath);
      fs.writeFileSync(cachePath, JSON.stringify({
        schemaVersion: TEST_CACHE_SCHEMA_VERSION,
        globalFingerprint: 'abc',
        suites: { __proto__: { combinedSha256: 'evil' }, constructor: { combinedSha256: 'evil' }, 'tests/other.test.mjs': { combinedSha256: 'ok' } },
      }), 'utf8');
      const sanitized = readTestCacheSafe(cachePath);
      assert.equal(Object.getPrototypeOf(sanitized?.suites), null, 'GF-05: suites deve usar Object.create(null)');
      assert.equal(Object.hasOwn(sanitized?.suites ?? {}, '__proto__'), false);
      assert.equal(Object.hasOwn(sanitized?.suites ?? {}, 'constructor'), false);
      assert.equal(sanitized?.suites['tests/other.test.mjs']?.combinedSha256, 'ok');

      // 6. Anti-dangling-symlink via lstatSync direto (GF-05)
      const danglingLink = path.join(repoDir, '.git', 'dangling-cache.json');
      let symlinkCreated = false;
      try {
        fs.symlinkSync(path.join(repoDir, '.git', 'non-existent-target.json'), danglingLink);
        symlinkCreated = true;
      } catch (err) {
        if (err?.code !== 'EPERM') throw err;
      }
      if (symlinkCreated) {
        assert.equal(readTestCacheSafe(danglingLink), null, 'GF-05: readTestCacheSafe deve rejeitar dangling symlink');
        assert.equal(writeTestCacheAtomic(danglingLink, {
          schemaVersion: 1, globalFingerprint: 'x', updatedAt: '', suites: {},
        }), false, 'GF-05: writeTestCacheAtomic deve rejeitar dangling symlink');
      }

      // 7. Proteção contra ciclos em collectTransitiveClosure / computeSuiteCombinedSha256
      const cyclicIndex = {
        files: {
          'tests/a.test.mjs': { sha256: 'h1', imports: ['src/a.mjs'] },
          'src/a.mjs': { sha256: 'h2', imports: ['src/b.mjs'] },
          'src/b.mjs': { sha256: 'h3', imports: ['src/a.mjs'] },
        },
      };
      const closure = collectTransitiveClosure('tests/a.test.mjs', cyclicIndex);
      assert.deepEqual(closure, ['src/a.mjs', 'src/b.mjs', 'tests/a.test.mjs']);
      const combined = computeSuiteCombinedSha256(repoDir, 'tests/a.test.mjs', cyclicIndex);
      assert.equal(combined.depsCount, 3);
      assert.equal(combined.combinedSha256.length, 64);
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true });
      fs.rmSync(noGitDir, { recursive: true, force: true });
    }
  });

  it('BDD-03: --compact-fail filtra flags customizadas (GF-03), emite 1 linha no sucesso e resumo <= 15 linhas na falha', () => {
    const parsed = parseRunTestsCliArgs(['--full', '--compact-fail', '--test-name-pattern=foo', 'tests/a.test.mjs'], {});
    assert.equal(parsed.mode, 'full');
    assert.equal(parsed.compactFail, true);
    assert.deepEqual(parsed.nodeTestArgs, ['--test-name-pattern=foo', 'tests/a.test.mjs']);
    assert.deepEqual(parsed.explicitTargets, ['tests/a.test.mjs']);

    const parsedCi = parseRunTestsCliArgs(['--affected'], { CI: 'true' });
    assert.equal(parsedCi.mode, 'full', 'CI=true sempre sobrepõe --affected para full');

    const noisyTap = [
      'TAP version 13',
      '# Subtest: suite ok',
      'ok 1 - passing test 1',
      'ok 2 - passing test 2',
      'not ok 3 - failing assertion',
      '  ---',
      '  duration_ms: 1.2',
      ...Array.from({ length: 25 }, (_, idx) => `  Error detail line ${idx + 1}`),
      '1..3',
    ].join('\n');
    const compact = formatCompactFailure(noisyTap, '', 15);
    const compactLines = compact.split('\n');
    assert.ok(compactLines.length <= 15, 'Compact failure deve limitar a <= 15 linhas');
    assert.ok(compact.includes('not ok 3 - failing assertion'), 'Deve preservar linha not ok');
    assert.equal(compact.includes('ok 1 - passing test 1'), false, 'Deve remover linhas TAP de testes aprovados');

    // Execução real de scripts/run-tests.mjs --compact-fail em arquivo de teste temporário
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-compact-fail-'));
    try {
      const passFile = path.join(tmpDir, 'pass.test.mjs');
      fs.writeFileSync(passFile, "import { it } from 'node:test';\nimport assert from 'node:assert/strict';\nit('ok', () => assert.equal(1, 1));\n", 'utf8');
      const stdout = execFileSync(process.execPath, [RUN_TESTS_SCRIPT, '--compact-fail', passFile], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
      });
      const outLines = stdout.trim().split(/\r?\n/).filter(Boolean);
      assert.equal(outLines.length, 1, `BDD-03: --compact-fail no sucesso deve emitir exatamente 1 linha, recebido: ${stdout}`);
      assert.match(outLines[0], /^\[run-tests\] ✔ 1\/1 passed \(.*\| cached=0\)$/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('BDD-04: formatTopSlowestSuites ordena Top 3 lentos e init-multiagent.test.mjs foi fatiado em 3 suítes paralelas', () => {
    const line = formatTopSlowestSuites([
      { relFile: 'tests/governance/fast.test.mjs', durationMs: 500 },
      { relFile: 'tests/governance/slow1.test.mjs', durationMs: 12400 },
      { relFile: 'tests/governance/slow3.test.mjs', durationMs: 4100 },
      { relFile: 'tests/governance/slow2.test.mjs', durationMs: 8300 },
    ], 3);
    assert.equal(line, '[run-tests] Top 3 lentos: tests/governance/slow1.test.mjs (12.4s), tests/governance/slow2.test.mjs (8.3s), tests/governance/slow3.test.mjs (4.1s)');
    assert.equal(formatTopSlowestSuites([]), '');

    assert.equal(fs.existsSync(path.join(REPO_ROOT, 'tests', 'governance', 'init-multiagent.test.mjs')), false, 'Suíte monolítica init-multiagent.test.mjs removida');
    for (const splitName of ['init-hooks-husky.test.mjs', 'init-upgrade-migration.test.mjs', 'init-skills-sync.test.mjs']) {
      assert.equal(fs.existsSync(path.join(REPO_ROOT, 'tests', 'governance', splitName)), true, `Suíte fatiada ${splitName} deve existir`);
    }
  });

  it('BDD-05 (F-07, GF-07): aegis-hook-guard bloqueia edição em aegis-test-cache, AGENTS.md/template abaixo do teto e dag-slice-orchestrator codifica política BUILD', () => {
    const denyCacheWrite = evaluatePreToolUseHook({
      cwd: REPO_ROOT,
      toolCall: { name: 'write_file', args: { Path: '.git/aegis-test-cache.json', Content: '{}' } },
    });
    assert.equal(denyCacheWrite.decision, 'deny');
    assert.match(denyCacheWrite.reason ?? '', /F-07/);

    const denyScriptWrite = evaluatePreToolUseHook({
      cwd: REPO_ROOT,
      toolCall: { name: 'write_file', args: { Path: '.agents/scripts/aegis-test-cache.mjs', Content: '// tampered' } },
    });
    assert.equal(denyScriptWrite.decision, 'deny');
    assert.match(denyScriptWrite.reason ?? '', /F-07/);

    const denyShellRedirect = evaluatePreToolUseHook({
      cwd: REPO_ROOT,
      toolCall: { name: 'run_command', args: { CommandLine: 'echo "{}" > .git/aegis-test-cache.json' } },
    });
    assert.equal(denyShellRedirect.decision, 'deny');

    const agentsContent = fs.readFileSync(path.join(REPO_ROOT, 'AGENTS.md'), 'utf8');
    const templateContent = fs.readFileSync(path.join(REPO_ROOT, 'templates', 'AGENTS.template.md'), 'utf8');
    assert.ok(Buffer.byteLength(agentsContent, 'utf8') < MAX_CONSTITUTION_BYTES, `AGENTS.md deve ficar abaixo do teto (atual: ${Buffer.byteLength(agentsContent, 'utf8')})`);
    assert.ok(Buffer.byteLength(templateContent, 'utf8') < MAX_CONSTITUTION_BYTES, `AGENTS.template.md deve ficar abaixo do teto (atual: ${Buffer.byteLength(templateContent, 'utf8')})`);
    assert.match(agentsContent, /`fast`.*`default`.*`reasoning`/);
    assert.match(templateContent, /`fast`.*`default`.*`reasoning`/);

    const dagSkill = fs.readFileSync(path.join(REPO_ROOT, 'skills', 'sovereign', 'dag-slice-orchestrator', 'SKILL.md'), 'utf8');
    assert.match(dagSkill, /--compact-fail/);
    assert.match(dagSkill, /securitySurfaceTouched:\s*false/);
  });
});
