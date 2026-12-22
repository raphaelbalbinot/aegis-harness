import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { detectProjectStack } from '../../bin/init-harness.mjs';
import { readJsonSafe } from '../../templates/scripts/aegis-runtime-core.mjs';
import { syncDetectedStacksToConfig } from '../../templates/scripts/audit-verify.mjs';
import { checkJsDeadCode } from '../../templates/scripts/check-dead-code.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const INIT_SCRIPT_MJS = path.join(REPO_ROOT, 'bin', 'init-harness.mjs');

describe('Aegis Harness v2.4 — Smart Upgrade, Legacy Migration & Opt-in Modules (BDD-04)', () => {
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
      // 1. Instalação padrão: todos os 3 módulos opt-in = false; gemini-frontend-design sempre instalada; Mantis THREAT_MODEL criado
      const defRepo = path.join(tmpRoot, 'default-repo');
      fs.mkdirSync(defRepo, { recursive: true });
      fs.writeFileSync(path.join(defRepo, 'package.json'), JSON.stringify({ name: 'def-app', version: '1.0.0' }), 'utf8');
      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', defRepo, '--offline', '--skip-global-duplicates'], { stdio: 'ignore' });
      const defCfg = JSON.parse(fs.readFileSync(path.join(defRepo, 'harness.config.json'), 'utf8'));
      assert.deepEqual(defCfg.modules, { finops: false, uiDesign: true, mutation: false, livingDocs: false });
      assert.equal(fs.existsSync(path.join(defRepo, 'workspace', 'kb', 'THREAT_MODEL.md')), true, 'Mantis é obrigatório');
      assert.equal(fs.existsSync(path.join(defRepo, '.agents', 'skills', 'gemini-frontend-design', 'SKILL.md')), true, 'Skill gemini-frontend-design instalada por padrão');

      // 2. Instalação com --with-mutation --with-living-docs --with-finops ativa todos e instala scripts FinOps
      const optRepo = path.join(tmpRoot, 'optin-repo');
      fs.mkdirSync(optRepo, { recursive: true });
      fs.writeFileSync(path.join(optRepo, 'package.json'), JSON.stringify({ name: 'opt-app', version: '1.0.0' }), 'utf8');
      execFileSync(
        process.execPath,
        [INIT_SCRIPT_MJS, '--target', optRepo, '--offline', '--skip-global-duplicates', '--with-finops', '--with-mutation', '--with-living-docs'],
        { stdio: 'ignore' },
      );
      const optCfg = JSON.parse(fs.readFileSync(path.join(optRepo, 'harness.config.json'), 'utf8'));
      assert.deepEqual(optCfg.modules, { finops: true, uiDesign: true, mutation: true, livingDocs: true });
      assert.equal(fs.existsSync(path.join(optRepo, '.agents', 'skills', 'gemini-frontend-design', 'SKILL.md')), true, 'Skill gemini-frontend-design sempre instalada');
      assert.equal(fs.existsSync(path.join(optRepo, '.agents', 'scripts', 'aegis-commit.mjs')), true, 'FinOps instalado com --with-finops');

      // 3. GF-01: --upgrade sem flags preserva módulos já habilitados em harness.config.json
      execFileSync(process.execPath, [INIT_SCRIPT_MJS, '--target', optRepo, '--upgrade', '--offline', '--skip-skills'], { stdio: 'ignore' });
      const upgradedCfg = JSON.parse(fs.readFileSync(path.join(optRepo, 'harness.config.json'), 'utf8'));
      assert.deepEqual(upgradedCfg.modules, { finops: true, uiDesign: true, mutation: true, livingDocs: true });

      // 4. GF-10 & Prototype Pollution: isOptionalModuleEnabled suporta config legado sem chave modules (default false), aliases e rejeita __proto__/constructor
      const { isOptionalModuleEnabled } = await import('../../templates/scripts/aegis-modules.mjs');
      assert.equal(isOptionalModuleEnabled({}, 'finops'), false);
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
