import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { detectCustomRuleOverlaps } from '../../bin/lib/upgrade-diff.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const INIT_SCRIPT_MJS = path.join(REPO_ROOT, 'bin', 'init-harness.mjs');

/** @type {string[]} */
const tempDirs = [];

function createTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe('Calibração do detector de sobreposição de rules (upgrade-diff.mjs)', () => {
  after(() => {
    for (const dir of tempDirs) {
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('BDD-01a: deve ignorar sub-bullets indentados mesmo com termos de domínio (GF-04)', () => {
    const rulesDir = createTempDir('aegis-overlap-bdd01a-');
    fs.writeFileSync(
      path.join(rulesDir, 'security-threat-model.md'),
      '<!-- aegis:managed -->\n## Proteção Contra Injeção de Comandos\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(rulesDir, 'project-custom.md'),
      '# Custom\n1. **Tema Isolado**\n      - **Proteção Contra Injeção de Comandos:** detalhe interno\n',
      'utf8',
    );

    const overlaps = detectCustomRuleOverlaps(rulesDir);
    assert.deepEqual(overlaps, []);
  });

  it('BDD-01b: deve ignorar vocabulário estrutural de fases do Aegis em headings raiz sem alterar arquivos (GF-04)', () => {
    const rulesDir = createTempDir('aegis-overlap-bdd01b-');
    const customPath = path.join(rulesDir, 'project-frontend.md');
    const customContent = '# Frontend\n## VERIFY / REVIEW de Skills e Gates\n';
    fs.writeFileSync(
      path.join(rulesDir, 'issue-workflow.md'),
      '<!-- aegis:managed -->\n## VERIFY / REVIEW e Gates de Plan\n',
      'utf8',
    );
    fs.writeFileSync(customPath, customContent, 'utf8');

    const overlaps = detectCustomRuleOverlaps(rulesDir);
    assert.deepEqual(overlaps, []);
    assert.equal(fs.readFileSync(customPath, 'utf8'), customContent);
  });

  it('BDD-02: deve ignorar sobreposição fraca em tópicos longos (< 50% e < 3 palavras) e blocos cercados (GF-06)', () => {
    const rulesDir = createTempDir('aegis-overlap-bdd02-');
    fs.writeFileSync(
      path.join(rulesDir, 'ai-finops.md'),
      '<!-- aegis:managed -->\n## Política de Cache e Telemetria de Custos para Pipelines LLM\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(rulesDir, 'project-erp.md'),
      [
        '# ERP',
        '## Política de Custos para Relatórios Financeiros Mensais do ERP',
        '```markdown',
        '## Política de Cache e Telemetria de Custos para Pipelines LLM',
        '```',
      ].join('\n'),
      'utf8',
    );

    const overlaps = detectCustomRuleOverlaps(rulesDir);
    assert.deepEqual(overlaps, []);
  });

  it('BDD-03a: deve detectar sobreposição real na fronteira proporcional (shared === 2 && ratio >= 50%, GF-04)', () => {
    const rulesDir = createTempDir('aegis-overlap-bdd03a-');
    fs.writeFileSync(
      path.join(rulesDir, 'security-threat-model.md'),
      '<!-- aegis:managed -->\n## Autenticação de Sessões\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(rulesDir, 'project-auth.md'),
      '# Auth\n1. **Autenticação de Sessões Corporativas**\n',
      'utf8',
    );

    const overlaps = detectCustomRuleOverlaps(rulesDir);
    assert.equal(overlaps.length, 1);
    assert.equal(overlaps[0].customFile, 'project-auth.md');
    assert.equal(overlaps[0].managedFile, 'security-threat-model.md');
  });

  it('BDD-03b: deve detectar sobreposição forte (shared >= 3) com NFD, BOM, CRLF, ordenação determinística e lidar com diretórios vazios/inexistentes (GF-01, GF-02, GF-03)', () => {
    const rulesDir = createTempDir('aegis-overlap-bdd03b-');
    const nfdHeading = '## Proteção Contra Injeção de Comandos em Subprocessos'.normalize('NFD');
    fs.writeFileSync(
      path.join(rulesDir, 'z-managed.md'),
      `\uFEFF<!-- aegis:managed -->\r\n${nfdHeading}\r\n`,
      'utf8',
    );
    fs.writeFileSync(
      path.join(rulesDir, 'a-managed.md'),
      `\uFEFF<!-- aegis:managed -->\r\n${nfdHeading}\r\n`,
      'utf8',
    );
    fs.writeFileSync(
      path.join(rulesDir, 'project-security.md'),
      '# Sec\r\n## Cache de Cache\r\n1. **Protecao Contra Injecao de Comandos e Auditoria de Endpoints Remotos**\r\n',
      'utf8',
    );
    fs.mkdirSync(path.join(rulesDir, 'nested.md'));

    const overlaps = detectCustomRuleOverlaps(rulesDir);
    assert.equal(overlaps.length, 1);
    assert.equal(overlaps[0].customFile, 'project-security.md');
    assert.equal(overlaps[0].managedFile, 'a-managed.md');

    const emptyDir = createTempDir('aegis-overlap-empty-');
    assert.deepEqual(detectCustomRuleOverlaps(emptyDir), []);
    assert.deepEqual(detectCustomRuleOverlaps(path.join(emptyDir, 'missing-dir')), []);
    const fileInsteadOfDir = path.join(emptyDir, 'not-a-dir.md');
    fs.writeFileSync(fileInsteadOfDir, '# file\n', 'utf8');
    assert.deepEqual(detectCustomRuleOverlaps(fileInsteadOfDir), []);
  });

  it('BDD-04: costura real via CLI (--upgrade) não emite falso positivo em sub-bullets de fases e emite alerta read-only em sobreposição real (GF-05)', () => {
    const repoDir = createTempDir('aegis-overlap-cli-');
    fs.writeFileSync(path.join(repoDir, 'package.json'), JSON.stringify({ name: 'overlap-cli-test', version: '1.0.0' }));
    const rulesDir = path.join(repoDir, '.agents', 'rules');
    fs.mkdirSync(rulesDir, { recursive: true });
    const frontendRulePath = path.join(rulesDir, 'project-frontend.md');
    const frontendRuleContent = [
      '# Frontend',
      '1. **Evidência Obrigatória:**',
      '      - **Antes (`PLAN`):** checar skills de UI.',
      '      - **Depois (`VERIFY`/`REVIEW`):** registrar resumo objetivo.',
    ].join('\n');
    fs.writeFileSync(frontendRulePath, frontendRuleContent, 'utf8');

    const firstOut = execFileSync(
      process.execPath,
      [INIT_SCRIPT_MJS, '--target', repoDir, '--upgrade', '--offline', '--skip-skills', '--skip-global-duplicates'],
      { encoding: 'utf8' },
    );
    assert.ok(fs.existsSync(path.join(rulesDir, 'issue-workflow.md')), 'issue-workflow.md deve estar instalado');
    assert.equal(firstOut.includes('[Rule Overlap]'), false, `Não deve emitir falso positivo: ${firstOut}`);
    assert.equal(fs.readFileSync(frontendRulePath, 'utf8'), frontendRuleContent);

    const overlapRulePath = path.join(rulesDir, 'project-security.md');
    const overlapRuleContent = [
      '# Segurança Local',
      '1. **Análise Estruturada de Causa Raiz em Incidentes**',
    ].join('\n');
    fs.writeFileSync(overlapRulePath, overlapRuleContent, 'utf8');

    const secondOut = execFileSync(
      process.execPath,
      [INIT_SCRIPT_MJS, '--target', repoDir, '--upgrade', '--offline', '--skip-skills', '--skip-global-duplicates'],
      { encoding: 'utf8' },
    );
    assert.ok(secondOut.includes('[Rule Overlap]'), `Deve emitir alerta para sobreposição real: ${secondOut}`);
    assert.ok(secondOut.includes('project-security.md'), 'Deve citar o arquivo customizado com sobreposição real');
    assert.equal(fs.readFileSync(overlapRulePath, 'utf8'), overlapRuleContent, 'Nunca deve modificar a rule customizada');
  });
});
