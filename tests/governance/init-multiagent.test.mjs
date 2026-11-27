import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { detectProjectStack } from '../../bin/init-harness.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const INIT_SCRIPT_MJS = path.join(REPO_ROOT, 'bin', 'init-harness.mjs');
const INIT_SCRIPT_PY = path.join(REPO_ROOT, 'bin', 'init-harness.py');

describe('Aegis Harness v2.0 — Multi-Agent & Multi-OS Bootstrapper (Fatia 4)', () => {
  let sharedDir;

  before(() => {
    // 1 Full install to test heavy assertions (Windows performance fix)
    sharedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-test-shared-'));
    fs.writeFileSync(path.join(sharedDir, 'package.json'), JSON.stringify({ name: 'shared-app', version: '1.0.0' }));
    execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', sharedDir, '--offline', '--skip-global-duplicates'], { stdio: 'ignore' });
  });

  after(() => {
    if (sharedDir) fs.rmSync(sharedDir, { recursive: true, force: true });
  });

  it('Deve instalar AGENTS.md, subagentes e scripts Multi-OS (Idempotência)', () => {
    // Verifica arquivos na instalação compartilhada
    assert.ok(fs.existsSync(path.join(sharedDir, 'AGENTS.md')), 'AGENTS.md criado');
    assert.ok(fs.existsSync(path.join(sharedDir, '.claude', 'agents', 'goldfish-auditor.md')), 'goldfish-auditor criado');
    
    // Verifica idempotência
    const stat1 = fs.statSync(path.join(sharedDir, 'AGENTS.md'));
    execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', sharedDir, '--offline', '--skip-global-duplicates'], { stdio: 'ignore' });
    const stat2 = fs.statSync(path.join(sharedDir, 'AGENTS.md'));
    assert.equal(stat1.mtimeMs, stat2.mtimeMs, 'Não deve sobrescrever sem --force');
  });

  it('Deve suportar detecção de stack PHP e Python e gerar gates corretos', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-test-php-'));
    fs.writeFileSync(path.join(tmpDir, 'composer.json'), JSON.stringify({ name: 'php-app' }));
    execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', tmpDir, '--offline', '--skip-global-duplicates'], { stdio: 'ignore' });
    const cfg = JSON.parse(fs.readFileSync(path.join(tmpDir, 'harness.config.json'), 'utf-8'));
    assert.equal(cfg.language, 'php', 'Linguagem PHP detectada');
    assert.ok(cfg.gates.some(g => g.name === 'Composer Validate'), 'Gate PHP configurado');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('Deve suportar execução via init-harness.py de forma equivalente e preservar .github sem --force (F-30)', () => {
    assert.ok(fs.existsSync(INIT_SCRIPT_PY), 'bin/init-harness.py deve existir');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-test-py-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'requirements.txt'), 'pytest\n', 'utf8');
      const customWorkflow = path.join(tmpDir, '.github', 'workflows', 'audit.yml');
      fs.mkdirSync(path.dirname(customWorkflow), { recursive: true });
      fs.writeFileSync(customWorkflow, '# custom-preserved-workflow\n', 'utf8');

      execFileSync('python', [INIT_SCRIPT_PY, '--target', tmpDir, '--offline', '--skip-global-duplicates'], { stdio: 'ignore' });
      const cfg = JSON.parse(fs.readFileSync(path.join(tmpDir, 'harness.config.json'), 'utf8'));
      assert.equal(cfg.language, 'python', 'Linguagem Python detectada pelo script python');
      assert.ok(fs.existsSync(path.join(tmpDir, 'scripts', 'aegis-hook-guard.py')), 'Deve copiar scripts Python para scripts/');
      assert.match(fs.readFileSync(customWorkflow, 'utf8'), /custom-preserved-workflow/, 'F-30: não pode sobrescrever .github sem --force');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
  
  it('Deve consolidar Mantis e Hubs (11 Hubs)', () => {
    const skillsDir = path.join(sharedDir, '.agents', 'skills');
    assert.ok(fs.existsSync(path.join(skillsDir, 'mantis-meta-agent')), 'Mantis Hub existe');
    assert.ok(fs.existsSync(path.join(skillsDir, 'mantis-meta-agent', 'references', 'mantis-plan.md')), 'Sub-skill movida para references');
    assert.ok(fs.existsSync(path.join(skillsDir, 'using-agent-skills', 'references', 'accessibility-engineering.md')), 'Hub using-agent-skills consolidado');
  });

  it('Deve atualizar scripts com --upgrade preservando docs/PRD.md, THREAT_MODEL.md e harness.config.json (Node + Python)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-upgrade-test-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({ name: 'upgrade-app' }), 'utf8');
      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', tmpDir, '--offline'], { stdio: 'pipe' });
      const prdPath = path.join(tmpDir, 'docs', 'PRD.md');
      const tmPath = path.join(tmpDir, 'workspace', 'kb', 'THREAT_MODEL.md');
      const cfgPath = path.join(tmpDir, 'harness.config.json');
      const scriptPath = path.join(tmpDir, 'scripts', 'audit-verify.mjs');
      fs.writeFileSync(prdPath, '# CUSTOM PRD\n', 'utf8');
      fs.writeFileSync(tmPath, '<!-- custom-tm -->\n', 'utf8');
      fs.writeFileSync(cfgPath, '{"custom":true}\n', 'utf8');
      fs.writeFileSync(scriptPath, '// outdated script\n', 'utf8');

      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', tmpDir, '--upgrade', '--offline'], { stdio: 'pipe' });
      assert.equal(fs.readFileSync(prdPath, 'utf8'), '# CUSTOM PRD\n');
      assert.equal(fs.readFileSync(tmPath, 'utf8'), '<!-- custom-tm -->\n');
      const upgradedCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      assert.equal(upgradedCfg.custom, true, 'Deve preservar chaves customizadas do harness.config.json');
      assert.ok(Array.isArray(upgradedCfg.gates) && upgradedCfg.gates.length > 0, 'Deve preencher gates ausentes no --upgrade v1->v2');
      assert.match(fs.readFileSync(scriptPath, 'utf8'), /verifyThreatSurfaceAndVaccines/);

      fs.writeFileSync(scriptPath, '// outdated again\n', 'utf8');
      execFileSync('python', [INIT_SCRIPT_PY, '--target', tmpDir, '--upgrade', '--offline'], { stdio: 'pipe' });
      assert.equal(fs.readFileSync(prdPath, 'utf8'), '# CUSTOM PRD\n');
      assert.match(fs.readFileSync(scriptPath, 'utf8'), /verifyThreatSurfaceAndVaccines/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Deve detectar automaticamente monorepo backend Python + frontend Node/TS em Node e Python', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-monorepo-test-'));
    try {
      fs.mkdirSync(path.join(tmpDir, 'backend'), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, 'frontend'), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, 'backend', 'pyproject.toml'), '[project]\nname = "api"\n', 'utf8');
      fs.writeFileSync(path.join(tmpDir, 'frontend', 'package.json'), JSON.stringify({ dependencies: { react: '^19.0.0' } }), 'utf8');
      fs.writeFileSync(path.join(tmpDir, 'frontend', 'tsconfig.json'), '{}', 'utf8');

      const nodeStack = detectProjectStack(tmpDir);
      assert.equal(nodeStack.language, 'polyglot');
      assert.match(nodeStack.stackSummary, /PYTHON \(backend\)/);
      assert.match(nodeStack.stackSummary, /React \(frontend\)/);
      assert.ok(nodeStack.gates.some((g) => g.command === 'pytest backend'));
      assert.ok(nodeStack.gates.some((g) => g.command === 'npm --prefix frontend test'));

      const pyOut = execFileSync(
        'python',
        ['-c', 'import json, sys; from pathlib import Path; sys.path.insert(0, "bin"); import importlib; m = importlib.import_module("init-harness"); print(json.dumps(m.detect_project_stack(Path(sys.argv[1]))))', tmpDir],
        { cwd: REPO_ROOT, encoding: 'utf8' }
      );
      const pyStack = JSON.parse(pyOut);
      assert.equal(pyStack.language, 'polyglot');
      assert.match(pyStack.stackSummary, /PYTHON \(backend\)/);
      assert.ok(pyStack.gates.some((g) => g.command === 'pytest backend'));
      assert.ok(pyStack.gates.some((g) => g.command === 'npm --prefix frontend test'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
