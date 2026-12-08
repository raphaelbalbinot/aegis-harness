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
});
