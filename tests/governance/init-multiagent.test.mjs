import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { copyTemplateScripts, detectProjectStack } from '../../bin/init-harness.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const INIT_SCRIPT_MJS = path.join(REPO_ROOT, 'bin', 'init-harness.mjs');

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

  it('Deve instalar motor Node.js + apenas os 2 analisadores AST Python em projeto Python e preservar .github sem --force (BDD-01, BDD-02, F-30)', () => {
    const sharedScripts = fs.readdirSync(path.join(sharedDir, 'scripts'));
    assert.equal(sharedScripts.some((f) => f.endsWith('.py')), false, 'BDD-01: projeto JS/TS não deve receber nenhum .py em scripts/');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-test-py-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'requirements.txt'), 'pytest\n', 'utf8');
      const customWorkflow = path.join(tmpDir, '.github', 'workflows', 'audit.yml');
      fs.mkdirSync(path.dirname(customWorkflow), { recursive: true });
      fs.writeFileSync(customWorkflow, '# custom-preserved-workflow\n', 'utf8');

      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', tmpDir, '--offline', '--skip-global-duplicates'], { stdio: 'ignore' });
      const cfg = JSON.parse(fs.readFileSync(path.join(tmpDir, 'harness.config.json'), 'utf8'));
      assert.equal(cfg.language, 'python', 'Linguagem Python detectada');
      assert.equal(cfg.gates.some((g) => /audit-verify/i.test(g.command)), false, 'BDD-01/GF-01: nenhum gate pode invocar audit-verify.mjs');
      assert.ok(cfg.gates.some((g) => g.command === 'node scripts/check-lockfile-sync.mjs'), 'BDD-01: gate lockfile Node');
      assert.ok(cfg.gates.some((g) => g.command.includes('scan-clean-code.mjs')), 'BDD-01: gate Clean Code Node');
      assert.ok(cfg.gates.some((g) => g.command === 'python scripts/check-architecture-boundaries.py'), 'BDD-01: gate AST boundaries Python');
      assert.ok(cfg.gates.some((g) => g.command === 'python scripts/check-dead-code.py'), 'BDD-01: gate AST dead-code Python');
      const pyScripts = fs.readdirSync(path.join(tmpDir, 'scripts')).filter((f) => f.endsWith('.py')).sort();
      assert.deepEqual(pyScripts, ['check-architecture-boundaries.py', 'check-dead-code.py'], 'BDD-02: projeto Python recebe apenas os 2 analisadores AST');
      assert.ok(fs.existsSync(path.join(tmpDir, 'scripts', 'aegis-hook-guard.mjs')), 'Motor Node.js instalado em projeto Python');
      assert.equal(fs.existsSync(path.join(tmpDir, 'scripts', 'aegis-hook-guard.py')), false, 'Espelho Python do motor não existe mais');
      assert.match(fs.readFileSync(customWorkflow, 'utf8'), /custom-preserved-workflow/, 'F-30: não pode sobrescrever .github sem --force');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
  
  it('Deve consolidar Mantis e Hubs (14 Hubs + database-hub + skill-studio + limpeza RETIRED_SKILLS)', () => {
    const skillsDir = path.join(sharedDir, '.agents', 'skills');
    assert.ok(fs.existsSync(path.join(skillsDir, 'mantis-meta-agent')), 'Mantis Hub existe');
    assert.ok(fs.existsSync(path.join(skillsDir, 'mantis-meta-agent', 'references', 'mantis-plan.md')), 'Sub-skill movida para references');
    assert.ok(fs.existsSync(path.join(skillsDir, 'using-agent-skills', 'references', 'accessibility-engineering.md')), 'Hub using-agent-skills consolidado');
    assert.ok(fs.existsSync(path.join(skillsDir, 'skill-studio', 'SKILL.md')), 'Hub soberano skill-studio instalado');
    assert.ok(fs.existsSync(path.join(skillsDir, 'skill-studio', 'references', 'skill-creator.md')), 'skill-creator consolidado em skill-studio/references');
    assert.ok(fs.existsSync(path.join(skillsDir, 'database-hub', 'SKILL.md')), 'Hub soberano database-hub instalado');
    assert.ok(fs.existsSync(path.join(skillsDir, 'database-hub', 'references', 'postgres.md')), 'Postgres (timescale/pg-aiguide) consolidado em database-hub');
    assert.ok(fs.existsSync(path.join(skillsDir, 'database-hub', 'references', 'mariadb-query-optimization.md')), 'MariaDB consolidado em database-hub');
    assert.ok(fs.existsSync(path.join(skillsDir, 'database-hub', 'references', 'mysql.md')), 'MySQL (PlanetScale) consolidado em database-hub');
    assert.ok(fs.existsSync(path.join(skillsDir, 'database-hub', 'references', 'prisma-cli.md')), 'Prisma consolidado em database-hub');
    assert.ok(fs.existsSync(path.join(skillsDir, 'database-hub', 'references', 'firebase-firestore.md')), 'Firebase consolidado em database-hub');
    assert.ok(fs.existsSync(path.join(skillsDir, 'safe-anything', 'SKILL.md')), 'Hub safe-anything instalado (fallback offline)');
    assert.ok(fs.existsSync(path.join(skillsDir, 'deep-research', 'SKILL.md')), 'Hub deep-research instalado (fallback offline)');
    assert.equal(fs.existsSync(path.join(skillsDir, 'mcp-ecosystem-guide')), false, 'Skill aposentada removida');
    assert.equal(fs.existsSync(path.join(skillsDir, 'skill-inspector')), false, 'Hub antigo skill-inspector aposentado e substituido por skill-studio');
  });

  it('Deve atualizar scripts com --upgrade preservando docs/PRD.md, THREAT_MODEL.md e migrando hooks/gates legados Python para Node (BDD-04)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-upgrade-test-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({ name: 'upgrade-app' }), 'utf8');
      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', tmpDir, '--offline'], { stdio: 'pipe' });
      const prdPath = path.join(tmpDir, 'docs', 'PRD.md');
      const tmPath = path.join(tmpDir, 'workspace', 'kb', 'THREAT_MODEL.md');
      const cfgPath = path.join(tmpDir, 'harness.config.json');
      const hooksPath = path.join(tmpDir, '.agents', 'hooks.json');
      const preCommitPath = path.join(tmpDir, '.git', 'hooks', 'pre-commit');
      const scriptPath = path.join(tmpDir, 'scripts', 'audit-verify.mjs');
      const legacyInspectorDir = path.join(tmpDir, '.agents', 'skills', 'skill-inspector');
      fs.mkdirSync(legacyInspectorDir, { recursive: true });
      fs.writeFileSync(path.join(legacyInspectorDir, 'SKILL.md'), '# legacy\n', 'utf8');
      fs.mkdirSync(path.dirname(preCommitPath), { recursive: true });
      fs.writeFileSync(preCommitPath, '#!/usr/bin/env sh\nexec python scripts/aegis-hook-guard.py --pre-commit\n', 'utf8');
      fs.writeFileSync(prdPath, '# CUSTOM PRD\n', 'utf8');
      fs.writeFileSync(tmPath, '<!-- custom-tm -->\n', 'utf8');
      fs.writeFileSync(cfgPath, JSON.stringify({ custom: true, gates: [{ name: 'Lockfile', command: 'python scripts/check-lockfile-sync.py' }] }), 'utf8');
      fs.writeFileSync(hooksPath, JSON.stringify({ hooks: { PreToolUse: [{ command: 'python scripts/aegis-hook-guard.py' }] } }), 'utf8');
      fs.writeFileSync(scriptPath, '// outdated script\n', 'utf8');

      const out = execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', tmpDir, '--upgrade', '--runtime', 'python', '--offline'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      assert.equal(fs.readFileSync(prdPath, 'utf8'), '# CUSTOM PRD\n');
      assert.equal(fs.readFileSync(tmPath, 'utf8'), '<!-- custom-tm -->\n');
      assert.equal(fs.existsSync(legacyInspectorDir), false, 'Deve remover skill-inspector legado no --upgrade via RETIRED_SKILLS');
      assert.ok(fs.existsSync(path.join(tmpDir, '.agents', 'skills', 'skill-studio', 'references', 'skill-creator.md')), 'Deve instalar skill-studio com skill-creator no --upgrade');
      const upgradedCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      assert.equal(upgradedCfg.custom, true, 'Deve preservar chaves customizadas do harness.config.json');
      assert.ok(upgradedCfg.gates.some((g) => g.command === 'node scripts/check-lockfile-sync.mjs'), 'Deve migrar gate legado .py para .mjs no --upgrade');
      assert.match(fs.readFileSync(hooksPath, 'utf8'), /aegis-hook-guard\.mjs/, 'GF-03: deve migrar .agents/hooks.json para .mjs no --upgrade');
      const migratedPreCommit = fs.readFileSync(preCommitPath, 'utf8');
      assert.match(migratedPreCommit, /aegis-hook-guard\.mjs --pre-commit/, 'BDD-04: deve migrar .git/hooks/pre-commit para Node.js');
      assert.doesNotMatch(migratedPreCommit, /aegis-hook-guard\.py/, 'BDD-04: .git/hooks/pre-commit não deve conter referência Python');
      assert.match(fs.readFileSync(scriptPath, 'utf8'), /verifyThreatSurfaceAndVaccines/);
      assert.match(out, /--runtime python.*depreciado/i, 'BDD-04: --runtime python deve emitir aviso de depreciação');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Deve detectar automaticamente monorepo backend Python + frontend Node/TS e copiar os 2 analisadores AST Python (BDD-03)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-monorepo-test-'));
    try {
      fs.mkdirSync(path.join(tmpDir, 'backend'), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, 'frontend'), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, 'backend', 'pyproject.toml'), '[project]\nname = "api"\n', 'utf8');
      fs.writeFileSync(path.join(tmpDir, 'frontend', 'package.json'), JSON.stringify({ dependencies: { react: '^19.0.0' } }), 'utf8');
      fs.writeFileSync(path.join(tmpDir, 'frontend', 'tsconfig.json'), '{}', 'utf8');

      const nodeStack = detectProjectStack(tmpDir);
      assert.equal(nodeStack.language, 'polyglot');
      assert.equal(nodeStack.hasPython, true, 'Monorepo poliglota com Python deve marcar hasPython: true');
      assert.match(nodeStack.stackSummary, /PYTHON \(backend\)/);
      assert.match(nodeStack.stackSummary, /React \(frontend\)/);
      assert.ok(nodeStack.gates.some((g) => g.command === 'pytest backend'));
      assert.ok(nodeStack.gates.some((g) => g.command === 'npm --prefix frontend test'));

      copyTemplateScripts(tmpDir, { force: true, hasPython: nodeStack.hasPython });
      const pyScripts = fs.readdirSync(path.join(tmpDir, 'scripts')).filter((f) => f.endsWith('.py')).sort();
      assert.deepEqual(pyScripts, ['check-architecture-boundaries.py', 'check-dead-code.py'], 'BDD-03: monorepo com Python recebe os 2 analisadores AST');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Deve detectar Flutter, Dart puro (sem falso positivo em comentário), Kotlin vs Java, Swift e C#/.NET + Auto-Sync aditivo', async () => {
    const { syncDetectedStacksToConfig } = await import('../../templates/scripts/audit-verify.mjs');
    const cases = [
      { file: 'pubspec.yaml', content: 'name: app\ndependencies:\n  flutter:\n    sdk: flutter\n', lang: 'dart', cmd: 'flutter test' },
      { file: 'pubspec.yaml', content: 'name: cli\n# flutter:\n#   sdk: flutter\n', lang: 'dart', cmd: 'dart test' },
      { file: 'build.gradle.kts', content: 'plugins { kotlin("jvm") version "2.0.0" }\n', lang: 'kotlin', cmd: 'gradle test' },
      { file: 'build.gradle.kts', content: 'plugins { java }\n', lang: 'java', cmd: 'gradle test' },
      { file: 'Package.swift', content: '// swift-tools-version: 5.9\n', lang: 'swift', cmd: 'swift test' },
      { file: 'App.csproj', content: '<Project Sdk="Microsoft.NET.Sdk"></Project>\n', lang: 'csharp', cmd: 'dotnet test' },
    ];
    for (const c of cases) {
      const stackDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-stack-'));
      try {
        fs.writeFileSync(path.join(stackDir, c.file), c.content, 'utf8');
        const nodeStack = detectProjectStack(stackDir);
        assert.equal(nodeStack.language, c.lang, `Node detect ${c.file}`);
        assert.equal(nodeStack.hasPython, false, `Stack ${c.lang} não deve ativar hasPython`);
        assert.ok(nodeStack.gates.some((g) => g.command === c.cmd), `Node gate ${c.cmd}`);
      } finally {
        fs.rmSync(stackDir, { recursive: true, force: true });
      }
    }

    const monoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-autosync-'));
    try {
      const cfgPath = path.join(monoDir, 'harness.config.json');
      fs.writeFileSync(cfgPath, JSON.stringify({ gates: [{ name: 'Pytest', command: 'pytest' }] }), 'utf8');
      fs.mkdirSync(path.join(monoDir, 'frontend'), { recursive: true });
      fs.writeFileSync(path.join(monoDir, 'frontend', 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' } }), 'utf8');
      const added = syncDetectedStacksToConfig(monoDir, cfgPath);
      assert.equal(added.length, 1);
      assert.equal(added[0].command, 'npm --prefix frontend test');
      const updated = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      assert.equal(updated.gates.length, 2, 'Auto-sync deve preservar gates existentes e apenas adicionar novos');
    } finally {
      fs.rmSync(monoDir, { recursive: true, force: true });
    }
  });

  it('Deve fazer setup transparente e não-destrutivo de MCPs (zero-key only, sem duplicar global, --setup-mcp isolado)', async () => {
    const { mergeMcpConfig, setupRecommendedMcps } = await import('../../bin/mcp-setup.mjs');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-mcp-test-'));
    try {
      const fakeGlobal = path.join(tmpDir, 'global', 'mcp_config.json');
      const projDir = path.join(tmpDir, 'proj');
      fs.mkdirSync(projDir, { recursive: true });

      const pureRes = mergeMcpConfig({ mcpServers: { custom: { command: 'x' } } }, { mcpServers: { 'chrome-devtools-mcp': { command: 'npx' }, 'brave-search': { command: 'npx' } } });
      assert.ok(pureRes.merged.mcpServers.custom, 'Preserva MCP customizado');
      assert.ok(pureRes.merged.mcpServers['chrome-devtools-mcp'], 'Adiciona MCP zero-key');
      assert.equal(pureRes.merged.mcpServers['brave-search'], undefined, 'Nunca auto-ativa brave-search');

      setupRecommendedMcps({ harnessRoot: REPO_ROOT, targetDir: projDir, agentHost: 'all', setupMcp: false, mcpGlobalPath: fakeGlobal });
      assert.equal(fs.existsSync(fakeGlobal), false, 'Sem --setup-mcp não cria config global');
      const claudeMcp = JSON.parse(fs.readFileSync(path.join(projDir, '.mcp.json'), 'utf8'));
      assert.equal(claudeMcp.mcpServers['sequential-thinking'], undefined);
      assert.ok(claudeMcp.mcpServers['chrome-devtools-mcp']);
      assert.equal(claudeMcp.mcpServers['brave-search'], undefined);

      fs.mkdirSync(path.dirname(fakeGlobal), { recursive: true });
      fs.writeFileSync(fakeGlobal, JSON.stringify({ mcpServers: { 'my-custom-mcp': { command: 'echo' } } }), 'utf8');
      setupRecommendedMcps({ harnessRoot: REPO_ROOT, targetDir: projDir, agentHost: 'antigravity', setupMcp: true, mcpGlobalPath: fakeGlobal });
      const updatedGlobal = JSON.parse(fs.readFileSync(fakeGlobal, 'utf8'));
      assert.ok(updatedGlobal.mcpServers['my-custom-mcp'], 'Preserva MCP customizado no global');
      assert.equal(updatedGlobal.mcpServers['sequential-thinking'], undefined);
      assert.ok(updatedGlobal.mcpServers['chrome-devtools-mcp']);

      const pluginGlobal = path.join(tmpDir, 'plugin-env', 'mcp_config.json');
      fs.mkdirSync(path.join(tmpDir, 'plugin-env', 'mcp', 'chrome-devtools-mcp'), { recursive: true });
      const pluginRes = setupRecommendedMcps({ harnessRoot: REPO_ROOT, targetDir: projDir, agentHost: 'antigravity', setupMcp: false, mcpGlobalPath: pluginGlobal });
      assert.deepEqual(pluginRes.missingGlobal, [], 'Detecta MCP ativo via plugin em ~/.gemini/antigravity/mcp/');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
