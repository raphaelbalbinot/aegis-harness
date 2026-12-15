// @ts-check
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildLivingDocsAuditSection, checkDiagramSourcesStaleness, checkLivingDocsHealth } from '../../templates/scripts/living-docs-check.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MIN_WORKFLOW_USES_COUNT = 2;
const MAX_AGENTS_MD_BYTES = 6000;
const MAX_AGENTS_TEMPLATE_BYTES = 5200;
const EXPECTED_SOURCE_DIRS = [
  'bin',
  'templates/scripts',
  'scripts',
  'skills/sovereign/clean-code-audit/scripts',
  'skills/sovereign/skill-studio/scripts',
];
const EXPECTED_RULE_MODULES = [
  '.agents/rules/issue-workflow.md',
  '.agents/rules/runtime-infra.md',
  '.agents/rules/security-threat-model.md',
  '.agents/rules/ai-finops.md',
  '.agents/rules/web-frontend.md',
  '.agents/rules/debugging-tools-research.md',
  '.agents/rules/operational-modes.md',
];

function countFileTestMetrics(filePath) {
  let suites = 0;
  let tests = 0;
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    if (/^\s*describe\s*\(/.test(line)) suites += 1;
    else if (/^\s*(?:it|test)\s*\(/.test(line)) tests += 1;
    else if (/^\s*(?:await\s+)?t\.test\s*\(/.test(line)) tests += 1;
  }
  return { suites, tests };
}

function countGovernanceTestMetrics(governanceDir) {
  const files = fs.readdirSync(governanceDir).filter((name) => name.endsWith('.test.mjs')).sort();
  let suites = 0;
  let tests = 0;
  for (const fileName of files) {
    const fileMetrics = countFileTestMetrics(path.join(governanceDir, fileName));
    suites += fileMetrics.suites;
    tests += fileMetrics.tests;
  }
  return { files: files.length, suites, tests };
}

function assertWorkflowPinnedUses(relPath) {
  const absPath = path.join(REPO_ROOT, relPath);
  assert.equal(fs.existsSync(absPath), true, `Workflow obrigatório ausente: ${relPath}`);
  const content = fs.readFileSync(absPath, 'utf8');
  const usesLines = content.split(/\r?\n/).filter((line) => /^\s*(?:-\s*)?uses:\s*/.test(line));
  assert.ok(usesLines.length >= MIN_WORKFLOW_USES_COUNT, `${relPath} deve declarar steps uses:`);
  for (const usesLine of usesLines) {
    assert.match(usesLine, /@[0-9a-f]{40}\b/, `${relPath} deve pinar uses: por SHA-40: ${usesLine}`);
  }
}

describe('Living Docs Governance — Estado Atual In-Place (Anti-Tripona & Stale Docs — BDD-04, BDD-05, GF-06)', () => {
  it('Cenário 1: faz skip limpo quando docs/ não possui arquivos da Tríade Viva', () => {
    const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-ld-empty-'));
    try {
      const res = checkLivingDocsHealth(repoDir);
      assert.equal(res.ok, true);
      assert.equal(res.skipped, true);
      assert.equal(buildLivingDocsAuditSection(repoDir, ' M src/a.ts\n M src/b.ts\n'), '');
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it('Cenário 2: bloqueia cabeçalhos cronológicos/incrementais e ignora títulos legítimos e blocos de código cercados (BDD-04, GF-06)', () => {
    const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-ld-tripona-'));
    try {
      fs.mkdirSync(path.join(repoDir, 'docs'), { recursive: true });
      fs.writeFileSync(
        path.join(repoDir, 'docs', 'PRD.md'),
        [
          '# PRD',
          '## Histórico de Pedidos',
          '### Update de Perfil do Usuário',
          '```markdown',
          '## Atualização 2026-12-07',
          '```',
          '## Atualização 2026-12-07 — Novo Fluxo',
          '### Fix #42',
        ].join('\n'),
        'utf8'
      );
      const res = checkLivingDocsHealth(repoDir);
      assert.equal(res.ok, false);
      assert.equal(res.violations.length, 2, 'Deve detectar apenas os 2 cabeçalhos cronológicos fora de fence');
      assert.equal(res.violations[0].line, 7);
      assert.equal(res.violations[1].line, 8);
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it('Cenário 3: emite apenas sugestão consultiva para documento extenso (sem bloquear) e injeta alerta de Stale Docs no review (BDD-05)', () => {
    const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-ld-stale-'));
    try {
      fs.mkdirSync(path.join(repoDir, 'docs'), { recursive: true });
      const bigCleanDoc = `# Arquitetura\n## 1. Topologia\n${'Linha limpa de documentação consolidada.\n'.repeat(420)}`;
      fs.writeFileSync(path.join(repoDir, 'docs', 'ARCHITECTURE.md'), bigCleanDoc, 'utf8');

      const health = checkLivingDocsHealth(repoDir);
      assert.equal(health.ok, true, 'Tamanho extenso é consultivo e não deve bloquear');
      assert.equal(health.warnings.length, 1);

      const section = buildLivingDocsAuditSection(repoDir, ' M src/a.ts\n M src/b.ts\n');
      assert.match(section, /Alerta de Sincronia da Tríade Viva/i);
      assert.match(section, /Sugestão Consultiva/i);

      const sectionWhenUpdated = buildLivingDocsAuditSection(repoDir, 'M docs/ARCHITECTURE.md\n M src/a.ts\n M src/b.ts\n');
      assert.doesNotMatch(sectionWhenUpdated, /Alerta de Sincronia da Tríade Viva/i, 'Deve reconhecer 1ª linha trimada (GF-02)');

      const sectionOnSingleAdded = buildLivingDocsAuditSection(repoDir, 'A src/new-module.ts\n');
      assert.match(sectionOnSingleAdded, /Alerta de Sincronia da Tríade Viva/i, 'Deve alertar criação de 1 módulo de produção (BDD-05, GF-02)');
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it('Cenário 4: cabeçalhos Fase N e Sprint N emitem apenas warnings consultivos (não bloqueiam)', () => {
    const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-ld-advisory-'));
    try {
      fs.mkdirSync(path.join(repoDir, 'docs'), { recursive: true });
      fs.writeFileSync(
        path.join(repoDir, 'docs', 'ARCHITECTURE.md'),
        '# Arquitetura\n## Fase 1 — Ingestão\nDetalhes.\n### Sprint 2 — Orquestração\nDetalhes.\n',
        'utf8'
      );
      const res = checkLivingDocsHealth(repoDir);
      assert.equal(res.ok, true, 'Fase N e Sprint N não devem mais bloquear o gate');
      assert.equal(res.violations.length, 0);
      assert.equal(res.warnings.length, 2, 'Devem emitir 2 warnings consultivos');
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it('Cenário 5: BDD-06 / BDD-06b — sensor 0-token <!-- aegis-diagram-sources --> detecta diagramas desatualizados e bloqueia traversal', () => {
    const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-ld-diagrams-'));
    try {
      fs.mkdirSync(path.join(repoDir, 'docs', 'diagrams'), { recursive: true });
      fs.writeFileSync(
        path.join(repoDir, 'docs', 'ARCHITECTURE.md'),
        '# Arquitetura\n<!-- aegis-diagram-sources: src/core/, ../../etc/passwd, ../outside/ -->\n',
        'utf8'
      );
      fs.writeFileSync(
        path.join(repoDir, 'docs', 'diagrams', 'auth-flow.mmd'),
        '<!-- aegis-diagram-sources: src/auth/ -->\nflowchart LR\n  A --> B\n',
        'utf8'
      );

      // 1. Código em src/auth/ alterado sem atualizar docs/diagrams/auth-flow.mmd -> warning
      const stale = checkDiagramSourcesStaleness(repoDir, { touchedFiles: ['src/auth/login.ts'] });
      assert.equal(stale.warnings.length, 1);
      assert.match(stale.warnings[0], /docs\/diagrams\/auth-flow\.mmd/);
      assert.match(stale.warnings[0], /src\/auth\/login\.ts/);

      const healthStale = checkLivingDocsHealth(repoDir, { touchedFiles: ['src/auth/login.ts'] });
      assert.equal(healthStale.ok, true);
      assert.equal(healthStale.diagramStaleWarnings.length, 1);
      assert.ok(healthStale.warnings.some((w) => w.includes('DIAGRAM_STALE')));

      // 2. Quando o próprio diagrama é atualizado no diff -> warning desaparece
      const synced = checkDiagramSourcesStaleness(repoDir, { touchedFiles: ['src/auth/login.ts', 'docs/diagrams/auth-flow.mmd'] });
      assert.equal(synced.warnings.length, 0);

      // 3. Arquivo não relacionado e caminhos inseguros (..) -> 0 warnings, zero crash
      const unrelated = checkDiagramSourcesStaleness(repoDir, { touchedFiles: ['src/utils/math.ts', '../../etc/passwd'] });
      assert.equal(unrelated.warnings.length, 0);
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it('Cenário 6: BDD-09 & BDD-09b (GF-09) — bloqueia link relativo para alvo gitignored em README.md versionado e isenta doc que é ele próprio gitignored', () => {
    const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-ld-gitignored-404-'));
    try {
      fs.mkdirSync(path.join(repoDir, 'docs'), { recursive: true });
      fs.writeFileSync(path.join(repoDir, '.gitignore'), 'docs/FINOPS_HISTORY.md\ndocs/TCC_AEGIS_HARNESS_ABNT.md\n', 'utf8');
      fs.writeFileSync(path.join(repoDir, 'docs', 'FINOPS_HISTORY.md'), '# FinOps\n', 'utf8');
      fs.writeFileSync(path.join(repoDir, 'README.md'), '# Repo\nVeja [FinOps](./docs/FINOPS_HISTORY.md).\n', 'utf8');
      fs.writeFileSync(path.join(repoDir, 'docs', 'TCC_AEGIS_HARNESS_ABNT.md'), '# TCC\nVeja [FinOps](./FINOPS_HISTORY.md).\n', 'utf8');

      // 1. README.md versionado tocado com link para alvo gitignored -> bloqueia (404 no GitHub)
      const blocked = checkLivingDocsHealth(repoDir, { touchedFiles: ['README.md', 'docs/TCC_AEGIS_HARNESS_ABNT.md'] });
      assert.equal(blocked.ok, false);
      assert.equal(blocked.violations.length, 1);
      assert.equal(blocked.violations[0].file, 'README.md');
      assert.match(blocked.violations[0].reason, /gitignored|404/i);
      assert.equal(blocked.warnings.length, 0, 'BDD-09b: doc gitignored não deve gerar warning nem violação');

      // 2. Apenas doc gitignored tocado -> sem violações em docs gitignored (README.md intocado gera apenas warning)
      const onlyIgnoredTouched = checkLivingDocsHealth(repoDir, { touchedFiles: ['docs/TCC_AEGIS_HARNESS_ABNT.md'] });
      assert.equal(onlyIgnoredTouched.ok, true);
      assert.equal(onlyIgnoredTouched.violations.length, 0);
      assert.equal(onlyIgnoredTouched.warnings.length, 1);
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it('Cenário 7: BDD-13 & GF-12 — workflows GitHub Actions pinados por SHA-40, setup-python condicional e higiene de templates/README', () => {
    for (const relPath of ['.github/workflows/ci.yml', '.github/workflows/publish-npm.yml', '.github/workflows/sync-finops-pricing.yml', 'templates/github/workflows/audit.yml']) {
      assertWorkflowPinnedUses(relPath);
    }
    const ciYml = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
    assert.match(ciYml, /AEGIS_FINOPS_OFFLINE:\s*['"]1['"]/);
    assert.match(ciYml, /node templates\/scripts\/audit-verify\.mjs --serial/);
    assert.match(ciYml, /npm run simulate/);
    const auditYml = fs.readFileSync(path.join(REPO_ROOT, 'templates/github/workflows/audit.yml'), 'utf8');
    assert.match(auditYml, /hashFiles\('\*\*\/pyproject\.toml',\s*'\*\*\/requirements\.txt'\)\s*!=\s*''/);
    assert.match(auditYml, /actions\/setup-python@42375524e23c412d93fb67b49958b491fce71c38/);
    const tmTemplate = fs.readFileSync(path.join(REPO_ROOT, 'templates/workspace/kb/THREAT_MODEL.template.md'), 'utf8');
    assert.match(tmTemplate, /node \.agents\/scripts\/audit-verify\.mjs --sync-threat/);
    assert.doesNotMatch(tmTemplate, /node scripts\/audit-verify\.mjs --sync-threat/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'sources.manifest.json'), 'utf8')).version, '2.4.0');
    assert.doesNotMatch(fs.readFileSync(path.join(REPO_ROOT, 'README.pt-BR.md'), 'utf8'), /GEMINI_API_KEY="sua/);
    assert.doesNotMatch(fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8'), /GEMINI_API_KEY="your-key"/);
  });

  it('Cenário 8: BDD-14 & GF-08 — contagem dinâmica 1:1 de arquivos, suítes e testes em README, DIRETRIZES e slides + ARCHITECTURE atualizada', () => {
    const { files, suites, tests } = countGovernanceTestMetrics(path.join(REPO_ROOT, 'tests', 'governance'));
    const readmeEn = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
    const readmePt = fs.readFileSync(path.join(REPO_ROOT, 'README.pt-BR.md'), 'utf8');
    const diretrizes = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'DIRETRIZES_DOMINIO.md'), 'utf8');
    const deckPt = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'presentation', 'index.html'), 'utf8');
    const deckEn = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'presentation', 'en.html'), 'utf8');
    const archDoc = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'ARCHITECTURE.md'), 'utf8');

    assert.match(readmeEn, new RegExp(`${suites}%20suites%20%C2%B7%20${tests}%20passing`));
    assert.match(readmeEn, new RegExp(`\\(${files} files, ${suites} suites, ${tests} tests\\)`));
    assert.match(readmePt, new RegExp(`${suites}%20su(?:%C3%AD|í)tes%20(?:%C2%B7|·)%20${tests}%20verdes`));
    assert.match(readmePt, new RegExp(`\\(${files} arquivos, ${suites} suítes, ${tests} testes\\)`));
    assert.match(diretrizes, new RegExp(`\`${files}\` arquivos em \`tests/governance/\\*\\.test\\.mjs\`, \`${suites}\` suítes, \`${tests}\` testes`));
    assert.match(deckPt, new RegExp(`<span class="tech-tag">${suites} suítes · ${tests} testes verdes</span>`));
    assert.match(deckEn, new RegExp(`<span class="tech-tag">${suites} suites · ${tests} passing tests</span>`));
    assert.match(archDoc, /aegis-project-topology\.mjs/);
    assert.equal(fs.existsSync(path.join(REPO_ROOT, 'templates', '.git')), false, 'templates/.git residual deve ser removido');
    assert.equal(fs.existsSync(path.join(REPO_ROOT, 'bin', '__pycache__')), false, 'bin/__pycache__ residual deve ser removido');
    const postCommitPath = path.join(REPO_ROOT, '.git', 'hooks', 'post-commit');
    if (fs.existsSync(postCommitPath)) {
      assert.doesNotMatch(fs.readFileSync(postCommitPath, 'utf8'), /--amend/, '.git/hooks/post-commit não deve conter --amend');
    }
  });

  it('Cenário 9: BDD-01 (ACH-04) — dogfooding ativo em harness.config.json (modules, Lockfile Sync e sourceDirs expandido)', () => {
    const cfg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'harness.config.json'), 'utf8'));
    assert.equal(cfg.modules?.livingDocs, true, 'modules.livingDocs deve estar ativo');
    assert.equal(cfg.modules?.hallmark, true, 'modules.hallmark deve estar ativo');
    assert.deepEqual(cfg.architectureBoundaries?.sourceDirs, EXPECTED_SOURCE_DIRS);
    assert.deepEqual(cfg.deadCode?.sourceDirs, EXPECTED_SOURCE_DIRS);
    assert.ok(cfg.gates.some((g) => /check-lockfile-sync\.mjs/.test(String(g.command ?? ''))), 'Gate Lockfile Sync Check obrigatório');

    const doctorRaw = execFileSync(process.execPath, ['templates/scripts/aegis-doctor.mjs', '--json'], { cwd: REPO_ROOT, encoding: 'utf8', shell: false });
    const doctor = JSON.parse(doctorRaw);
    assert.equal(doctor.modules?.livingDocs, true);
    assert.equal(doctor.modules?.hallmark, true);

    for (const script of ['check-lockfile-sync.mjs', 'check-architecture-boundaries.mjs', 'check-dead-code.mjs']) {
      execFileSync(process.execPath, [path.join('templates', 'scripts', script)], { cwd: REPO_ROOT, stdio: 'pipe', shell: false });
    }
  });

  it('Cenário 10: BDD-02 (ACH-05) — AGENTS.md (< 6 KB) e template (<= 5,2 KB) roteiam os 7 módulos de .agents/rules/', () => {
    for (const [relPath, maxBytes] of [['AGENTS.md', MAX_AGENTS_MD_BYTES], ['templates/AGENTS.template.md', MAX_AGENTS_TEMPLATE_BYTES]]) {
      const content = fs.readFileSync(path.join(REPO_ROOT, String(relPath)), 'utf8');
      const byteSize = Buffer.byteLength(content, 'utf8');
      assert.ok(byteSize <= Number(maxBytes), `${relPath} excedeu teto de ${maxBytes} B: ${byteSize} bytes`);
      for (const modPath of EXPECTED_RULE_MODULES) {
        assert.ok(content.includes(modPath), `${relPath} deve rotear ${modPath}`);
      }
    }
  });

  it('Cenário 11: BDD-03 (ACH-05) — versões uniformizadas em v2.4.0 e templates GitHub sem resíduos .ps1', () => {
    for (const relPath of ['.agents/rules/operational-modes.md', 'templates/rules/operational-modes.md', 'templates/scripts/aegis-overrides.mjs', 'templates/scripts/aegis-commit.mjs']) {
      const content = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      assert.doesNotMatch(content, /v2\.5(?:\.0)?\b/, `${relPath} não deve conter rótulo residual v2.5`);
      assert.match(content, /v2\.4\.0/, `${relPath} deve referenciar v2.4.0`);
    }
    for (const relPath of ['README.md', 'README.pt-BR.md']) {
      assert.doesNotMatch(fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8'), /AEGIS HARNESS v2\.3/, `${relPath} não deve conter scorecard v2.3`);
    }
    for (const relPath of ['templates/github/ISSUE_TEMPLATE/01-feature-slice.md', 'templates/github/ISSUE_TEMPLATE/02-bug-fix.md']) {
      const tpl = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      assert.doesNotMatch(tpl, /review\.ps1|powershell/i, `${relPath} não deve conter resíduo PowerShell .ps1`);
      assert.match(tpl, /node \.agents\/scripts\/review\.mjs/, `${relPath} deve usar node .agents/scripts/review.mjs`);
    }
  });
});
