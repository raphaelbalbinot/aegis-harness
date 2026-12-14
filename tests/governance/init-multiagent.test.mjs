import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { consolidateSkillHubs, copyTemplateScripts, detectAllProjectStacks, detectProjectStack, formatOptionalToolsHint, installGitPreCommitHook, migrateLegacyGitHooks } from '../../bin/init-harness.mjs';
import { readJsonSafe } from '../../templates/scripts/aegis-runtime-core.mjs';
import { syncDetectedStacksToConfig } from '../../templates/scripts/audit-verify.mjs';
import { checkJsDeadCode } from '../../templates/scripts/check-dead-code.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const INIT_SCRIPT_MJS = path.join(REPO_ROOT, 'bin', 'init-harness.mjs');

describe('Aegis Harness v2.2 — Multi-Agent & Multi-OS Bootstrapper (Fatia 6)', () => {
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

  it('Deve instalar AGENTS.md, subagentes, motor em .agents/scripts/ (sem FinOps por padrão, com clean-code-polyglot e finops-ide-adapters) e version 2.4.0 (Idempotência, BDD-08, GF-02, GF-06)', () => {
    assert.ok(fs.existsSync(path.join(sharedDir, 'AGENTS.md')), 'AGENTS.md criado');
    assert.ok(fs.existsSync(path.join(sharedDir, '.claude', 'agents', 'goldfish-auditor.md')), 'goldfish-auditor criado');
    assert.equal(fs.existsSync(path.join(sharedDir, 'scripts')), false, 'BDD-08: root scripts/ não deve ser criado por padrão');
    assert.ok(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'audit-verify.mjs')), 'audit-verify.mjs instalado em .agents/scripts/');
    assert.ok(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'hallmark-ui-sensor.mjs')), 'hallmark-ui-sensor.mjs instalado em .agents/scripts/');
    assert.ok(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'scan-clean-code.mjs')), 'scan-clean-code.mjs instalado em .agents/scripts/');
    assert.ok(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'clean-code-polyglot.mjs')), 'GF-06: clean-code-polyglot.mjs instalado em .agents/scripts/');
    assert.ok(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'aegis-runtime-core.mjs')), 'GF-02: aegis-runtime-core.mjs instalado sem --with-finops');
    assert.ok(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'blast-radius-polyglot.mjs')), 'GF-02: blast-radius-polyglot.mjs instalado sem --with-finops');
    assert.ok(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'finops-ide-adapters.mjs')), 'GF-02: finops-ide-adapters.mjs instalado sem --with-finops');
    assert.equal(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'compare-roi.mjs')), false, 'Sem --with-finops não instala compare-roi.mjs');
    assert.ok(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'aegis-commit.mjs')), 'GF-03: aegis-commit.mjs é script core instalado mesmo sem --with-finops');
    assert.ok(fs.existsSync(path.join(sharedDir, '.agents', 'scripts', 'aegis-overrides.mjs')), 'GF-03: aegis-overrides.mjs é script core instalado sem --with-finops');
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
      assert.ok(cfg.gates.some(g => g.name === 'Composer Validate'), 'Gate PHP configurado');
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

  it('Deve atualizar scripts para .agents/scripts/ com --upgrade, remover legados em scripts/ preservando deploy-app.mjs, migrar gates e limpar RETIRED_SKILLS (BDD-08b, GF-04)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-upgrade-test-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({ name: 'upgrade-app' }), 'utf8');
      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', tmpDir, '--offline', '--skip-skills'], { stdio: 'pipe' });
      const prdPath = path.join(tmpDir, 'docs', 'PRD.md');
      const tmPath = path.join(tmpDir, 'workspace', 'kb', 'THREAT_MODEL.md');
      const cfgPath = path.join(tmpDir, 'harness.config.json');
      const hooksPath = path.join(tmpDir, '.agents', 'hooks.json');
      const preCommitPath = path.join(tmpDir, '.git', 'hooks', 'pre-commit');
      const legacyRootScriptsDir = path.join(tmpDir, 'scripts');
      const customUserScript = path.join(legacyRootScriptsDir, 'deploy-app.mjs');
      fs.mkdirSync(legacyRootScriptsDir, { recursive: true });
      fs.writeFileSync(path.join(legacyRootScriptsDir, 'audit-verify.mjs'), '// legacy managed\n', 'utf8');
      fs.writeFileSync(path.join(legacyRootScriptsDir, 'aegis-hook-guard.py'), '# legacy py\n', 'utf8');
      fs.writeFileSync(customUserScript, 'export const deploy = () => "ok";\n', 'utf8');
      for (const retired of ['skill-inspector', 'archify', 'archify-pr', 'chrome-extensions']) {
        const retiredDir = path.join(tmpDir, '.agents', 'skills', retired);
        fs.mkdirSync(retiredDir, { recursive: true });
        fs.writeFileSync(path.join(retiredDir, 'SKILL.md'), `# ${retired}\n`, 'utf8');
      }
      fs.mkdirSync(path.dirname(preCommitPath), { recursive: true });
      fs.writeFileSync(preCommitPath, '#!/usr/bin/env sh\nexec python scripts/aegis-hook-guard.py --pre-commit\n', 'utf8');
      fs.writeFileSync(prdPath, '# CUSTOM PRD\n', 'utf8');
      fs.writeFileSync(tmPath, '<!-- custom-tm -->\n', 'utf8');
      fs.writeFileSync(cfgPath, JSON.stringify({
        custom: true,
        gates: [
          { name: 'Lockfile', command: 'python scripts/check-lockfile-sync.py' },
          { name: 'Clean Code', command: 'node scripts/scan-clean-code.mjs --changed --enforce-zero-rules' },
          { name: 'Py AST', command: 'python scripts/check-architecture-boundaries.py' },
          { name: 'Custom Deploy Gate', command: 'node scripts/deploy-app.mjs' },
        ],
      }), 'utf8');
      fs.writeFileSync(hooksPath, JSON.stringify({ hooks: { PreToolUse: [{ command: 'python scripts/aegis-hook-guard.py' }] } }), 'utf8');
      const managedScriptPath = path.join(tmpDir, '.agents', 'scripts', 'audit-verify.mjs');
      fs.writeFileSync(managedScriptPath, '// outdated script\n', 'utf8');
      const retiredManagedScript = path.join(tmpDir, '.agents', 'scripts', 'review-context-signals.mjs');
      fs.writeFileSync(retiredManagedScript, '// retired v2.2 script\n', 'utf8');

      const out = execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', tmpDir, '--upgrade', '--runtime', 'python', '--offline'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      assert.equal(fs.existsSync(retiredManagedScript), false, 'GF-08: deve remover review-context-signals.mjs aposentado em .agents/scripts/ no --upgrade');
      assert.equal(fs.readFileSync(prdPath, 'utf8'), '# CUSTOM PRD\n');
      assert.equal(fs.readFileSync(tmPath, 'utf8'), '<!-- custom-tm -->\n');
      for (const retired of ['skill-inspector', 'archify', 'archify-pr', 'chrome-extensions']) {
        assert.equal(fs.existsSync(path.join(tmpDir, '.agents', 'skills', retired)), false, `GF-04: deve remover ${retired} no --upgrade`);
      }
      assert.ok(fs.existsSync(path.join(tmpDir, '.agents', 'skills', 'skill-studio', 'references', 'skill-creator.md')), 'Deve instalar skill-studio com skill-creator no --upgrade');
      assert.equal(fs.existsSync(path.join(legacyRootScriptsDir, 'audit-verify.mjs')), false, 'BDD-08b: deve remover cópia legada Aegis de scripts/');
      assert.equal(fs.existsSync(path.join(legacyRootScriptsDir, 'aegis-hook-guard.py')), false, 'BDD-08b: deve remover legado .py Aegis de scripts/');
      assert.equal(fs.readFileSync(customUserScript, 'utf8'), 'export const deploy = () => "ok";\n', 'BDD-08b: NUNCA pode deletar scripts/deploy-app.mjs do usuário');

      const upgradedCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      assert.equal(upgradedCfg.custom, true, 'Deve preservar chaves customizadas do harness.config.json');
      assert.ok(upgradedCfg.gates.some((g) => g.command === 'node .agents/scripts/check-lockfile-sync.mjs'), 'BDD-08b: migra gate legado .py para .agents/scripts/.mjs');
      assert.ok(upgradedCfg.gates.some((g) => g.command === 'node .agents/scripts/scan-clean-code.mjs --changed --enforce-zero-rules'), 'BDD-08b: migra gate legado node scripts/ para .agents/scripts/');
      assert.ok(upgradedCfg.gates.some((g) => g.command === 'python .agents/scripts/check-architecture-boundaries.py'), 'BDD-08b: migra gate legado python scripts/check-*.py para .agents/scripts/');
      assert.ok(upgradedCfg.gates.some((g) => g.command === 'node scripts/deploy-app.mjs'), 'BDD-08b: preserva gate customizado do usuário intacto');
      assert.match(fs.readFileSync(hooksPath, 'utf8'), /aegis-hook-guard\.mjs/, 'GF-03: deve migrar .agents/hooks.json para .mjs no --upgrade');
      const migratedPreCommit = fs.readFileSync(preCommitPath, 'utf8');
      assert.match(migratedPreCommit, /\.agents\/scripts\/aegis-hook-guard\.mjs --pre-commit/, 'BDD-04: deve migrar .git/hooks/pre-commit para .agents/scripts/ Node.js');
      assert.doesNotMatch(migratedPreCommit, /aegis-hook-guard\.py/, 'BDD-04: .git/hooks/pre-commit não deve conter referência Python');
      assert.match(fs.readFileSync(managedScriptPath, 'utf8'), /verifyThreatSurfaceAndVaccines/);
      assert.match(out, /--runtime python.*depreciado/i, 'BDD-04: --runtime python deve emitir aviso de depreciação');

      // Quando scripts/ fica vazio após limpeza de legados Aegis, o diretório vazio é removido
      fs.rmSync(customUserScript, { force: true });
      fs.writeFileSync(path.join(legacyRootScriptsDir, 'review.mjs'), '// legacy\n', 'utf8');
      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', tmpDir, '--upgrade', '--offline', '--skip-skills'], { stdio: 'ignore' });
      assert.equal(fs.existsSync(legacyRootScriptsDir), false, 'Diretório scripts/ vazio deve ser removido no --upgrade');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Deve respeitar diretório legado .agent/scripts/ e ativar FinOps apenas com --with-finops (BDD-08)', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-agentdir-finops-'));
    try {
      const legacyAgentRepo = path.join(tmpRoot, 'legacy-agent');
      fs.mkdirSync(path.join(legacyAgentRepo, '.agent'), { recursive: true });
      fs.writeFileSync(path.join(legacyAgentRepo, 'package.json'), JSON.stringify({ name: 'legacy-app' }), 'utf8');
      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', legacyAgentRepo, '--offline', '--skip-skills'], { stdio: 'ignore' });
      assert.ok(fs.existsSync(path.join(legacyAgentRepo, '.agent', 'scripts', 'audit-verify.mjs')), 'Instala scripts em .agent/scripts/ quando .agent/ existe');
      const legacyCfg = JSON.parse(fs.readFileSync(path.join(legacyAgentRepo, 'harness.config.json'), 'utf8'));
      assert.ok(legacyCfg.gates.some((g) => g.command === 'node .agent/scripts/check-lockfile-sync.mjs'), 'Gates apontam para .agent/scripts/');

      const finopsRepo = path.join(tmpRoot, 'with-finops');
      fs.mkdirSync(finopsRepo, { recursive: true });
      execFileSync('git', ['init'], { cwd: finopsRepo, stdio: 'ignore' });
      fs.writeFileSync(path.join(finopsRepo, 'package.json'), JSON.stringify({ name: 'finops-app' }), 'utf8');
      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', finopsRepo, '--offline', '--skip-skills', '--with-finops'], { stdio: 'ignore' });
      assert.ok(fs.existsSync(path.join(finopsRepo, '.agents', 'scripts', 'aegis-commit.mjs')), '--with-finops instala aegis-commit.mjs');
      assert.ok(fs.existsSync(path.join(finopsRepo, '.agents', 'scripts', 'compare-roi.mjs')), '--with-finops instala compare-roi.mjs');
      assert.ok(fs.existsSync(path.join(finopsRepo, 'configs', 'finops-pricing.json')), '--with-finops instala configs/finops-pricing.json');
      assert.ok(fs.existsSync(path.join(finopsRepo, 'docs', 'FINOPS_HISTORY.md')), '--with-finops instala docs/FINOPS_HISTORY.md');
      const postCommitPath = path.join(finopsRepo, '.git', 'hooks', 'post-commit');
      assert.ok(fs.existsSync(postCommitPath), '--with-finops instala post-commit hook');
      const postCommitBody = fs.readFileSync(postCommitPath, 'utf8');
      assert.match(postCommitBody, /compare-roi\.mjs --post-commit --no-auto-sync/);
      assert.doesNotMatch(postCommitBody, /--amend/);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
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

  it('BDD-01..BDD-04 (GF-01..GF-08): lembrete padrão, flag --commit em árvore limpa (0 commits), recusa em árvore suja/sem .git e preservação de hook customizado no --upgrade', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-commit-flag-'));
    const gitExec = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const runInit = (target, extraArgs = []) => execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', target, '--offline', '--skip-skills', ...extraArgs], { encoding: 'utf8' });
    try {
      const repoClean = path.join(tmpRoot, 'repo-clean');
      fs.mkdirSync(repoClean, { recursive: true });
      gitExec(repoClean, ['init']);
      gitExec(repoClean, ['config', 'user.name', 'Aegis Test']);
      gitExec(repoClean, ['config', 'user.email', 'aegis-test@example.com']);

      // BDD-02 + GF-01 + GF-08: --commit em repo recém-inicializado (0 commits) cria commit limpo incluindo .mcp.json e deixa árvore limpa
      const outCommit = runInit(repoClean, ['--agent', 'all', '--commit']);
      assert.match(outCommit, /Commit isolado criado/i, 'BDD-02: deve confirmar commit isolado');
      assert.equal(gitExec(repoClean, ['log', '-1', '--pretty=%s']).trim(), 'chore(aegis): install Aegis Harness v2.4');
      assert.equal(gitExec(repoClean, ['status', '--porcelain=v1']).trim(), '', 'GF-01/GF-08: árvore Git deve ficar 100% limpa após --commit');
      assert.ok(fs.existsSync(path.join(repoClean, '.git', 'hooks', 'pre-commit')), 'Hook pre-commit deve ser instalado após commit inicial');
      assert.equal(fs.existsSync(path.join(repoClean, '.git', 'hooks', 'post-commit')), false, 'Sem --with-finops não instala post-commit hook');

      // BDD-01: Padrão sem --commit imprime lembrete e não cria novo commit automático
      const countBeforeDefault = gitExec(repoClean, ['rev-list', '--count', 'HEAD']).trim();
      const outDefault = runInit(repoClean, ['--agent', 'antigravity']);
      assert.match(outDefault, /Próximo Passo.*commit isolado/i, 'BDD-01: deve imprimir lembrete de commit isolado');
      assert.equal(gitExec(repoClean, ['rev-list', '--count', 'HEAD']).trim(), countBeforeDefault, 'BDD-01: não deve criar commit sem --commit');

      // BDD-03 (Idempotência): rodar --commit sem mudanças encerra com exit 0
      const outIdem = runInit(repoClean, ['--agent', 'all', '--commit']);
      assert.match(outIdem, /Nenhuma alteração rastreável/i, 'BDD-03: idempotência sem mudanças');

      // BDD-03 (Árvore suja): recusa --commit e preserva arquivo prévio do usuário intacto
      const wipPath = path.join(repoClean, 'wip.txt');
      fs.writeFileSync(wipPath, 'trabalho em andamento\n', 'utf8');
      const outDirty = runInit(repoClean, ['--agent', 'antigravity', '--commit']);
      assert.match(outDirty, /alterações prévias.*recusado/i, 'BDD-03: deve recusar commit em árvore suja');
      assert.equal(gitExec(repoClean, ['rev-list', '--count', 'HEAD']).trim(), countBeforeDefault, 'BDD-03: não deve commitar em árvore suja');
      assert.equal(fs.readFileSync(wipPath, 'utf8'), 'trabalho em andamento\n', 'GF-08: arquivo dirty preservado intacto');
      fs.rmSync(wipPath, { force: true });

      // BDD-03 (Subpasta sem .git dentro de repo pai): não vaza commit para repo pai (GF-05)
      const subNoGit = path.join(repoClean, 'nested-no-git');
      fs.mkdirSync(subNoGit, { recursive: true });
      const outNoGit = runInit(subNoGit, ['--agent', 'antigravity', '--commit']);
      assert.match(outNoGit, /não é raiz de um repositório Git/i, 'GF-05: não deve commitar em repo pai');
      fs.rmSync(subNoGit, { recursive: true, force: true });

      // BDD-04 (GF-02 + GF-03): preserva hook customizado no --upgrade e faz rollback limpo do staging quando hook bloqueia --commit
      const customHookPath = path.join(repoClean, '.git', 'hooks', 'pre-commit');
      const customHookBody = '#!/bin/sh\necho "custom hook blocked" >&2\nexit 1\n';
      fs.writeFileSync(customHookPath, customHookBody, { encoding: 'utf8', mode: 0o755 });
      installGitPreCommitHook(repoClean, { force: false, upgrade: true });
      assert.equal(fs.readFileSync(customHookPath, 'utf8'), customHookBody, 'GF-02: hook customizado deve ser preservado no --upgrade');
      fs.rmSync(path.join(repoClean, 'docs', 'PRD.md'), { force: true });
      gitExec(repoClean, ['add', 'docs/PRD.md']);
      gitExec(repoClean, ['commit', '--no-verify', '-m', 'test: remove PRD before re-install']);
      const outHookBlock = runInit(repoClean, ['--agent', 'antigravity', '--commit']);
      assert.match(outHookBlock, /Commit não concluído.*staging revertido/i, 'BDD-04: deve avisar bloqueio e rollback');
      assert.equal(fs.readFileSync(customHookPath, 'utf8'), customHookBody, 'GF-02: hook customizado preservado após execução');
      assert.equal(gitExec(repoClean, ['diff', '--cached', '--name-only']).trim(), '', 'GF-08: staging deve ficar vazio após rollback');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('BDD-08 (Issue #1): sensores JS/TS zero-deps ativos por padrao, promocao automatica com dependencia e hint de package manager', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-smart-js-gates-'));
    try {
      // 1) Repo TS sem ast-grep, knip, dependency-cruiser nem repomix: ativa sensores zero-deps por padrão
      const minimalTs = path.join(tmpRoot, 'minimal-ts');
      fs.mkdirSync(minimalTs, { recursive: true });
      fs.writeFileSync(path.join(minimalTs, 'package.json'), JSON.stringify({
        name: 'minimal-ts',
        scripts: { test: 'vitest run' },
        devDependencies: { typescript: '^5.0.0' },
      }), 'utf8');
      fs.writeFileSync(path.join(minimalTs, 'tsconfig.json'), '{}', 'utf8');

      const defaultStack = detectProjectStack(minimalTs);
      const defaultCmds = defaultStack.gates.map((g) => g.command);
      assert.ok(defaultCmds.some((c) => c.includes('tsc --noEmit')), 'Deve incluir tsc quando tsconfig existe');
      assert.ok(defaultCmds.some((c) => c.includes('check-dead-code.mjs')), 'Deve ativar sensor zero-deps check-dead-code.mjs por padrão');
      assert.ok(defaultCmds.some((c) => c.includes('check-architecture-boundaries.mjs')), 'Deve ativar sensor zero-deps check-architecture-boundaries.mjs por padrão');
      assert.equal(defaultCmds.some((c) => c.includes('ast-grep')), false, 'Nao deve incluir ast-grep quando ausente no package.json');
      assert.equal(defaultCmds.some((c) => c.includes('npx knip')), false, 'Nao deve incluir npx knip quando ausente no package.json');
      assert.equal(defaultCmds.some((c) => c.includes('depcruise')), false, 'Nao deve incluir npx depcruise quando ausente no package.json');

      const installOut = execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', minimalTs, '--offline', '--skip-skills'], { encoding: 'utf8' });
      for (const cfgFile of ['knip.jsonc', '.dependency-cruiser.cjs', 'sgconfig.yml', 'rules', 'repomix.config.json']) {
        assert.equal(fs.existsSync(path.join(minimalTs, cfgFile)), false, `BDD-08: não deve copiar ${cfgFile} sem dependência`);
      }
      assert.match(installOut, /npm i -D @ast-grep\/cli knip dependency-cruiser/, 'Deve sugerir instalação opcional com npm no final');
      assert.match(installOut, /npm approve-scripts @ast-grep\/cli/, 'Deve orientar npm approve-scripts para @ast-grep/cli no npm');

      // 2) Hint adapta-se para pnpm workspace e yarn
      fs.writeFileSync(path.join(minimalTs, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n', 'utf8');
      fs.writeFileSync(path.join(minimalTs, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n', 'utf8');
      assert.match(formatOptionalToolsHint(minimalTs), /pnpm add -Dw @ast-grep\/cli knip dependency-cruiser/);
      assert.doesNotMatch(formatOptionalToolsHint(minimalTs), /npm approve-scripts/);
      fs.rmSync(path.join(minimalTs, 'pnpm-lock.yaml'));
      fs.rmSync(path.join(minimalTs, 'pnpm-workspace.yaml'));
      fs.writeFileSync(path.join(minimalTs, 'yarn.lock'), '# yarn\n', 'utf8');
      assert.match(formatOptionalToolsHint(minimalTs), /yarn add -D @ast-grep\/cli knip dependency-cruiser/);

      // 3) Repo com dependencias declaradas promove automaticamente gates e configs e omite hint
      const fullTs = path.join(tmpRoot, 'full-ts');
      fs.mkdirSync(fullTs, { recursive: true });
      fs.writeFileSync(path.join(fullTs, 'package.json'), JSON.stringify({
        name: 'full-ts',
        scripts: { test: 'vitest run' },
        devDependencies: { typescript: '^5.0.0', '@ast-grep/cli': '^0.30.0', knip: '^5.0.0', 'dependency-cruiser': '^16.0.0', repomix: '^0.2.0' },
      }), 'utf8');
      const fullCmds = detectProjectStack(fullTs).gates.map((g) => g.command);
      assert.ok(fullCmds.some((c) => c.includes('ast-grep')), 'Deve incluir ast-grep quando presente em devDependencies');
      assert.ok(fullCmds.some((c) => c.includes('npx knip')), 'Deve promover para npx knip quando presente em devDependencies');
      assert.ok(fullCmds.some((c) => c.includes('depcruise')), 'Deve promover para npx depcruise quando presente em devDependencies');
      assert.equal(fullCmds.some((c) => c.includes('check-dead-code.mjs')), false, 'Não deve duplicar zero-deps dead-code quando knip está presente');
      assert.equal(formatOptionalToolsHint(fullTs), '', 'Não deve imprimir hint quando todas as ferramentas opcionais já estão instaladas');

      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', fullTs, '--offline', '--skip-skills'], { stdio: 'ignore' });
      for (const cfgFile of ['knip.jsonc', '.dependency-cruiser.cjs', 'sgconfig.yml', 'rules', 'repomix.config.json']) {
        assert.ok(fs.existsSync(path.join(fullTs, cfgFile)), `BDD-08: deve copiar ${cfgFile} quando presente em devDependencies`);
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('Regressão Goldfish: review.mjs executa sem erro em instalação padrão sem --with-finops (aegis-finops-telemetry ausente)', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-review-no-finops-'));
    try {
      execFileSync('git', ['init'], { cwd: tmpRoot, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Aegis Test'], { cwd: tmpRoot, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 'aegis@test.local'], { cwd: tmpRoot, stdio: 'ignore' });
      fs.writeFileSync(path.join(tmpRoot, 'index.js'), 'export const ok = true;\n', 'utf8');
      execFileSync('git', ['add', 'index.js'], { cwd: tmpRoot, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpRoot, stdio: 'ignore' });
      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', tmpRoot, '--agent', 'antigravity', '--offline', '--skip-skills'], { stdio: 'ignore' });
      assert.equal(fs.existsSync(path.join(tmpRoot, '.agents', 'scripts', 'aegis-finops-telemetry.mjs')), false);
      const reviewScript = path.join(tmpRoot, '.agents', 'scripts', 'review.mjs');
      const out = execFileSync(process.execPath, [reviewScript, '--context', 'Smoke test sem FinOps'], { cwd: tmpRoot, encoding: 'utf8' });
      assert.match(out, /Dossiê de revisão gerado/i);
      assert.ok(fs.existsSync(path.join(tmpRoot, 'scratch', 'review_prompt.md')));
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('BDD-09 & BDD-09b: monorepo pnpm (packages/api + apps/web), 10 stacks com gates universais, Husky v9 (.husky/_ -> .husky/pre-commit LF sem exec idempotente) e submodules CWE-22 safe', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-v23-bdd09-'));
    const gitExec = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      // 1. Monorepo pnpm com packages/api + apps/web
      const monoRepo = path.join(tmpRoot, 'pnpm-mono');
      fs.mkdirSync(path.join(monoRepo, 'packages', 'api'), { recursive: true });
      fs.mkdirSync(path.join(monoRepo, 'apps', 'web'), { recursive: true });
      fs.writeFileSync(path.join(monoRepo, 'pnpm-workspace.yaml'), 'packages:\n  - "packages/*"\n  - "apps/*"\n', 'utf8');
      fs.writeFileSync(path.join(monoRepo, 'package.json'), JSON.stringify({ name: 'mono-root', private: true }), 'utf8');
      fs.writeFileSync(path.join(monoRepo, 'packages', 'api', 'package.json'), JSON.stringify({ name: '@mono/api', dependencies: { express: '^4.0.0' } }), 'utf8');
      fs.writeFileSync(path.join(monoRepo, 'packages', 'api', 'tsconfig.json'), '{}', 'utf8');
      fs.writeFileSync(path.join(monoRepo, 'apps', 'web', 'package.json'), JSON.stringify({ name: '@mono/web', dependencies: { react: '^19.0.0' } }), 'utf8');
      fs.writeFileSync(path.join(monoRepo, 'apps', 'web', 'tsconfig.json'), '{}', 'utf8');

      const allStacks = detectAllProjectStacks(monoRepo);
      assert.ok(allStacks.length >= 3, 'Deve detectar raiz + packages/api + apps/web');
      const monoStack = detectProjectStack(monoRepo);
      assert.equal(monoStack.language, 'polyglot');
      assert.match(monoStack.stackSummary, /packages\/api/);
      assert.match(monoStack.stackSummary, /apps\/web/);
      assert.ok(monoStack.gates.some((g) => g.command === 'node .agents/scripts/check-lockfile-sync.mjs'));
      assert.ok(monoStack.gates.some((g) => g.command === 'node .agents/scripts/scan-clean-code.mjs --changed --enforce-zero-rules'));

      // 2. Todas as 10 stacks devem conter scan-clean-code --changed --enforce-zero-rules e check-lockfile-sync
      const tenStacks = [
        ['go.mod', 'module demo\n'],
        ['Cargo.toml', '[package]\nname = "demo"\n'],
        ['composer.json', '{"name":"demo/php"}\n'],
        ['pom.xml', '<project></project>\n'],
        ['build.gradle.kts', 'plugins { kotlin("jvm") version "2.0.0" }\n'],
        ['App.csproj', '<Project></Project>\n'],
        ['pubspec.yaml', 'name: demo\n'],
        ['Package.swift', '// swift-tools-version: 5.9\n'],
      ];
      for (const [marker, body] of tenStacks) {
        const sDir = path.join(tmpRoot, `stack-${marker.replace(/[^a-z0-9]/gi, '-')}`);
        fs.mkdirSync(sDir, { recursive: true });
        fs.writeFileSync(path.join(sDir, marker), body, 'utf8');
        const st = detectProjectStack(sDir);
        assert.ok(st.gates.some((g) => g.command.includes('scan-clean-code.mjs --changed --enforce-zero-rules')), `${marker}: falta scan-clean-code`);
        assert.ok(st.gates.some((g) => g.command.includes('check-lockfile-sync.mjs')), `${marker}: falta check-lockfile-sync`);
      }

      // 3. Husky v9 (core.hooksPath = .husky/_) -> integra em .husky/pre-commit (NUNCA .husky/_/pre-commit), LF, sem exec, idempotente
      const huskyRepo = path.join(tmpRoot, 'husky-v9');
      fs.mkdirSync(path.join(huskyRepo, '.husky', '_'), { recursive: true });
      gitExec(huskyRepo, ['init']);
      gitExec(huskyRepo, ['config', 'core.hooksPath', '.husky/_']);
      const huskyHook = path.join(huskyRepo, '.husky', 'pre-commit');
      fs.writeFileSync(huskyHook, 'npx lint-staged\r\n', 'utf8');

      installGitPreCommitHook(huskyRepo, { force: false, upgrade: false });
      installGitPreCommitHook(huskyRepo, { force: false, upgrade: true });

      assert.equal(fs.existsSync(path.join(huskyRepo, '.husky', '_', 'pre-commit')), false, 'NUNCA deve gravar em .husky/_/pre-commit');
      const huskyBody = fs.readFileSync(huskyHook, 'utf8');
      assert.equal(huskyBody.includes('\r'), false, 'Hook Husky deve usar exclusivamente LF');
      assert.doesNotMatch(huskyBody, /\bexec\b/, 'Hook Husky não pode usar exec para não interromper comandos do usuário');
      assert.match(huskyBody, /npx lint-staged/, 'Hook Husky deve preservar comandos do usuário');
      assert.equal((huskyBody.match(/AEGIS-HARNESS PRE-COMMIT \(managed\)/g) ?? []).length, 1, 'Integração Husky deve ser idempotente sem duplicação');

      // 4. Git submodule (/.git/modules/ no superprojeto ancestral) vs CWE-22 externo
      const superRepo = path.join(tmpRoot, 'super');
      const subRepo = path.join(superRepo, 'libs', 'sub');
      const modGitDir = path.join(superRepo, '.git', 'modules', 'libs', 'sub');
      fs.mkdirSync(subRepo, { recursive: true });
      fs.mkdirSync(modGitDir, { recursive: true });
      fs.writeFileSync(path.join(subRepo, '.git'), 'gitdir: ../../.git/modules/libs/sub\n', 'utf8');
      installGitPreCommitHook(subRepo, { force: false, upgrade: false });
      assert.ok(fs.existsSync(path.join(modGitDir, 'hooks', 'pre-commit')), 'Submodule válido deve receber hook em .git/modules/.../hooks');

      const evilRepo = path.join(tmpRoot, 'evil-sub');
      const outsideModDir = path.join(tmpRoot, 'other', '.git', 'modules', 'escape');
      fs.mkdirSync(evilRepo, { recursive: true });
      fs.mkdirSync(outsideModDir, { recursive: true });
      fs.writeFileSync(path.join(evilRepo, '.git'), 'gitdir: ../other/.git/modules/escape\n', 'utf8');
      installGitPreCommitHook(evilRepo, { force: false, upgrade: false });
      assert.equal(fs.existsSync(path.join(outsideModDir, 'hooks', 'pre-commit')), false, 'CWE-22: deve rejeitar gitdir fora do superprojeto ancestral');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('Regressão Windows cmd /c: hooks de Antigravity e Claude usam chamada direta sem node -e e interpolam .agents/.agent (sem .cursor/.kiro)', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-hooks-direct-'));
    try {
      const modernRepo = path.join(tmpRoot, 'modern');
      fs.mkdirSync(modernRepo, { recursive: true });
      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', modernRepo, '--agent', 'all', '--offline', '--skip-skills'], { stdio: 'ignore' });
      const agyHooks = JSON.parse(fs.readFileSync(path.join(modernRepo, '.agents', 'hooks.json'), 'utf8'));
      const claudeCfg = JSON.parse(fs.readFileSync(path.join(modernRepo, '.claude', 'settings.json'), 'utf8'));
      assert.equal(agyHooks['aegis-governance-guard'].PreToolUse[0].hooks[0].command, 'node scripts/aegis-hook-guard.mjs');
      assert.equal(claudeCfg.hooks.PreToolUse[0].hooks[0].command, 'node .agents/scripts/aegis-hook-guard.mjs');
      assert.equal(fs.existsSync(path.join(modernRepo, '.cursor')), false, 'BDD-01: .cursor/ não deve ser criado');
      assert.equal(fs.existsSync(path.join(modernRepo, '.kiro')), false, 'BDD-01: .kiro/ não deve ser criado');

      const legacyRepo = path.join(tmpRoot, 'legacy');
      fs.mkdirSync(path.join(legacyRepo, '.agent'), { recursive: true });
      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', legacyRepo, '--agent', 'all', '--offline', '--skip-skills'], { stdio: 'ignore' });
      const legacyClaude = JSON.parse(fs.readFileSync(path.join(legacyRepo, '.claude', 'settings.json'), 'utf8'));
      assert.equal(legacyClaude.hooks.PreToolUse[0].hooks[0].command, 'node .agent/scripts/aegis-hook-guard.mjs');
      assert.equal(fs.existsSync(path.join(legacyRepo, '.cursor')), false, 'BDD-01: .cursor/ não deve ser criado em repo .agent/');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('Regressão --upgrade --commit: commita upgrade com pre-commit Aegis ativo, ignora scratch/, limpa .agent/hooks.json duplicado e migra ast-grep + version', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-upgrade-commit-'));
    const gitExec = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      gitExec(tmpRoot, ['init']);
      gitExec(tmpRoot, ['config', 'user.name', 'Aegis Test']);
      gitExec(tmpRoot, ['config', 'user.email', 'aegis@test.local']);
      fs.writeFileSync(path.join(tmpRoot, 'package.json'), JSON.stringify({ name: 'upg-app', devDependencies: { '@ast-grep/cli': '^0.30.0' } }), 'utf8');
      gitExec(tmpRoot, ['add', 'package.json']);
      gitExec(tmpRoot, ['commit', '-m', 'init']);

      // 1. Instalação inicial com --commit (instala .git/hooks/pre-commit do Aegis e garante scratch/ no .gitignore)
      const installOut = execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', tmpRoot, '--agent', 'antigravity', '--skip-skills', '--commit'], { encoding: 'utf8' });
      assert.match(installOut, /Commit isolado criado/i);
      assert.equal(gitExec(tmpRoot, ['status', '--porcelain=v1']).trim(), '');

      // 2. Simula estado legado antes do upgrade + core.hooksPath = .githooks + upgrade anterior interrompido (apenas arquivos Aegis dirty)
      gitExec(tmpRoot, ['config', 'core.hooksPath', '.githooks']);
      fs.writeFileSync(path.join(tmpRoot, 'AGENTS.md'), '# Minha Constituição Customizada\n\n## Seção Própria\nRegra local.\n', 'utf8');
      fs.writeFileSync(path.join(tmpRoot, 'harness.config.json'), `\uFEFF${JSON.stringify({
        harness: 'aegis-harness',
        version: '2.1.0',
        customFlag: true,
        gates: [
          { name: 'AST', command: 'npx -p @ast-grep/cli ast-grep scan' },
          { name: 'Lock', command: 'node .agent/scripts/check-lockfile-sync.mjs' },
          { name: 'TS Backend', command: 'npx tsc --noEmit -p backend/tsconfig.json' },
        ],
      }, null, 2)}`, 'utf8');
      fs.mkdirSync(path.join(tmpRoot, '.agent'), { recursive: true });
      fs.writeFileSync(path.join(tmpRoot, '.agent', 'hooks.json'), '{"aegis-governance-guard":{"enabled":true}}', 'utf8');
      const retiredSkillMd = path.join(tmpRoot, '.agents', 'skills', 'archify', 'SKILL.md');
      fs.mkdirSync(path.dirname(retiredSkillMd), { recursive: true });
      fs.writeFileSync(retiredSkillMd, '# archify\n', 'utf8');
      gitExec(tmpRoot, ['add', 'AGENTS.md', 'harness.config.json', '.agent/hooks.json', '.agents/skills/archify/SKILL.md']);
      gitExec(tmpRoot, ['commit', '--no-verify', '-m', 'chore: simulate legacy state']);
      // Simula upgrade prévio interrompido com deleção já staged (`D `) + arquivo unstaged
      gitExec(tmpRoot, ['rm', '.agents/skills/archify/SKILL.md']);
      fs.writeFileSync(path.join(tmpRoot, '.agents', 'hooks.json'), '{"aegis-governance-guard":{"enabled":true}}\n', 'utf8');

      // 3. Executa --upgrade --with-finops --commit (retoma upgrade Aegis-only dirty, commita .githooks/ e passa pelo pre-commit!)
      const upgradeOut = execFileSync(
        process.execPath,
        [INIT_SCRIPT_MJS, '--target', tmpRoot, '--upgrade', '--agent', 'antigravity', '--with-finops', '--skip-skills', '--commit'],
        { encoding: 'utf8' },
      );
      assert.match(upgradeOut, /Commit isolado criado.*upgrade Aegis Harness/i, `Upgrade --commit deve criar commit sem bloqueio do próprio pre-commit: ${upgradeOut}`);
      assert.equal(gitExec(tmpRoot, ['status', '--porcelain=v1']).trim(), '', 'Árvore Git deve permanecer 100% limpa mesmo com scratch/upgrade-diff-report.md gerado');
      assert.ok(fs.existsSync(path.join(tmpRoot, 'scratch', 'upgrade-diff-report.md')), 'Relatório de diff em scratch/ deve existir e estar gitignored');
      assert.equal(fs.existsSync(path.join(tmpRoot, '.agent', 'hooks.json')), false, 'Deve remover .agent/hooks.json duplicado quando .agents/ já existe');

      const upgradedCfg = JSON.parse(fs.readFileSync(path.join(tmpRoot, 'harness.config.json'), 'utf8'));
      assert.equal(upgradedCfg.version, '2.4.0');
      assert.equal(upgradedCfg.customFlag, true);
      assert.equal(upgradedCfg.gates[0].command, 'npx ast-grep scan');
      assert.equal(upgradedCfg.gates[1].command, 'node .agents/scripts/check-lockfile-sync.mjs');
      assert.equal(upgradedCfg.gates[2].command, 'npx tsc --noEmit --project backend/tsconfig.json');
      // Valida tolerância direta a UTF-8 BOM (\uFEFF do PowerShell 5.1) em package.json e harness.config.json (GF-02)
      const bomPkgPath = path.join(tmpRoot, 'package.json');
      const bomCfgPath = path.join(tmpRoot, 'harness.config.json');
      fs.writeFileSync(bomPkgPath, `\uFEFF${JSON.stringify({ name: 'bom-app', scripts: { test: 'node --test' } })}`, 'utf8');
      fs.writeFileSync(bomCfgPath, `\uFEFF${fs.readFileSync(bomCfgPath, 'utf8')}`, 'utf8');
      assert.equal(readJsonSafe(bomCfgPath, null)?.version, '2.4.0', 'readJsonSafe deve aceitar UTF-8 BOM');
      assert.equal(detectProjectStack(tmpRoot).language, 'javascript', 'detectProjectStack deve aceitar package.json com UTF-8 BOM');
      assert.ok(Array.isArray(syncDetectedStacksToConfig(tmpRoot, bomCfgPath)), 'syncDetectedStacksToConfig deve aceitar harness.config.json/package.json com UTF-8 BOM');
      assert.equal(checkJsDeadCode(tmpRoot).ok, true, 'checkJsDeadCode deve aceitar package.json/harness.config.json com UTF-8 BOM');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('Deve migrar hooks Git legados (pre-push, .py, .githooks, .agent/) preservando customizados e segurança CWE-22 (BDD-01..BDD-04)', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-hook-migrate-'));
    const gitExec = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const initGitRepo = (dir) => {
      fs.mkdirSync(dir, { recursive: true });
      gitExec(dir, ['init']);
      gitExec(dir, ['config', 'user.email', 'ci@aegis.local']);
      gitExec(dir, ['config', 'user.name', 'Aegis CI']);
    };
    try {
      // BDD-01: Happy Path (.git/hooks/pre-push com BOM/CRLF + script customizado + costura real + commit-msg CRLF intacto)
      const repo1 = path.join(tmpRoot, 'repo-bdd01');
      initGitRepo(repo1);
      fs.writeFileSync(path.join(repo1, 'package.json'), JSON.stringify({ name: 'bdd01-app', version: '1.0.0' }), 'utf8');
      fs.writeFileSync(path.join(repo1, 'package-lock.json'), JSON.stringify({ name: 'bdd01-app', lockfileVersion: 3, packages: { '': { name: 'bdd01-app' } } }), 'utf8');
      const prePush1 = path.join(repo1, '.git', 'hooks', 'pre-push');
      const commitMsg1 = path.join(repo1, '.git', 'hooks', 'commit-msg');
      const commitMsgRaw = '#!/usr/bin/env sh\r\necho "custom hook"\r\n';
      fs.writeFileSync(prePush1, '\uFEFF#!/usr/bin/env sh\r\nnode scripts/check-lockfile-sync.mjs\r\nnode scripts/deploy-app.mjs\r\n', 'utf8');
      fs.writeFileSync(commitMsg1, commitMsgRaw, 'utf8');
      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', repo1, '--upgrade', '--offline', '--skip-skills'], { encoding: 'utf8' });
      const migratedPrePush1 = fs.readFileSync(prePush1, 'utf8');
      assert.equal(migratedPrePush1.startsWith('\uFEFF'), false, 'BDD-01/GF-04: remove UTF-8 BOM no hook efetivamente migrado');
      assert.equal(migratedPrePush1.includes('\r\n'), false, 'BDD-01: hook migrado deve usar LF');
      assert.match(migratedPrePush1, /node \.agents\/scripts\/check-lockfile-sync\.mjs/, 'BDD-01: migra scripts/check-lockfile-sync.mjs para .agents/scripts/');
      assert.match(migratedPrePush1, /node scripts\/deploy-app\.mjs/, 'BDD-01: preserva script customizado do usuário');
      assert.equal(fs.readFileSync(commitMsg1, 'utf8'), commitMsgRaw, 'BDD-01/GF-04: hook customizado sem referências Aegis permanece byte-a-byte intacto');
      execFileSync(process.execPath, ['.agents/scripts/check-lockfile-sync.mjs'], { cwd: repo1, stdio: 'pipe' });

      // BDD-02: Legacy Python + guarda [ -f ...py ] + .agent/
      const repo2 = path.join(tmpRoot, 'repo-bdd02');
      initGitRepo(repo2);
      fs.mkdirSync(path.join(repo2, '.agent'), { recursive: true });
      const prePush2 = path.join(repo2, '.git', 'hooks', 'pre-push');
      fs.writeFileSync(
        prePush2,
        '#!/usr/bin/env sh\nif [ -f "scripts/check-lockfile-sync.py" ]; then python3 scripts/check-lockfile-sync.py; fi\nif [ -f "./scripts/audit-verify.mjs" ]; then node ./scripts/audit-verify.mjs; fi\n',
        'utf8',
      );
      const migrated2 = migrateLegacyGitHooks(repo2, {
        agentDirName: '.agent',
        managedScriptNames: new Set(['check-lockfile-sync.py', 'check-lockfile-sync.mjs', 'audit-verify.mjs']),
      });
      assert.deepEqual(migrated2, ['pre-push'], 'BDD-02: reporta pre-push migrado');
      const migratedPrePush2 = fs.readFileSync(prePush2, 'utf8');
      assert.match(migratedPrePush2, /\[ -f "\.agent\/scripts\/check-lockfile-sync\.mjs" \]/, 'BDD-02/GF-02: migra guarda [ -f ...py ] para .agent/scripts/.mjs');
      assert.match(migratedPrePush2, /node \.agent\/scripts\/check-lockfile-sync\.mjs/, 'BDD-02: migra python3 ...py para node .agent/scripts/.mjs');
      assert.match(migratedPrePush2, /\[ -f "\.agent\/scripts\/audit-verify\.mjs" \]/, 'BDD-02: migra guarda ./scripts/audit-verify.mjs');
      assert.match(migratedPrePush2, /node \.agent\/scripts\/audit-verify\.mjs/, 'BDD-02: migra node ./scripts/audit-verify.mjs');

      // BDD-03: core.hooksPath = .githooks + --upgrade --commit + idempotência + .sample + preservação de elif fallback
      const repo3 = path.join(tmpRoot, 'repo-bdd03');
      initGitRepo(repo3);
      gitExec(repo3, ['config', 'core.hooksPath', '.githooks']);
      fs.mkdirSync(path.join(repo3, '.githooks'), { recursive: true });
      fs.writeFileSync(path.join(repo3, 'package.json'), JSON.stringify({ name: 'bdd03-app' }), 'utf8');
      const githookPrePush = path.join(repo3, '.githooks', 'pre-push');
      const githookSample = path.join(repo3, '.githooks', 'pre-push.sample');
      fs.writeFileSync(githookPrePush, '#!/usr/bin/env sh\nnode scripts/check-lockfile-sync.mjs\n', 'utf8');
      fs.writeFileSync(githookSample, '#!/usr/bin/env sh\nnode scripts/check-lockfile-sync.mjs\n', 'utf8');
      gitExec(repo3, ['add', 'package.json', '.githooks/pre-push', '.githooks/pre-push.sample']);
      gitExec(repo3, ['commit', '-m', 'init']);
      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', repo3, '--upgrade', '--commit', '--offline', '--skip-skills'], { encoding: 'utf8' });
      assert.match(fs.readFileSync(githookPrePush, 'utf8'), /node \.agents\/scripts\/check-lockfile-sync\.mjs/, 'BDD-03: migra .githooks/pre-push');
      assert.equal(fs.readFileSync(githookSample, 'utf8'), '#!/usr/bin/env sh\nnode scripts/check-lockfile-sync.mjs\n', 'BDD-03: não modifica *.sample');
      assert.match(fs.readFileSync(path.join(repo3, '.githooks', 'pre-commit'), 'utf8'), /elif \[ -f "scripts\/aegis-hook-guard\.mjs" \]/, 'BDD-03: preserva elif fallback do pre-commit canônico');
      assert.equal(gitExec(repo3, ['status', '--porcelain=v1']).trim(), '', 'BDD-03/GF-06: --upgrade --commit deixa git status 100% limpo');
      assert.deepEqual(
        migrateLegacyGitHooks(repo3, { agentDirName: '.agents', managedScriptNames: new Set(['check-lockfile-sync.mjs', 'aegis-hook-guard.mjs']) }),
        [],
        'BDD-03: 2ª execução da migração é 100% idempotente',
      );
      assert.equal(gitExec(repo3, ['status', '--porcelain=v1']).trim(), '', 'BDD-03: árvore permanece 100% limpa após 2ª passagem');

      // BDD-04: Segurança CWE-22 (core.hooksPath externo, caminho absoluto, binário e symlink)
      const externalHooks = path.join(tmpRoot, 'external-shared-hooks');
      fs.mkdirSync(externalHooks, { recursive: true });
      const externalPrePush = path.join(externalHooks, 'pre-push');
      const externalRaw = '#!/usr/bin/env sh\nnode scripts/check-lockfile-sync.mjs\n';
      fs.writeFileSync(externalPrePush, externalRaw, 'utf8');
      const repo4Ext = path.join(tmpRoot, 'repo-bdd04-ext');
      initGitRepo(repo4Ext);
      gitExec(repo4Ext, ['config', 'core.hooksPath', externalHooks]);
      const warnings = [];
      const extMigrated = migrateLegacyGitHooks(repo4Ext, {
        agentDirName: '.agents',
        managedScriptNames: new Set(['check-lockfile-sync.mjs']),
        print: (msg) => warnings.push(msg),
      });
      assert.deepEqual(extMigrated, [], 'BDD-04/GF-01: core.hooksPath externo fora de targetDir não pode ser migrado');
      assert.equal(fs.readFileSync(externalPrePush, 'utf8'), externalRaw, 'BDD-04/GF-01: hook externo permanece intacto');
      assert.ok(warnings.some((w) => /core\.hooksPath|fora do repositório/i.test(w)), 'BDD-04/GF-01: emite aviso ao pular core.hooksPath externo');

      const repo4Safe = path.join(tmpRoot, 'repo-bdd04-safe');
      initGitRepo(repo4Safe);
      const absHook = path.join(repo4Safe, '.git', 'hooks', 'pre-push');
      const binHook = path.join(repo4Safe, '.git', 'hooks', 'post-merge');
      const symlinkTarget = path.join(tmpRoot, 'symlink-hook-target.sh');
      const symlinkHook = path.join(repo4Safe, '.git', 'hooks', 'post-checkout');
      const absRaw = '#!/usr/bin/env sh\nnode /opt/custom/scripts/check-lockfile-sync.mjs\n';
      const binRaw = Buffer.from('\0node scripts/check-lockfile-sync.mjs\n', 'utf8');
      const symlinkRaw = '#!/usr/bin/env sh\nnode scripts/check-lockfile-sync.mjs\n';
      fs.writeFileSync(absHook, absRaw, 'utf8');
      fs.writeFileSync(binHook, binRaw);
      fs.writeFileSync(symlinkTarget, symlinkRaw, 'utf8');
      let symlinkCreated = false;
      try {
        fs.symlinkSync(symlinkTarget, symlinkHook);
        symlinkCreated = true;
      } catch (err) {
        if (err?.code !== 'EPERM') throw err;
      }
      const safeMigrated = migrateLegacyGitHooks(repo4Safe, {
        agentDirName: '.agents',
        managedScriptNames: new Set(['check-lockfile-sync.mjs']),
      });
      assert.deepEqual(safeMigrated, [], 'BDD-04: não migra caminho absoluto, binário nem symlink');
      assert.equal(fs.readFileSync(absHook, 'utf8'), absRaw, 'BDD-04: caminho absoluto permanece intacto');
      assert.equal(Buffer.compare(fs.readFileSync(binHook), binRaw), 0, 'BDD-04: arquivo binário permanece intacto');
      if (symlinkCreated) {
        assert.equal(fs.readFileSync(symlinkTarget, 'utf8'), symlinkRaw, 'BDD-04: alvo de symlink permanece intacto');
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('Issue #2 (BDD-01 / BDD-02 / GF-02): rejeita --agent kiro/cursor/vazio e limpa artefatos gerenciados no --upgrade preservando arquivos do usuário', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-issue2-ide-'));
    try {
      for (const badArgs of [['--agent', 'kiro'], ['--agent', 'cursor'], ['--agent']]) {
        let failed = false;
        try {
          execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', tmpRoot, ...badArgs, '--offline', '--skip-skills'], { stdio: 'pipe', encoding: 'utf8' });
        } catch (err) {
          failed = true;
          assert.match(`${err.stderr ?? ''}\n${err.stdout ?? ''}`, /antigravity.*claude.*codex.*opencode/i);
        }
        assert.equal(failed, true, `CLI deve rejeitar ${badArgs.join(' ')}`);
      }

      // Simula repositório legado com Kiro/Cursor gerenciados + arquivo customizado do usuário
      fs.mkdirSync(path.join(tmpRoot, '.cursor'), { recursive: true });
      fs.mkdirSync(path.join(tmpRoot, '.kiro', 'steering'), { recursive: true });
      fs.writeFileSync(path.join(tmpRoot, '.cursor', 'hooks.json'), JSON.stringify({ hooks: { beforeShellExecution: [{ command: 'node .agents/scripts/aegis-hook-guard.mjs' }] } }), 'utf8');
      fs.writeFileSync(path.join(tmpRoot, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { 'chrome-devtools-mcp': { command: 'npx' } } }), 'utf8');
      fs.writeFileSync(path.join(tmpRoot, '.cursor', 'user-rules.json'), '{"custom":true}\n', 'utf8');
      fs.writeFileSync(path.join(tmpRoot, '.kiro', 'steering', 'aegis.md'), '<!-- aegis:managed -->\n# Aegis Engineering Harness\n', 'utf8');
      fs.writeFileSync(path.join(tmpRoot, 'harness.config.json'), JSON.stringify({ version: '2.3.0', agentHost: 'cursor', gates: [{ name: 'Test', command: 'npm test' }] }), 'utf8');

      const out = execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', tmpRoot, '--upgrade', '--offline', '--skip-skills'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      assert.match(out, /Kiro\/Cursor/i, 'Deve avisar sobre remoção de suporte legado Kiro/Cursor');
      assert.equal(fs.existsSync(path.join(tmpRoot, '.cursor', 'hooks.json')), false, 'Remove .cursor/hooks.json gerenciado');
      assert.equal(fs.existsSync(path.join(tmpRoot, '.cursor', 'mcp.json')), false, 'Remove .cursor/mcp.json exclusivamente gerenciado');
      assert.equal(fs.existsSync(path.join(tmpRoot, '.cursor', 'user-rules.json')), true, 'Preserva arquivo customizado do usuário em .cursor/');
      assert.equal(fs.existsSync(path.join(tmpRoot, '.kiro')), false, 'Remove .kiro/steering/aegis.md gerenciado e diretórios vazios');
      const migratedCfg = JSON.parse(fs.readFileSync(path.join(tmpRoot, 'harness.config.json'), 'utf8'));
      assert.equal(migratedCfg.agentHost, 'all', 'Migra agentHost legado "cursor" para "all"');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('Issue #2 (BDD-03 / BDD-04 / GF-01 / GF-10): módulos opt-in desabilitados por padrão, ativáveis via CLI/config e preservados no --upgrade', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-issue2-modules-'));
    try {
      // 1. Instalação padrão: todos os 4 módulos opt-in = false; hallmark skill pulada; Mantis THREAT_MODEL criado
      const defRepo = path.join(tmpRoot, 'default-repo');
      fs.mkdirSync(defRepo, { recursive: true });
      fs.writeFileSync(path.join(defRepo, 'package.json'), JSON.stringify({ name: 'def-app', version: '1.0.0' }), 'utf8');
      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', defRepo, '--offline', '--skip-global-duplicates'], { stdio: 'ignore' });
      const defCfg = JSON.parse(fs.readFileSync(path.join(defRepo, 'harness.config.json'), 'utf8'));
      assert.deepEqual(defCfg.modules, { finops: false, hallmark: false, mutation: false, livingDocs: false });
      assert.equal(fs.existsSync(path.join(defRepo, 'workspace', 'kb', 'THREAT_MODEL.md')), true, 'Mantis é obrigatório');
      assert.equal(fs.existsSync(path.join(defRepo, '.agents', 'skills', 'hallmark')), false, 'Skill hallmark não instalada sem --with-hallmark');

      // 2. Instalação com --with-hallmark --with-mutation --with-living-docs --with-finops ativa todos e instala skill hallmark + scripts FinOps
      const optRepo = path.join(tmpRoot, 'optin-repo');
      fs.mkdirSync(optRepo, { recursive: true });
      fs.writeFileSync(path.join(optRepo, 'package.json'), JSON.stringify({ name: 'opt-app', version: '1.0.0' }), 'utf8');
      execFileSync(
        process.execPath,
        [INIT_SCRIPT_MJS, '--target', optRepo, '--offline', '--skip-global-duplicates', '--with-finops', '--with-hallmark', '--with-mutation', '--with-living-docs'],
        { stdio: 'ignore' },
      );
      const optCfg = JSON.parse(fs.readFileSync(path.join(optRepo, 'harness.config.json'), 'utf8'));
      assert.deepEqual(optCfg.modules, { finops: true, hallmark: true, mutation: true, livingDocs: true });
      assert.equal(fs.existsSync(path.join(optRepo, '.agents', 'skills', 'hallmark', 'SKILL.md')), true, 'Skill hallmark instalada com --with-hallmark');
      assert.equal(fs.existsSync(path.join(optRepo, '.agents', 'scripts', 'aegis-commit.mjs')), true, 'FinOps instalado com --with-finops');

      // 3. GF-01: --upgrade sem flags preserva módulos já habilitados em harness.config.json
      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', optRepo, '--upgrade', '--offline', '--skip-skills'], { stdio: 'ignore' });
      const upgradedCfg = JSON.parse(fs.readFileSync(path.join(optRepo, 'harness.config.json'), 'utf8'));
      assert.deepEqual(upgradedCfg.modules, { finops: true, hallmark: true, mutation: true, livingDocs: true });

      // 4. GF-10 & Prototype Pollution: isOptionalModuleEnabled suporta config legado sem chave modules (default false), aliases e rejeita __proto__/constructor
      const { isOptionalModuleEnabled } = await import('../../templates/scripts/aegis-modules.mjs');
      assert.equal(isOptionalModuleEnabled({}, 'hallmark'), false);
      assert.equal(isOptionalModuleEnabled(null, 'mutation'), false);
      assert.equal(isOptionalModuleEnabled({ modules: { finops: true } }, 'constructor'), false);
      assert.equal(isOptionalModuleEnabled({ modules: { finops: true } }, '__proto__'), false);
      assert.equal(isOptionalModuleEnabled({ optionalModules: { 'living-docs': true } }, 'livingDocs'), true);
      assert.equal(isOptionalModuleEnabled({ modules: { livingDocs: true } }, 'living-docs'), true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
