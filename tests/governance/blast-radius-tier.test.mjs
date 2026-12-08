// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  WEB_FRONTEND_SKILLS,
  buildGraph,
  calculateBlastRadius,
  calculateMultiTargetBlastRadius,
  computeCeremonyTier,
  computeRecommendedSkills,
  isSecuritySurfaceFile,
  resolveDefaultRootDir,
} from '../../templates/scripts/blast-radius.mjs';

/**
 * Cria um repositório temporário isolado com a árvore de arquivos fornecida.
 * @param {Record<string, string>} files
 */
function createTempRepo(files) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-blast-tier-'));
  for (const [relPath, content] of Object.entries(files)) {
    const absPath = path.join(tmpDir, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content, 'utf8');
  }
  return tmpDir;
}

describe('blast-radius.mjs — Motor Políglota Universal & Fast-Track XS_EXPRESS (GF-03, GF-04, GF-05)', () => {
  it('1. classifica 1 arquivo de produção isolado (0 consumidores, LOW, fora do Eixo B) como XS_EXPRESS', () => {
    const tmpDir = createTempRepo({
      'src/utils/math-helper.ts': 'export function sum(a: number, b: number) { return a + b; }\n',
    });
    const fileMap = buildGraph(tmpDir);
    const singleReport = calculateBlastRadius('src/utils/math-helper.ts', fileMap);

    assert.equal(singleReport.error, undefined);
    assert.equal(singleReport.isTest, false);
    assert.equal(singleReport.riskLevel, 'LOW');
    assert.equal(singleReport.securitySurfaceTouched, false);
    assert.deepEqual(singleReport.relatedDocs, []);
    assert.equal(singleReport.ceremonyTier, 'XS_EXPRESS');
    assert.equal(singleReport.planGoldfishRequired, false, 'BDD-05: XS_EXPRESS dispensa 1º Goldfish no plano');
    assert.equal(singleReport.codeGoldfishRequired, true, 'BDD-05: XS_EXPRESS mantém 2º Goldfish obrigatório');
    assert.equal(singleReport.goldfishRequired, true, 'Goldfish de código deve ser obrigatório em XS_EXPRESS');

    const multiReport = calculateMultiTargetBlastRadius(['src/utils/math-helper.ts'], fileMap);
    assert.equal(multiReport.securitySurfaceTouched, false);
    assert.deepEqual(multiReport.relatedDocs, []);
    assert.equal(multiReport.ceremonyTier, 'XS_EXPRESS');
    assert.equal(multiReport.planGoldfishRequired, false);
    assert.equal(multiReport.codeGoldfishRequired, true);
    assert.equal(multiReport.goldfishRequired, true);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1b. não gera falso positivo de superfície de segurança para src/utils/author-profile.ts (GF-02)', () => {
    const tmpDir = createTempRepo({
      'src/utils/author-profile.ts': 'export function getAuthorBio(name: string) { return name; }\n',
    });
    const fileMap = buildGraph(tmpDir);
    const singleReport = calculateBlastRadius('src/utils/author-profile.ts', fileMap);

    assert.equal(singleReport.securitySurfaceTouched, false);
    assert.deepEqual(singleReport.relatedDocs, []);
    assert.equal(singleReport.ceremonyTier, 'XS_EXPRESS');
  });

  it('2. classifica 1 arquivo de produção isolado + 1 arquivo de teste TDD (.test.mjs) como XS_EXPRESS (GF-03 TDD-safe)', () => {
    const tmpDir = createTempRepo({
      'lib/formatter.mjs': 'export function formatName(name) { return name.trim(); }\n',
      'tests/formatter.test.mjs':
        "import { formatName } from '../lib/formatter.mjs';\nconsole.log(formatName(' Aegis '));\n",
    });
    const fileMap = buildGraph(tmpDir);
    const multiReport = calculateMultiTargetBlastRadius(
      ['lib/formatter.mjs', 'tests/formatter.test.mjs'],
      fileMap
    );

    assert.equal(multiReport.targets.length, 2);
    assert.equal(multiReport.targets[0].isTest, false);
    assert.equal(multiReport.targets[1].isTest, true);
    assert.equal(multiReport.targets[0].metrics.directConsumersCount, 0);
    assert.equal(multiReport.targets[0].metrics.impactedTestsCount, 1);
    assert.equal(multiReport.ceremonyTier, 'XS_EXPRESS');
  });

  it('3. classifica <= 3 arquivos de produção isolados no mesmo eixo como XS_EXPRESS e > 3 ou multi-eixo como FULL_EGM_DAG (BDD-05)', () => {
    const tmpDir = createTempRepo({
      'src/a.ts': 'export const A = 1;\n',
      'src/b.ts': 'export const B = 2;\n',
      'src/c.ts': 'export const C = 3;\n',
      'src/d.ts': 'export const D = 4;\n',
      'src/services/domain.ts': 'export const S = 5;\n',
    });
    try {
      const fileMap = buildGraph(tmpDir);
      const threeSameAxis = calculateMultiTargetBlastRadius(['src/a.ts', 'src/b.ts', 'src/c.ts'], fileMap);
      assert.equal(threeSameAxis.ceremonyTier, 'XS_EXPRESS');
      assert.equal(threeSameAxis.planGoldfishRequired, false);
      assert.equal(threeSameAxis.codeGoldfishRequired, true);

      const fourProdFiles = calculateMultiTargetBlastRadius(['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'], fileMap);
      assert.equal(fourProdFiles.ceremonyTier, 'FULL_EGM_DAG');
      assert.equal(fourProdFiles.planGoldfishRequired, true);
      assert.equal(fourProdFiles.codeGoldfishRequired, true);

      const twoAxes = calculateMultiTargetBlastRadius(['src/a.ts', 'src/services/domain.ts'], fileMap);
      assert.equal(twoAxes.ceremonyTier, 'FULL_EGM_DAG', 'Mais de 1 eixo deve promover para FULL_EGM_DAG');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('4. classifica 1 arquivo com consumidores reversos (totalConsumers > 0) como FULL_EGM_DAG', () => {
    const tmpDir = createTempRepo({
      'src/shared/date.ts': 'export function nowIso() { return new Date().toISOString(); }\n',
      'src/services/report.ts': "import { nowIso } from '../shared/date';\nexport function run() { return nowIso(); }\n",
    });
    const fileMap = buildGraph(tmpDir);
    const singleReport = calculateBlastRadius('src/shared/date.ts', fileMap);

    assert.equal(singleReport.metrics.directConsumersCount, 1);
    assert.equal(singleReport.ceremonyTier, 'FULL_EGM_DAG');

    const multiReport = calculateMultiTargetBlastRadius(['src/shared/date.ts'], fileMap);
    assert.equal(multiReport.ceremonyTier, 'FULL_EGM_DAG');
  });

  it('5. classifica arquivos de superfície de segurança (src/auth/token-validator.ts e src/api/orders/route.ts) com securitySurfaceTouched=true, relatedDocs=[THREAT_MODEL.md] e FULL_EGM_DAG (GF-03)', () => {
    const tmpDir = createTempRepo({
      'src/auth/token-validator.ts': 'export function verifyToken(token: string) { return Boolean(token); }\n',
      'src/api/orders/route.ts': 'export async function POST() { return { ok: true }; }\n',
    });
    const fileMap = buildGraph(tmpDir);
    const singleReport = calculateBlastRadius('src/auth/token-validator.ts', fileMap);

    assert.equal(singleReport.governanceAxis, 'B_SECURITY_HARDENING');
    assert.equal(singleReport.metrics.directConsumersCount, 0);
    assert.equal(singleReport.securitySurfaceTouched, true);
    assert.deepEqual(singleReport.relatedDocs, ['workspace/kb/THREAT_MODEL.md']);
    assert.equal(singleReport.ceremonyTier, 'FULL_EGM_DAG');

    const apiRouteReport = calculateBlastRadius('src/api/orders/route.ts', fileMap);
    assert.equal(apiRouteReport.securitySurfaceTouched, true);
    assert.deepEqual(apiRouteReport.relatedDocs, ['workspace/kb/THREAT_MODEL.md']);
    assert.equal(apiRouteReport.ceremonyTier, 'FULL_EGM_DAG');

    const multiReport = calculateMultiTargetBlastRadius(['src/auth/token-validator.ts'], fileMap);
    assert.equal(multiReport.securitySurfaceTouched, true);
    assert.deepEqual(multiReport.relatedDocs, ['workspace/kb/THREAT_MODEL.md']);
    assert.equal(multiReport.ceremonyTier, 'FULL_EGM_DAG');
  });

  it('6. descobre universalmente arquivos em pastas arbitrárias (bin/, lib/, src/, templates/) ignorando IGNORED_DIRS (GF-04)', () => {
    const tmpDir = createTempRepo({
      'bin/cli.mjs': "import { runLib } from '../lib/core.mjs';\nrunLib();\n",
      'lib/core.mjs': "import { helper } from '../src/helper.mjs';\nexport function runLib() { return helper(); }\n",
      'src/helper.mjs': 'export function helper() { return 42; }\n',
      'templates/sample.mjs': 'export const TEMPLATE_VER = 1;\n',
      'node_modules/pkg/index.js': 'export const IGNORED = true;\n',
      '.claude/agents/ignored.md': '# Ignored\n',
    });
    const fileMap = buildGraph(tmpDir);

    assert.ok(fileMap.has('bin/cli.mjs'));
    assert.ok(fileMap.has('lib/core.mjs'));
    assert.ok(fileMap.has('src/helper.mjs'));
    assert.ok(fileMap.has('templates/sample.mjs'));
    assert.ok(!fileMap.has('node_modules/pkg/index.js'));
    assert.ok(!fileMap.has('.claude/agents/ignored.md'));

    const helperReport = calculateBlastRadius('src/helper.mjs', fileMap);
    assert.deepEqual(helperReport.directConsumers, ['lib/core.mjs']);
    assert.deepEqual(helperReport.transitiveConsumers, ['bin/cli.mjs']);
    assert.equal(helperReport.ceremonyTier, 'FULL_EGM_DAG');

    assert.equal(computeCeremonyTier([], { stopAndWarnTriggered: false }), 'FULL_EGM_DAG');
  });

  it('7. resolveDefaultRootDir() resolve a raiz do repositório a partir de templates/scripts, .agents/scripts, .agent/scripts e scripts/ (GF-02)', () => {
    const resolvedRoot = resolveDefaultRootDir();
    assert.equal(path.basename(resolvedRoot), 'aegis-harness');
    const fakeBase = path.resolve('/tmp/demo-project');
    assert.equal(resolveDefaultRootDir(path.join(fakeBase, 'templates', 'scripts')), fakeBase);
    assert.equal(resolveDefaultRootDir(path.join(fakeBase, '.agents', 'scripts')), fakeBase);
    assert.equal(resolveDefaultRootDir(path.join(fakeBase, '.agent', 'scripts')), fakeBase);
    assert.equal(resolveDefaultRootDir(path.join(fakeBase, 'scripts')), fakeBase);

    const report = calculateBlastRadius('bin/init-harness.mjs');
    assert.equal(report.error, undefined, 'Deve encontrar bin/init-harness.mjs no grafo padrão sem erro');
  });

  it('8. classifica tier DOC_OR_CHORE com goldfishRequired=false e mantém superfície de governança blindada sem falso positivo em scripts/ do usuário (BDD-05)', () => {
    const tmpDir = createTempRepo({
      'docs/PRD.md': '# PRD\n',
      'README.md': '# Demo\n',
      'CHANGELOG.md': '# Changelog\n',
      '.agents/rules/project-notes.md': '# Rule\n',
      'AGENTS.md': '# Constitution\n',
      'scripts/seed-db.mjs': 'export const seed = 1;\n',
      'scripts/aegis-hook-guard.mjs': 'export const guard = 1;\n',
      '.agents/scripts/review.mjs': 'export const rev = 1;\n',
    });
    try {
      const fileMap = buildGraph(tmpDir);
      const docReport = calculateMultiTargetBlastRadius(['docs/PRD.md', 'README.md', 'CHANGELOG.md', '.agents/rules/project-notes.md'], fileMap);
      assert.equal(docReport.ceremonyTier, 'DOC_OR_CHORE');
      assert.equal(docReport.planGoldfishRequired, false);
      assert.equal(docReport.codeGoldfishRequired, false);
      assert.equal(docReport.goldfishRequired, false);
      assert.equal(docReport.securitySurfaceTouched, false);

      const agentsReport = calculateBlastRadius('AGENTS.md', fileMap);
      assert.equal(agentsReport.securitySurfaceTouched, true);
      assert.equal(agentsReport.ceremonyTier, 'FULL_EGM_DAG');

      assert.equal(isSecuritySurfaceFile('scripts/seed-db.mjs', tmpDir), false, 'Script comum do usuário em scripts/ não deve disparar falso alarme');
      assert.equal(isSecuritySurfaceFile('scripts/aegis-hook-guard.mjs', tmpDir), true, 'Legado scripts/aegis-* continua protegido');
      assert.equal(isSecuritySurfaceFile('.agents/scripts/review.mjs', tmpDir), true, '.agents/scripts/* continua protegido');
      assert.equal(isSecuritySurfaceFile('.agent/scripts/audit-verify.mjs', tmpDir), true, '.agent/scripts/* continua protegido');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('9. BDD-06 / BDD-06b: computeRecommendedSkills injeta 100% das skills web-frontend + ux-engineering em arquivos UI e nunca em arquivos não-UI', () => {
    const tmpDir = createTempRepo({
      'src/components/Button.tsx': 'export function Button() { return null; }\n',
      'src/utils/calc.ts': 'export function calc(x: number) { return x * 2; }\n',
      'docs/PRD.md': '# PRD\n',
    });
    try {
      const fileMap = buildGraph(tmpDir);
      const uiReport = calculateBlastRadius('src/components/Button.tsx', fileMap);
      for (const expectedSkill of WEB_FRONTEND_SKILLS) {
        assert.ok(uiReport.recommendedSkills.includes(expectedSkill), `Deve recomendar skill UI/UX ${expectedSkill}`);
      }

      const backendReport = calculateBlastRadius('src/utils/calc.ts', fileMap);
      for (const webSkill of WEB_FRONTEND_SKILLS) {
        assert.ok(!backendReport.recommendedSkills.includes(webSkill), `Não deve injetar ${webSkill} para arquivo não-UI`);
      }

      const docSkills = computeRecommendedSkills([{ target: 'docs/PRD.md', securitySurfaceTouched: false, ceremonyTier: 'DOC_OR_CHORE' }]);
      for (const webSkill of WEB_FRONTEND_SKILLS) {
        assert.ok(!docSkills.includes(webSkill), `Não deve injetar ${webSkill} para arquivo doc`);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
