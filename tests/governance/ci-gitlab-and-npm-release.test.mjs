// @ts-check
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const INIT_SCRIPT = path.join(REPO_ROOT, 'bin', 'init-harness.mjs');
const PINNED_USES_RE = /^[a-z0-9_.-]+\/[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*@[0-9a-f]{40}$/i;

function extractWorkflowUses(yamlText) {
  return yamlText
    .split(/\r?\n/)
    .map((line) => line.match(/^\s*(?:-\s*)?uses:\s*([^\s#]+)/)?.[1] ?? '')
    .filter(Boolean);
}

function runInitHarness(targetDir, extraArgs = []) {
  execFileSync(
    process.execPath,
    [INIT_SCRIPT, '--target', targetDir, '--agent', 'antigravity', '--skip-skills', ...extraArgs],
    { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
}

function createTempRepo(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo', version: '1.0.0' }), 'utf8');
  return dir;
}

describe('Issue #4 — CI Multi-OS, GitLab CI & Publicação Versionada no npm (v2.4.0)', () => {
  it('BDD-01: ci.yml executa matriz ubuntu-latest + windows-latest com Actions fixadas por SHA-40', () => {
    const ciText = fs.readFileSync(path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
    const usesList = extractWorkflowUses(ciText);
    assert.ok(usesList.length >= 3, 'ci.yml deve declarar actions checkout, setup-node e setup-python');
    for (const ref of usesList) {
      assert.match(ref, PINNED_USES_RE, `Action não fixada por SHA-40 em ci.yml: ${ref}`);
    }
    assert.match(ciText, /fail-fast:\s*false/);
    assert.match(ciText, /ubuntu-latest/);
    assert.match(ciText, /windows-latest/);
    assert.match(ciText, /runs-on:\s*\$\{\{\s*matrix\.os\s*\}\}/);
    assert.match(ciText, /npm run dogfood:skills/);
    assert.match(ciText, /audit-verify\.mjs --serial/);
    assert.match(ciText, /npm run simulate/);
  });

  it('BDD-02: publish-npm.yml usa gatilho único release, SHA-40, pré-gates e npm publish --provenance', () => {
    const wfPath = path.join(REPO_ROOT, '.github', 'workflows', 'publish-npm.yml');
    assert.ok(fs.existsSync(wfPath), '.github/workflows/publish-npm.yml deve existir');
    const wfText = fs.readFileSync(wfPath, 'utf8');
    const usesList = extractWorkflowUses(wfText);
    assert.ok(usesList.length >= 2, 'publish-npm.yml deve declarar actions checkout e setup-node');
    for (const ref of usesList) {
      assert.match(ref, PINNED_USES_RE, `Action não fixada por SHA-40 em publish-npm.yml: ${ref}`);
    }
    assert.match(wfText, /release:\s*\r?\n\s*types:\s*\[published\]/);
    assert.doesNotMatch(wfText, /tags:\s*\r?\n\s*-\s*['"]?v\*/i, 'Não usar gatilho duplo push.tags + release para evitar EPUBLISHCONFLICT');
    assert.match(wfText, /contents:\s*read/);
    assert.match(wfText, /id-token:\s*write/);
    assert.match(wfText, /registry-url:\s*['"]https:\/\/registry\.npmjs\.org['"]/);
    assert.match(wfText, /RELEASE_TAG:/);
    assert.match(wfText, /npm run dogfood:skills/);
    assert.match(wfText, /audit-verify\.mjs --serial/);
    assert.match(wfText, /npm run simulate/);
    assert.match(wfText, /npm pack --dry-run/);
    assert.match(wfText, /npm publish --provenance --access public/);
    assert.match(wfText, /NODE_AUTH_TOKEN:\s*\$\{\{\s*secrets\.NPM_TOKEN\s*\}\}/);
  });

  it('BDD-03a: templates/gitlab/.gitlab-ci.yml usa node:22 (com git), fail-closed e sem scripts remotos', () => {
    const tplPath = path.join(REPO_ROOT, 'templates', 'gitlab', '.gitlab-ci.yml');
    assert.ok(fs.existsSync(tplPath), 'templates/gitlab/.gitlab-ci.yml deve existir');
    const content = fs.readFileSync(tplPath, 'utf8');
    assert.match(content, /^image:\s*node:22\s*$/m, 'Deve usar image: node:22 (Debian com git nativo, não alpine)');
    assert.doesNotMatch(content, /node:22-alpine/i);
    assert.doesNotMatch(content, /curl\s+.*\|\s*(?:sh|bash)/i);
    assert.match(content, /AEGIS_FINOPS_OFFLINE:\s*["']1["']/);
    assert.match(content, /\.agents\/scripts\/audit-verify\.mjs/);
    assert.match(content, /\.agent\/scripts\/audit-verify\.mjs/);
    assert.match(content, /scripts\/audit-verify\.mjs/);
  });

  it('BDD-03b: init-harness.mjs instala .gitlab-ci.yml e omite .github/ em repo puramente GitLab, mas preserva .github/ em repo GitHub', () => {
    const gitlabRepo = createTempRepo('aegis-gitlab-repo-');
    const githubRepo = createTempRepo('aegis-github-repo-');
    try {
      fs.mkdirSync(path.join(gitlabRepo, '.git'), { recursive: true });
      fs.writeFileSync(
        path.join(gitlabRepo, '.git', 'config'),
        '[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = https://gitlab.corp.internal/platform/api.git\n',
        'utf8',
      );
      runInitHarness(gitlabRepo);
      assert.ok(fs.existsSync(path.join(gitlabRepo, '.gitlab-ci.yml')), 'Repo GitLab deve receber .gitlab-ci.yml');
      assert.ok(!fs.existsSync(path.join(gitlabRepo, '.github')), 'Repo puramente GitLab não deve ser poluído com .github/');

      const customPipeline = '# custom corporate gitlab pipeline\nstages:\n  - test\n';
      fs.writeFileSync(path.join(gitlabRepo, '.gitlab-ci.yml'), customPipeline, 'utf8');
      runInitHarness(gitlabRepo);
      assert.equal(fs.readFileSync(path.join(gitlabRepo, '.gitlab-ci.yml'), 'utf8'), customPipeline, 'Não deve sobrescrever .gitlab-ci.yml sem --force');

      runInitHarness(gitlabRepo, ['--force']);
      assert.match(fs.readFileSync(path.join(gitlabRepo, '.gitlab-ci.yml'), 'utf8'), /audit-verify\.mjs/, 'Com --force deve atualizar .gitlab-ci.yml');

      fs.mkdirSync(path.join(githubRepo, '.git'), { recursive: true });
      fs.writeFileSync(
        path.join(githubRepo, '.git', 'config'),
        '[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = https://github.com/acme/web-app.git\n',
        'utf8',
      );
      runInitHarness(githubRepo);
      assert.ok(fs.existsSync(path.join(githubRepo, '.github', 'workflows', 'audit.yml')), 'Repo GitHub deve receber .github/workflows/audit.yml');
      assert.ok(!fs.existsSync(path.join(githubRepo, '.gitlab-ci.yml')), 'Repo GitHub não deve receber .gitlab-ci.yml');

      // Edge case (2º Goldfish): Git worktree de repo puramente GitLab (config reside em commonGitDir)
      const wtParent = createTempRepo('aegis-gitlab-wt-main-');
      const wtWorktree = path.join(wtParent, 'wt-feature');
      try {
        const wtGitDir = path.join(wtParent, '.git', 'worktrees', 'wt-feature');
        fs.mkdirSync(wtGitDir, { recursive: true });
        fs.writeFileSync(
          path.join(wtParent, '.git', 'config'),
          '[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = https://gitlab.corp.internal/platform/wt-api.git\n',
          'utf8',
        );
        fs.writeFileSync(path.join(wtParent, '.git', 'HEAD'), 'ref: refs/heads/main\n', 'utf8');
        fs.writeFileSync(path.join(wtGitDir, 'HEAD'), 'ref: refs/heads/feat\n', 'utf8');
        fs.writeFileSync(path.join(wtGitDir, 'commondir'), '../..\n', 'utf8');
        fs.mkdirSync(wtWorktree, { recursive: true });
        fs.writeFileSync(path.join(wtGitDir, 'gitdir'), `${path.join(wtWorktree, '.git').replace(/\\/g, '/')}\n`, 'utf8');
        fs.writeFileSync(path.join(wtWorktree, '.git'), `gitdir: ${wtGitDir.replace(/\\/g, '/')}\n`, 'utf8');
        fs.writeFileSync(path.join(wtWorktree, 'package.json'), JSON.stringify({ name: 'wt-demo', version: '1.0.0' }), 'utf8');
        runInitHarness(wtWorktree);
        assert.ok(fs.existsSync(path.join(wtWorktree, '.gitlab-ci.yml')), 'Git worktree GitLab deve detectar remote via commonGitDir e instalar .gitlab-ci.yml');
        assert.ok(!fs.existsSync(path.join(wtWorktree, '.github')), 'Git worktree puramente GitLab não deve receber .github/');
      } finally {
        fs.rmSync(wtParent, { recursive: true, force: true });
      }
    } finally {
      fs.rmSync(gitlabRepo, { recursive: true, force: true });
      fs.rmSync(githubRepo, { recursive: true, force: true });
    }
  });

  it('BDD-04: package.json v2.4.0 e npm pack --dry-run --json empacotam apenas artefatos de produção', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
    assert.equal(pkg.name, 'aegis-engineering-harness');
    assert.equal(pkg.version, '2.4.0');
    assert.equal(pkg.bin?.['aegis-engineering-harness'], './bin/init-harness.mjs');
    assert.equal(pkg.repository?.type, 'git');
    assert.equal(pkg.repository?.url, 'https://github.com/raphaelbalbinot/aegis-harness.git');
    assert.ok(Array.isArray(pkg.files) && pkg.files.length >= 6, 'package.json deve declarar allowlist files');
    assert.ok(typeof pkg.homepage === 'string' && pkg.homepage.includes('github.com/raphaelbalbinot/aegis-harness'));

    const npmCliJs = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    const rawPack = fs.existsSync(npmCliJs)
      ? execFileSync(process.execPath, [npmCliJs, 'pack', '--dry-run', '--json'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      : execFileSync('npm', ['pack', '--dry-run', '--json'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    const parsed = JSON.parse(rawPack);
    const filePaths = (parsed[0]?.files ?? []).map((entry) => entry.path);
    assert.ok(filePaths.includes('bin/init-harness.mjs'));
    assert.ok(filePaths.includes('templates/gitlab/.gitlab-ci.yml'));
    assert.ok(filePaths.includes('sources.manifest.json'));
    assert.ok(filePaths.includes('SKILL.md'));
    assert.ok(filePaths.includes('LICENSE'));
    assert.ok(filePaths.includes('README.md'));

    const forbiddenPrefixes = [
      '.github/',
      'scripts/',
      'tests/',
      'docs/',
      'scratch/',
      '.agents/',
      '.claude/',
      '.opencode/',
      '.hallmark/',
      'workspace/',
    ];
    const forbiddenExact = new Set(['AGENTS.md', 'CLAUDE.md', 'harness.config.json']);
    for (const packedPath of filePaths) {
      for (const prefix of forbiddenPrefixes) {
        assert.ok(!packedPath.startsWith(prefix), `Tarball npm não deve conter ${packedPath}`);
      }
      assert.ok(!forbiddenExact.has(packedPath), `Tarball npm não deve conter ${packedPath}`);
    }

    const skillMd = fs.readFileSync(path.join(REPO_ROOT, 'SKILL.md'), 'utf8');
    assert.doesNotMatch(skillMd, /C:\\Users\\|\/Users\//i, 'SKILL.md não pode vazar caminho pessoal no pacote npm');
    assert.doesNotMatch(skillMd, /main\.tar\.gz/i, 'SKILL.md não deve referenciar main.tar.gz mutável');
  });

  it('BDD-06: Acervo Documental substitui main.tar.gz mutável por npx aegis-engineering-harness@latest / @2.4.0', () => {
    const docsToCheck = [
      'README.md',
      'README.pt-BR.md',
      'docs/PRD.md',
      'docs/ARCHITECTURE.md',
      'docs/DIRETRIZES_DOMINIO.md',
      'docs/presentation/index.html',
      'docs/presentation/en.html',
      'SKILL.md',
    ];
    for (const relPath of docsToCheck) {
      const text = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      assert.doesNotMatch(text, /main\.tar\.gz/i, `${relPath} não deve mais usar tarball mutável main.tar.gz`);
    }
    const readme = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
    assert.match(readme, /npx\s+(?:-y\s+)?aegis-engineering-harness@(?:latest|2\.4\.0)/);
    const readmePt = fs.readFileSync(path.join(REPO_ROOT, 'README.pt-BR.md'), 'utf8');
    assert.match(readmePt, /npx\s+(?:-y\s+)?aegis-engineering-harness@(?:latest|2\.4\.0)/);
  });
});

describe('Issue #23 — Suporte a branch master em templates/github/workflows/audit.yml e --upgrade', () => {
  it('BDD-23.1: audit.yml instalado monitora main e master em push e pull_request preservando SHA-40', () => {
    const repo = createTempRepo('aegis-issue23-fresh-');
    try {
      runInitHarness(repo);
      const wfPath = path.join(repo, '.github', 'workflows', 'audit.yml');
      assert.ok(fs.existsSync(wfPath), '.github/workflows/audit.yml deve ser instalado');
      const content = fs.readFileSync(wfPath, 'utf8');
      const usesList = extractWorkflowUses(content);
      assert.ok(usesList.length >= 3, 'audit.yml deve declarar actions checkout, setup-node e setup-python');
      for (const ref of usesList) {
        assert.match(ref, PINNED_USES_RE, `Action não fixada por SHA-40 em audit.yml: ${ref}`);
      }
      assert.match(content, /push:\s*\r?\n\s*branches:\s*\r?\n\s*-\s+main\s*\r?\n\s*-\s+master\s*\r?\n\s*-\s+feat\/\*/);
      assert.match(content, /pull_request:\s*\r?\n\s*branches:\s*\r?\n\s*-\s+main\s*\r?\n\s*-\s+master\b/);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it('BDD-23.2: --upgrade sem --force migra audit.yml legado do Aegis (só main) para incluir master', () => {
    const repo = createTempRepo('aegis-issue23-upgrade-legacy-');
    try {
      runInitHarness(repo);
      const wfPath = path.join(repo, '.github', 'workflows', 'audit.yml');
      const legacyWorkflow = [
        'name: "Aegis Harness — Mini-Auditoria Determinística & Governança"',
        '',
        'on:',
        '  push:',
        '    branches:',
        '      - main',
        '      - feat/*',
        '  pull_request:',
        '    branches:',
        '      - main',
        '',
      ].join('\n');
      fs.writeFileSync(wfPath, legacyWorkflow, 'utf8');

      runInitHarness(repo, ['--upgrade']);
      const upgraded = fs.readFileSync(wfPath, 'utf8');
      assert.match(upgraded, /^\s*-\s+master\s*$/m, '--upgrade deve migrar audit.yml legado do Aegis para incluir - master');
      assert.match(upgraded, /pull_request:\s*\r?\n\s*branches:\s*\r?\n\s*-\s+main\s*\r?\n\s*-\s+master\b/);
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it('BDD-23.3: --upgrade sem --force preserva byte a byte um audit.yml customizado de terceiros', () => {
    const repo = createTempRepo('aegis-issue23-upgrade-custom-');
    try {
      runInitHarness(repo);
      const wfPath = path.join(repo, '.github', 'workflows', 'audit.yml');
      const customWorkflow = [
        'name: "Custom Corporate Audit Pipeline"',
        '',
        'on:',
        '  push:',
        '    branches:',
        '      - main',
        '',
        'jobs:',
        '  custom:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: echo "custom"',
        '',
      ].join('\n');
      fs.writeFileSync(wfPath, customWorkflow, 'utf8');

      runInitHarness(repo, ['--upgrade']);
      const afterUpgrade = fs.readFileSync(wfPath, 'utf8');
      assert.equal(afterUpgrade, customWorkflow, 'Workflow customizado de terceiros deve permanecer byte a byte intocado');
    } finally {
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });
});
