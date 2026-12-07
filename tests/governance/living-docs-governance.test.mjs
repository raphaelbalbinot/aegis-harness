// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildLivingDocsAuditSection, checkLivingDocsHealth } from '../../templates/scripts/living-docs-check.mjs';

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
});
