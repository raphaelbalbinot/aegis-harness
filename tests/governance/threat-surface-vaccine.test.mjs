// @ts-check
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyThreatSurfaceAndVaccines } from '../../templates/scripts/audit-verify.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const TM_TEMPLATE = path.join(REPO_ROOT, 'templates', 'workspace', 'kb', 'THREAT_MODEL.template.md');

function createTempProject(extraFiles = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-vaccine-'));
  const kbDir = path.join(tmpDir, 'workspace', 'kb');
  fs.mkdirSync(kbDir, { recursive: true });
  fs.copyFileSync(TM_TEMPLATE, path.join(kbDir, 'THREAT_MODEL.md'));
  for (const [rel, content] of Object.entries(extraFiles)) {
    const abs = path.join(tmpDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  return tmpDir;
}

describe('Auto-Imunização Mantis: Alarme de Porta Nova & Vacina Permanente (Fatia 1)', () => {
  it('Cenário 1: aprova bootstrap quando há 0 arquivos de superfície de segurança', () => {
    const sandboxDir = createTempProject({ 'src/utils/math.ts': 'export const add = (a, b) => a + b;\n' });
    try {
      const res = verifyThreatSurfaceAndVaccines(sandboxDir);
      assert.equal(res.ok, true);
      assert.equal(res.surfaceFiles.length, 0);
    } finally {
      fs.rmSync(sandboxDir, { recursive: true, force: true });
    }
  });

  it('Cenário 2: Alarme de Porta Nova bloqueia rotas Node, Python, Go e PHP sem --sync-threat', () => {
    const cases = [
      'src/api/payments/route.ts',
      'app/routers/billing.py',
      'cmd/api/server.go',
      'app/Http/Controllers/OrderController.php',
    ];
    for (const relPath of cases) {
      const sandboxDir = createTempProject({ [relPath]: '// new surface\n' });
      try {
        const res = verifyThreatSurfaceAndVaccines(sandboxDir);
        assert.equal(res.ok, false, `Deve bloquear porta nova ${relPath}`);
        assert.ok(res.surfaceFiles.includes(relPath), `Deve listar ${relPath}`);
      } finally {
        fs.rmSync(sandboxDir, { recursive: true, force: true });
      }
    }
  });

  it('Cenário 3: bloqueia TM-01 com builtin:*, Path Traversal (../) ou arquivo de vacina vazio', () => {
    const invalidVaccines = [
      '`builtin:ast-grep`',
      '`../../etc/passwd`',
      '`rules/tm-01-empty.yml`',
    ];
    for (const vaccineCell of invalidVaccines) {
      const sandboxDir = createTempProject({ 'rules/tm-01-empty.yml': '# only comment\n' });
      try {
        const tmPath = path.join(sandboxDir, 'workspace', 'kb', 'THREAT_MODEL.md');
        fs.appendFileSync(tmPath, `\n| TM-PAY-01 | CWE-639 IDOR | Crítico | Validar tenant | ${vaccineCell} |\n`, 'utf8');
        const res = verifyThreatSurfaceAndVaccines(sandboxDir);
        assert.equal(res.ok, false, `Deve reprovar vacina inválida: ${vaccineCell}`);
      } finally {
        fs.rmSync(sandboxDir, { recursive: true, force: true });
      }
    }
  });

  it('Cenário 4: aprova após criar regra AST real + --sync-threat', () => {
    const sandboxDir = createTempProject({
      'src/api/orders/route.ts': 'export async function GET() { return null; }\n',
      'rules/tm-pay-01.yml': 'id: tm-pay-01\nlanguage: TypeScript\nrule:\n  pattern: unsafeCall($$$A)\n',
    });
    try {
      const tmPath = path.join(sandboxDir, 'workspace', 'kb', 'THREAT_MODEL.md');
      fs.appendFileSync(tmPath, '\n| TM-PAY-01 | CWE-639 IDOR | Crítico | Validar tenant | `rules/tm-pay-01.yml` |\n', 'utf8');

      const syncRes = verifyThreatSurfaceAndVaccines(sandboxDir, { sync: true });
      assert.equal(syncRes.ok, true, `Sync deve aprovar: ${JSON.stringify(syncRes.errors)}`);
      assert.equal(syncRes.synced, true);

      const checkRes = verifyThreatSurfaceAndVaccines(sandboxDir);
      assert.equal(checkRes.ok, true);
    } finally {
      fs.rmSync(sandboxDir, { recursive: true, force: true });
    }
  });

  it('Cenário 5 (GF-09): monitora .agents/scripts/ e .agent/scripts/ no Alarme de Porta Nova mantendo .agents/skills/ ignorado', () => {
    const ignoredOnlyDir = createTempProject({
      '.agents/skills/hallmark/scripts/sloplint.mjs': 'export const ok = true;\n',
      '.agents/rules/custom-rule.md': '# rule\n',
    });
    try {
      const ignoredRes = verifyThreatSurfaceAndVaccines(ignoredOnlyDir);
      assert.equal(ignoredRes.ok, true, '.agents/skills/ e .agents/rules/ devem permanecer ignorados');
      assert.equal(ignoredRes.surfaceFiles.length, 0);
    } finally {
      fs.rmSync(ignoredOnlyDir, { recursive: true, force: true });
    }

    const agentScriptsDir = createTempProject({
      '.agents/scripts/custom-gate.mjs': 'export function assertGate() { return true; }\n',
      '.agent/scripts/legacy-guard.mjs': 'export function guard() { return true; }\n',
      '.agents/skills/demo/scripts/helper.mjs': 'export const x = 1;\n',
    });
    try {
      const alarmRes = verifyThreatSurfaceAndVaccines(agentScriptsDir);
      assert.equal(alarmRes.ok, false, 'Novos scripts em .agents/scripts/ e .agent/scripts/ devem disparar Alarme de Porta Nova');
      assert.ok(alarmRes.surfaceFiles.includes('.agents/scripts/custom-gate.mjs'));
      assert.ok(alarmRes.surfaceFiles.includes('.agent/scripts/legacy-guard.mjs'));
      assert.equal(alarmRes.surfaceFiles.includes('.agents/skills/demo/scripts/helper.mjs'), false);

      const tmPath = path.join(agentScriptsDir, 'workspace', 'kb', 'THREAT_MODEL.md');
      fs.appendFileSync(
        tmPath,
        '\n| TM-GOV-01 | CWE-78 Harness Tamper | Crítico | Validar scripts de governança | `.agents/scripts/custom-gate.mjs` |\n',
        'utf8',
      );
      const syncRes = verifyThreatSurfaceAndVaccines(agentScriptsDir, { sync: true });
      assert.equal(syncRes.ok, true, `Vacina em .agents/scripts/ deve ser aceita: ${JSON.stringify(syncRes.errors)}`);
      assert.equal(verifyThreatSurfaceAndVaccines(agentScriptsDir).ok, true);
    } finally {
      fs.rmSync(agentScriptsDir, { recursive: true, force: true });
    }
  });

  it('Cenário 6 (Regressão Goldfish): exclui arquivos de superfície deletados no working tree (unstaged) antes do commit', () => {
    const repoDir = createTempProject({
      'src/api/orders.ts': 'export const ok = true;\n',
    });
    try {
      execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 'test@local'], { cwd: repoDir, stdio: 'ignore' });
      execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, stdio: 'ignore' });
      const beforeDel = verifyThreatSurfaceAndVaccines(repoDir, { sync: true });
      assert.ok(beforeDel.surfaceFiles.includes('src/api/orders.ts'));

      fs.rmSync(path.join(repoDir, 'src', 'api', 'orders.ts'), { force: true });
      const afterUnstagedDel = verifyThreatSurfaceAndVaccines(repoDir);
      assert.equal(afterUnstagedDel.surfaceFiles.includes('src/api/orders.ts'), false, 'Deleção unstaged não deve permanecer em surfaceFiles');
      const synced = verifyThreatSurfaceAndVaccines(repoDir, { sync: true });
      assert.equal(synced.ok, true);
      assert.equal(verifyThreatSurfaceAndVaccines(repoDir).ok, true);
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it('Cenário 7 (BDD-11 / GF-11): consumo unificado de aegis-project-topology em monorepo pnpm e integração Flutter integration_test', async () => {
    const { detectAllProjectStacks } = await import('../../bin/init-harness.mjs');
    const { syncDetectedStacksToConfig } = await import('../../templates/scripts/audit-verify.mjs');
    const { checkLockfileSync } = await import('../../templates/scripts/check-lockfile-sync.mjs');
    const { classifyMutationTarget, isTestFileRelPath } = await import('../../templates/scripts/aegis-diff-mutator.mjs');
    const { detectTestOnlyExports } = await import('../../templates/scripts/goldfish-verifier.mjs');
    const { analyzeTestDiffIntegrity } = await import('../../templates/scripts/test-integrity-guard.mjs');

    const monoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-bdd11-mono-'));
    try {
      fs.mkdirSync(path.join(monoDir, 'services', 'billing'), { recursive: true });
      fs.mkdirSync(path.join(monoDir, 'services', 'worker-py'), { recursive: true });
      fs.writeFileSync(path.join(monoDir, 'pnpm-workspace.yaml'), 'packages:\n  - "services/*"\n', 'utf8');
      fs.writeFileSync(path.join(monoDir, 'package.json'), JSON.stringify({ name: 'mono-root', private: true }), 'utf8');
      fs.writeFileSync(
        path.join(monoDir, 'services', 'billing', 'package.json'),
        JSON.stringify({ name: '@mono/billing', scripts: { test: 'vitest run' } }),
        'utf8',
      );
      fs.writeFileSync(path.join(monoDir, 'services', 'worker-py', 'pyproject.toml'), '[project]\nname = "worker"\n', 'utf8');
      fs.writeFileSync(path.join(monoDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n', 'utf8');

      const stacks = detectAllProjectStacks(monoDir);
      assert.ok(stacks.some((s) => s.stackSummary.includes('services/billing')), 'init-harness descobre services/billing via pnpm-workspace');
      assert.ok(stacks.some((s) => s.stackSummary.includes('services/worker-py')), 'init-harness descobre services/worker-py via pnpm-workspace');

      const cfgPath = path.join(monoDir, 'harness.config.json');
      fs.writeFileSync(cfgPath, JSON.stringify({ gates: [{ name: 'Root', command: 'node --test' }] }), 'utf8');
      const addedGates = syncDetectedStacksToConfig(monoDir, cfgPath);
      assert.ok(addedGates.some((g) => g.command === 'npm --prefix services/billing test'), 'audit-verify autoSync descobre services/billing');
      assert.ok(addedGates.some((g) => g.command === 'pytest services/worker-py'), 'audit-verify autoSync descobre services/worker-py');

      const lockRes = checkLockfileSync(monoDir);
      assert.equal(lockRes.ok, true, `check-lockfile-sync não deve quebrar em services/worker-py sem package.json: ${JSON.stringify(lockRes.errors)}`);
    } finally {
      fs.rmSync(monoDir, { recursive: true, force: true });
    }

    // Flutter integration_test/*.dart (mesmo sem sufixo _test.dart) reconhecido como teste nos 3 módulos!
    const flutterTestRel = 'integration_test/checkout_flow.dart';
    assert.equal(isTestFileRelPath(flutterTestRel), true, 'aegis-diff-mutator reconhece integration_test/*.dart');
    assert.equal(classifyMutationTarget(flutterTestRel).eligible, false, 'aegis-diff-mutator exclui integration_test/*.dart de mutação de prod');

    const flutterSandbox = createTempProject({
      [flutterTestRel]: 'void runCheckoutHelper() {}\n',
    });
    try {
      const flutterDiff = `+++ b/${flutterTestRel}\n@@ -0,0 +1,2 @@\n+void runCheckoutHelper() {}\n+  testWidgets("flow", (tester) async {}, skip: true);\n`;
      assert.deepEqual(detectTestOnlyExports(flutterSandbox, flutterDiff), [], 'goldfish-verifier não acusa export órfão em integration_test/*.dart');
      const tamperRes = analyzeTestDiffIntegrity({ repoRoot: flutterSandbox, diffText: flutterDiff });
      assert.equal(tamperRes.ok, false, 'test-integrity-guard audita skip em integration_test/*.dart via classifyRepoFile');
    } finally {
      fs.rmSync(flutterSandbox, { recursive: true, force: true });
    }
  });

  it('Cenário 8 (BDD-12 / GF-03): expande aegis-surface-hash (.opencode/plugins, .husky, .githooks, .mcp.json, repo-fonte Aegis) excluindo fallback-cache e valida TM-06', () => {
    // 1. Repositório consumidor: monitora .opencode/plugins, .husky, .githooks, .mcp.json, .cursor/mcp.json, .claude/settings.json; ignora fallback-cache e bin/www
    const consumerDir = createTempProject({
      'skills/fallback-cache/api/auth-helper.mjs': 'export const cached = 1;\n',
      'bin/www': '#!/usr/bin/env node\n',
      '.opencode/plugins/aegis-guard.mjs': 'export default {};\n',
      '.husky/pre-commit': 'echo ok\n',
      '.githooks/pre-push': 'echo ok\n',
      '.mcp.json': '{"mcpServers":{}}\n',
      '.cursor/mcp.json': '{"mcpServers":{}}\n',
      '.claude/settings.json': '{"hooks":{}}\n',
      '.claude/agents/reviewer.md': '# agent\n',
    });
    try {
      const consumerRes = verifyThreatSurfaceAndVaccines(consumerDir);
      assert.equal(consumerRes.ok, false, 'Deve disparar Alarme de Porta Nova para hooks/plugins/mcp');
      assert.equal(consumerRes.surfaceFiles.includes('skills/fallback-cache/api/auth-helper.mjs'), false, 'fallback-cache nunca entra no hash');
      assert.equal(consumerRes.surfaceFiles.includes('bin/www'), false, 'GF-03: bin/www em repo consumidor não é monitorado como motor Aegis');
      assert.equal(consumerRes.surfaceFiles.includes('.claude/agents/reviewer.md'), false, '.claude/agents continua ignorado');
      for (const expected of ['.opencode/plugins/aegis-guard.mjs', '.husky/pre-commit', '.githooks/pre-push', '.mcp.json', '.cursor/mcp.json', '.claude/settings.json']) {
        assert.ok(consumerRes.surfaceFiles.includes(expected), `Deve monitorar ${expected}`);
      }
    } finally {
      fs.rmSync(consumerDir, { recursive: true, force: true });
    }

    // 2. Repositório-fonte Aegis (sources.manifest.json + templates/AGENTS.template.md): monitora bin/init-harness.mjs, bin/mcp-setup.mjs, bin/lib/*.mjs e templates/scripts/*.mjs
    const aegisSrcSim = createTempProject({
      'sources.manifest.json': '{"skills":[]}\n',
      'templates/AGENTS.template.md': '# Template\n',
      'bin/init-harness.mjs': 'export const init = 1;\n',
      'bin/mcp-setup.mjs': 'export const mcp = 1;\n',
      'bin/lib/git-hooks.mjs': 'export const hooks = 1;\n',
      'templates/scripts/audit-verify.mjs': 'export const verify = 1;\n',
      'skills/fallback-cache/sec/route.ts': 'export const ignored = 1;\n',
    });
    try {
      const srcRes = verifyThreatSurfaceAndVaccines(aegisSrcSim);
      for (const expected of ['bin/init-harness.mjs', 'bin/mcp-setup.mjs', 'bin/lib/git-hooks.mjs', 'templates/scripts/audit-verify.mjs']) {
        assert.ok(srcRes.surfaceFiles.includes(expected), `Repo-fonte Aegis deve monitorar ${expected}`);
      }
      assert.equal(srcRes.surfaceFiles.includes('skills/fallback-cache/sec/route.ts'), false, 'fallback-cache ignorado também no repo-fonte');
    } finally {
      fs.rmSync(aegisSrcSim, { recursive: true, force: true });
    }

    // 3. Repositório real do Aegis possui TM-06 vinculado a esta vacina e aegis-surface-hash válido
    const realRepoRes = verifyThreatSurfaceAndVaccines(REPO_ROOT);
    assert.equal(realRepoRes.ok, true, `THREAT_MODEL.md do repositório Aegis deve estar sincronizado e válido: ${JSON.stringify(realRepoRes.errors)}`);
    const realTm = fs.readFileSync(path.join(REPO_ROOT, 'workspace', 'kb', 'THREAT_MODEL.md'), 'utf8');
    assert.match(realTm, /^\|\s*TM-06\s*\|.*tests\/governance\/threat-surface-vaccine\.test\.mjs/m, 'TM-06 deve estar registrado e vinculado à vacina real');
  });
});
