import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  consolidateSkillHubs,
  copyTemplateScripts,
  detectProjectStack,
} from '../../bin/init-harness.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const INIT_SCRIPT_MJS = path.join(REPO_ROOT, 'bin', 'init-harness.mjs');

describe('Aegis Harness v2.4 — Skills Sync, Hubs, Multi-Stack & MCP Setup (BDD-04)', () => {
  let sharedDir;

  before(() => {
    // 1 Full E2E install without --skip-skills to validate complete skill hubs & motor copy
    sharedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-test-shared-'));
    fs.writeFileSync(path.join(sharedDir, 'package.json'), JSON.stringify({ name: 'shared-app', version: '1.0.0' }));
    execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', sharedDir, '--offline', '--skip-global-duplicates'], { stdio: 'ignore' });
  });

  after(() => {
    if (sharedDir) fs.rmSync(sharedDir, { recursive: true, force: true });
  });

  it('Deve instalar AGENTS.md, subagentes, motor em .agents/scripts/ (sem FinOps por padrão, com clean-code-polyglot e finops-ide-adapters) e version 2.4.0 (Idempotência, BDD-08, GF-02, GF-06)', () => {
    assert.ok(fs.existsSync(path.join(sharedDir, 'AGENTS.md')), 'AGENTS.md criado');
    assert.ok(fs.existsSync(path.join(sharedDir, '.claude', 'agents', 'goldfish-auditor.md')), 'goldfish-auditor criado');
    assert.equal(fs.existsSync(path.join(sharedDir, 'scripts')), false, 'BDD-08: root scripts/ não deve ser criado por padrão');
    assert.ok(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'audit-verify.mjs')), 'audit-verify.mjs instalado em .agents/scripts/');
    assert.ok(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'hallmark-ui-sensor.mjs')), 'hallmark-ui-sensor.mjs instalado em .agents/scripts/');
    assert.ok(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'scan-clean-code.mjs')), 'scan-clean-code.mjs instalado em .agents/scripts/');
    assert.ok(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'clean-code-polyglot.mjs')), 'GF-06: clean-code-polyglot.mjs instalado em .agents/scripts/');
    assert.ok(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'aegis-runtime-core.mjs')), 'GF-02: aegis-runtime-core.mjs instalado sem --with-finops');
    assert.ok(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'aegis-test-cache.mjs')), 'GF-08: aegis-test-cache.mjs instalado automaticamente em .agents/scripts/');
    assert.ok(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'blast-radius-polyglot.mjs')), 'GF-02: blast-radius-polyglot.mjs instalado sem --with-finops');
    assert.ok(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'finops-ide-adapters.mjs')), 'GF-02: finops-ide-adapters.mjs instalado sem --with-finops');
    assert.equal(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'compare-roi.mjs')), false, 'Sem --with-finops não instala compare-roi.mjs');
    assert.ok(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'aegis-commit.mjs')), 'GF-03: aegis-commit.mjs é script core instalado mesmo sem --with-finops');
    assert.ok(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'aegis-overrides.mjs')), 'GF-03: aegis-overrides.mjs é script core instalado mesmo sem --with-finops');
    assert.equal(fs.existsSync(path.join(sharedDir, 'configs', 'finops-pricing.json')), false, 'Sem --with-finops não cria configs/finops-pricing.json');
    assert.equal(fs.existsSync(path.join(sharedDir, 'docs', 'FINOPS_HISTORY.md')), false, 'Sem --with-finops não cria docs/FINOPS_HISTORY.md');

    const cfg = JSON.parse(fs.readFileSync(path.join(sharedDir, 'harness.config.json'), 'utf8'));
    assert.equal(cfg.version, '2.4.0', 'harness.config.json deve registrar version 2.4.0');
    assert.equal(cfg.cleanCodeProfile, 'general', 'harness.config.json deve registrar cleanCodeProfile general');

    // Verifica idempotência
    const stat1 = fs.statSync(path.join(sharedDir, 'AGENTS.md'));
    execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', sharedDir, '--offline', '--skip-global-duplicates', '--skip-skills'], { stdio: 'ignore' });
    const stat2 = fs.statSync(path.join(sharedDir, 'AGENTS.md'));
    assert.equal(stat1.mtimeMs, stat2.mtimeMs, 'Não deve sobrescrever sem --force');
  });

  it('Deve suportar detecção de stack PHP e Python e gerar gates corretos', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-test-php-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'composer.json'), JSON.stringify({ name: 'php-app' }));
      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', tmpDir, '--offline', '--skip-global-duplicates', '--skip-skills'], { stdio: 'ignore' });
      const cfg = JSON.parse(fs.readFileSync(path.join(tmpDir, 'harness.config.json'), 'utf-8'));
      assert.equal(cfg.language, 'php', 'Linguagem PHP detectada');
      assert.ok(cfg.gates.some((g) => g.name === 'Composer Validate'), 'Gate PHP configurado');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Deve instalar motor Node.js + apenas os 2 analisadores AST Python em .agents/scripts/ e preservar .github sem --force (BDD-01, BDD-02, F-30)', () => {
    const sharedScripts = fs.readdirSync(path.join(sharedDir, '.agents', 'scripts'));
    assert.equal(sharedScripts.some((f) => f.endsWith('.py')), false, 'BDD-01: projeto JS/TS não deve receber nenhum .py em .agents/scripts/');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-test-py-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'requirements.txt'), 'pytest\n', 'utf8');
      const customWorkflow = path.join(tmpDir, '.github', 'workflows', 'audit.yml');
      fs.mkdirSync(path.dirname(customWorkflow), { recursive: true });
      fs.writeFileSync(customWorkflow, '# custom-preserved-workflow\n', 'utf8');

      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', tmpDir, '--offline', '--skip-global-duplicates', '--skip-skills'], { stdio: 'ignore' });
      const cfg = JSON.parse(fs.readFileSync(path.join(tmpDir, 'harness.config.json'), 'utf8'));
      assert.equal(cfg.language, 'python', 'Linguagem Python detectada');
      assert.equal(cfg.gates.some((g) => /audit-verify/i.test(g.command)), false, 'BDD-01/GF-01: nenhum gate pode invocar audit-verify.mjs');
      assert.ok(cfg.gates.some((g) => g.command === 'node .agents/scripts/check-lockfile-sync.mjs'), 'BDD-01: gate lockfile Node em .agents/scripts/');
      assert.ok(cfg.gates.some((g) => g.command.includes('.agents/scripts/scan-clean-code.mjs')), 'BDD-01: gate Clean Code Node em .agents/scripts/');
      assert.ok(cfg.gates.some((g) => g.command === 'python .agents/scripts/check-architecture-boundaries.py'), 'BDD-01: gate AST boundaries Python em .agents/scripts/');
      assert.ok(cfg.gates.some((g) => g.command === 'python .agents/scripts/check-dead-code.py'), 'BDD-01: gate AST dead-code Python em .agents/scripts/');
      const pyScripts = fs.readdirSync(path.join(tmpDir, '.agents', 'scripts')).filter((f) => f.endsWith('.py')).sort();
      assert.deepEqual(pyScripts, ['check-architecture-boundaries.py', 'check-dead-code.py'], 'BDD-02: projeto Python recebe apenas os 2 analisadores AST');
      assert.ok(fs.existsSync(path.join(tmpDir, '.agents', 'scripts', 'aegis-hook-guard.mjs')), 'Motor Node.js instalado em projeto Python');
      assert.equal(fs.existsSync(path.join(tmpDir, '.agents', 'scripts', 'aegis-hook-guard.py')), false, 'Espelho Python do motor não existe mais');
      assert.match(fs.readFileSync(customWorkflow, 'utf8'), /custom-preserved-workflow/, 'F-30: não pode sobrescrever .github sem --force');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Deve consolidar Mantis e Hubs (ux-engineering com includeFiles + architecture-diagrams + engineering-craft + database-hub + skill-studio + limpeza RETIRED_SKILLS)', () => {
    const skillsDir = path.join(sharedDir, '.agents', 'skills');
    assert.ok(fs.existsSync(path.join(skillsDir, 'mantis-meta-agent')), 'Mantis Hub existe');
    assert.ok(fs.existsSync(path.join(skillsDir, 'mantis-meta-agent', 'references', 'mantis-plan.md')), 'Sub-skill movida para references');
    assert.ok(fs.existsSync(path.join(skillsDir, 'using-agent-skills', 'references', 'accessibility-engineering.md')), 'Hub using-agent-skills consolidado');
    assert.ok(fs.existsSync(path.join(skillsDir, 'using-agent-skills', 'references', 'idea-refine.md')), 'GF-01: idea-refine permanece plano em using-agent-skills (100% retrocompatível)');
    assert.ok(fs.existsSync(path.join(skillsDir, 'skill-studio', 'SKILL.md')), 'Hub soberano skill-studio instalado');
    assert.ok(fs.existsSync(path.join(skillsDir, 'skill-studio', 'references', 'skill-creator.md')), 'skill-creator consolidado em skill-studio/references');
    assert.ok(fs.existsSync(path.join(skillsDir, 'database-hub', 'SKILL.md')), 'Hub soberano database-hub instalado');
    assert.ok(fs.existsSync(path.join(skillsDir, 'database-hub', 'references', 'postgres.md')), 'Postgres (timescale/pg-aiguide) consolidado em database-hub');
    assert.ok(fs.existsSync(path.join(skillsDir, 'database-hub', 'references', 'mariadb-query-optimization.md')), 'MariaDB consolidado em database-hub');
    assert.ok(fs.existsSync(path.join(skillsDir, 'database-hub', 'references', 'mysql.md')), 'MySQL (PlanetScale) consolidado em database-hub');
    assert.ok(fs.existsSync(path.join(skillsDir, 'database-hub', 'references', 'prisma-cli.md')), 'Prisma consolidado em database-hub');
    assert.ok(fs.existsSync(path.join(skillsDir, 'database-hub', 'references', 'firebase-firestore.md')), 'Firebase consolidado em database-hub');
    assert.ok(fs.existsSync(path.join(skillsDir, 'architecture-diagrams', 'SKILL.md')), 'Hub soberano architecture-diagrams instalado');
    assert.ok(fs.existsSync(path.join(skillsDir, 'ux-engineering', 'SKILL.md')), 'Hub soberano ux-engineering instalado');
    const uxRefs = path.join(skillsDir, 'ux-engineering', 'references');
    assert.ok(fs.existsSync(path.join(uxRefs, 'web-interface-guidelines', 'command.md')), 'GF-05: web-interface-guidelines/command.md consolidado em ux-engineering');
    for (const refName of ['clarify.md', 'critique.md', 'critique-rubric.md', 'harden.md', 'onboard.md']) {
      assert.ok(fs.existsSync(path.join(uxRefs, 'impeccable-ux', refName)), `GF-05: impeccable-ux/${refName} consolidado em ux-engineering`);
    }
    assert.ok(fs.existsSync(path.join(skillsDir, 'engineering-craft', 'SKILL.md')), 'Hub soberano engineering-craft instalado');
    const craftRefs = path.join(skillsDir, 'engineering-craft', 'references');
    assert.ok(fs.existsSync(path.join(craftRefs, 'prototype', 'SKILL.md')), 'prototype/SKILL.md preservado em subpasta');
    assert.ok(fs.existsSync(path.join(craftRefs, 'prototype', 'LOGIC.md')), 'prototype/LOGIC.md irmão preservado');
    assert.ok(fs.existsSync(path.join(craftRefs, 'prototype', 'UI.md')), 'prototype/UI.md irmão preservado');
    assert.ok(fs.existsSync(path.join(craftRefs, 'codebase-design', 'DEEPENING.md')), 'codebase-design/DEEPENING.md irmão preservado');
    assert.ok(fs.existsSync(path.join(craftRefs, 'codebase-design', 'DESIGN-IT-TWICE.md')), 'codebase-design/DESIGN-IT-TWICE.md irmão preservado');
    assert.ok(fs.existsSync(path.join(craftRefs, 'improve-codebase-architecture', 'HTML-REPORT.md')), 'improve-codebase-architecture/HTML-REPORT.md irmão preservado');
    assert.ok(fs.existsSync(path.join(craftRefs, 'writing-for-agents', 'SKILL-MECHANICS.md')), 'writing-for-agents/SKILL-MECHANICS.md irmão preservado');
    assert.ok(fs.existsSync(path.join(craftRefs, 'retro.md')), 'retro consolidado como arquivo único retro.md');
    consolidateSkillHubs(skillsDir);
    const uxSkillMd = fs.readFileSync(path.join(skillsDir, 'ux-engineering', 'SKILL.md'), 'utf8');
    assert.match(uxSkillMd, /references\/web-interface-guidelines\/command\.md/, 'GF-05: índice ux-engineering aponta command.md após idempotência');
    assert.match(uxSkillMd, /references\/impeccable-ux\/critique\.md/, 'GF-05: índice ux-engineering aponta critique.md após idempotência');
    const craftSkillMd = fs.readFileSync(path.join(skillsDir, 'engineering-craft', 'SKILL.md'), 'utf8');
    assert.match(craftSkillMd, /references\/prototype\/SKILL\.md/, 'GF-02: índice aponta caminho relativo real em subpasta após idempotência');
    assert.match(craftSkillMd, /references\/retro\.md/, 'GF-02: índice aponta retro.md após idempotência');
    assert.doesNotMatch(craftSkillMd, /\.md\.md/, 'GF-02: nunca duplica sufixo .md no índice do hub');
    assert.match(craftSkillMd, /automatic on full project\/architecture reviews/i, 'BDD-02: frontmatter ativa improve-codebase-architecture automaticamente em revisões completas/arquiteturais');
    assert.match(craftSkillMd, /Load ONLY the single reference/i, 'GF-02: reforço de progressive disclosure para evitar bloat');
    assert.match(craftSkillMd, /XS_EXPRESS[\s\S]*never execute `improve-codebase-architecture` autonomously/i, 'BDD-02/GF-06: preserva trava FinOps em ciclos de feature pontuais');
    assert.match(craftSkillMd, /before committing[\s\S]*never run `retro` autonomously[\s\S]*1-line suggestion[\s\S]*MUST NEVER modify repository skills/i, 'BDD-02: retro pré-commit apenas sugerida em 1 linha se houve fricção e nunca edita skills de repositórios');
    const MAX_COMPACT_CONSTITUTION_BYTES = 6000;
    const generatedAgentsMd = fs.readFileSync(path.join(sharedDir, 'AGENTS.md'), 'utf8');
    assert.ok(Buffer.byteLength(generatedAgentsMd, 'utf8') <= MAX_COMPACT_CONSTITUTION_BYTES, `BDD-01/GF-01: AGENTS.md gerado respeita orçamento <= ${MAX_COMPACT_CONSTITUTION_BYTES} bytes`);
    assert.match(generatedAgentsMd, /`PLAN`:.*`engineering-craft`\s*\(`codebase-design`\)/, 'BDD-01: PLAN roteia engineering-craft (codebase-design)');
    assert.match(generatedAgentsMd, /`VERIFY \/ REVIEW`:.*Profunda\/Arq:.*`engineering-craft`\s*\(`improve-codebase-architecture`\)/, 'BDD-01/GF-03: VERIFY/REVIEW roteia engineering-craft em revisões completas/arquiteturais');
    assert.match(generatedAgentsMd, /`SHIP`, Dados & Skills:.*`engineering-craft`\s*\(`retro` pré-commit: sugira em 1 linha se houve fricção, sem editar skills/, 'BDD-01: SHIP roteia retro pré-commit como sugestão em 1 linha sem editar skills');
    assert.ok(fs.existsSync(path.join(skillsDir, 'safe-anything', 'SKILL.md')), 'Hub safe-anything instalado (fallback offline)');
    assert.ok(fs.existsSync(path.join(skillsDir, 'deep-research', 'SKILL.md')), 'Hub deep-research instalado (fallback offline)');
    for (const retired of ['mcp-ecosystem-guide', 'skill-inspector', 'archify', 'archify-pr', 'chrome-extensions']) {
      assert.equal(fs.existsSync(path.join(skillsDir, retired)), false, `GF-04: skill aposentada ${retired} removida`);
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
      const pyScripts = fs.readdirSync(path.join(tmpDir, '.agents', 'scripts')).filter((f) => f.endsWith('.py')).sort();
      assert.deepEqual(pyScripts, ['check-architecture-boundaries.py', 'check-dead-code.py'], 'BDD-03: monorepo com Python recebe os 2 analisadores AST em .agents/scripts/');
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
