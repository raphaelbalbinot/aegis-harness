import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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
});
