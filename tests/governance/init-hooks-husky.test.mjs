import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  detectAllProjectStacks,
  detectProjectStack,
  formatOptionalToolsHint,
  installGitPreCommitHook,
  migrateLegacyGitHooks,
} from '../../bin/init-harness.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const INIT_SCRIPT_MJS = path.join(REPO_ROOT, 'bin', 'init-harness.mjs');

describe('Aegis Harness v2.4 — Git Hooks, Husky v9, --commit & JS/TS Smart Sensors (BDD-04)', () => {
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
});
