// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildLivingDocsAuditSection, checkDiagramSourcesStaleness, checkLivingDocsHealth } from '../../templates/scripts/living-docs-check.mjs';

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
});
