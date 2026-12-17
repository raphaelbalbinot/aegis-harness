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
  formatGoldfishDossierMarkdown,
  isSecuritySurfaceFile,
  recordBlastRadiusStamp,
  resolveDefaultRootDir,
} from '../../templates/scripts/blast-radius.mjs';
import { classifyTargetContext, isDocOrChoreFile } from '../../templates/scripts/blast-radius-heuristics.mjs';
import {
  NATIVE_AEGIS_HUB_NAMES,
  buildProjectHubIndex,
  inspectProjectSkillsAndRules,
} from '../../templates/scripts/aegis-hub-index.mjs';
import { execFileSync, spawnSync } from 'node:child_process';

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

      // Issue #20 BDD-01 & BDD-02 (GF-01, GF-02, GF-04): DOC_OR_CHORE estrutural vs. superfícies bloqueadas e ativos com consumidores
      assertStructuralDocOrChoreScenarios();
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

  it('10. BDD-05 / GF-05: resolve grafos políglotas em Python, Go, Rust e PHP (>= 5 consumidores -> HIGH + FULL_EGM_DAG + comando nativo, folha -> LOW + XS_EXPRESS)', () => {
    const pyDir = createTempRepo({
      'app/domain/tax_engine.py': 'def calculate_vat(amount: float) -> float:\n    return amount * 0.2\n',
      'app/domain/leaf_note.py': 'def format_note(label: str) -> str:\n    return label.strip()\n',
      'app/services/s1.py': 'from app.domain.tax_engine import calculate_vat\n',
      'app/services/s2.py': 'from ..domain.tax_engine import calculate_vat\n',
      'app/services/s3.py': 'import app.domain.tax_engine\n',
      'app/services/s4.py': 'from app.domain import tax_engine\n',
      'app/services/s5.py': 'from app.domain.tax_engine import calculate_vat as vat\n',
      'tests/test_tax_engine.py': 'from app.domain.tax_engine import calculate_vat\n',
      '.venv/lib/ignored_mod.py': 'from app.domain.tax_engine import calculate_vat\n',
    });
    const goDir = createTempRepo({
      'go.mod': 'module github.com/acme/ledger\n\ngo 1.22\n',
      'pkg/money/currency.go': 'package money\n\nfunc FormatCents(cents int64) string { return "" }\n',
      'pkg/leaf/isolated.go': 'package leaf\n\nfunc Ping() string { return "pong" }\n',
      'pkg/money/currency_test.go': 'package money\n',
      'internal/s1/a.go': 'package s1\nimport "github.com/acme/ledger/pkg/money"\nfunc A() { _ = money.FormatCents(1) }\n',
      'internal/s2/b.go': 'package s2\nimport (\n\t"github.com/acme/ledger/pkg/money"\n)\nfunc B() { _ = money.FormatCents(2) }\n',
      'internal/s3/c.go': 'package s3\nimport "github.com/acme/ledger/pkg/money"\n',
      'internal/s4/d.go': 'package s4\nimport "github.com/acme/ledger/pkg/money"\n',
      'internal/s5/e.go': 'package s5\nimport "github.com/acme/ledger/pkg/money"\n',
    });
    const rsDir = createTempRepo({
      'Cargo.toml': '[package]\nname = "acme-vault"\nversion = "0.1.0"\n',
      'src/lib.rs': 'pub mod math;\npub mod leaf;\n',
      'src/math.rs': 'pub fn checksum(input: u32) -> u32 { input }\n',
      'src/leaf.rs': 'pub fn noop() -> u32 { 0 }\n',
      'src/c1.rs': 'use crate::math::checksum;\n',
      'src/c2.rs': 'use crate::math::{checksum};\n',
      'src/c3.rs': 'use super::math::checksum;\n',
      'src/c4.rs': 'use crate::math;\n',
      'src/c5.rs': 'use crate::math::checksum;\n',
      'tests/math_suite.rs': 'use acme_vault::math::checksum;\n',
      'target/debug/ignored.rs': 'use crate::math::checksum;\n',
    });
    const phpDir = createTempRepo({
      'composer.json': JSON.stringify({ autoload: { 'psr-4': { 'App\\': 'src/' } } }),
      'src/Domain/InvoiceTotal.php': '<?php\nnamespace App\\Domain;\nclass InvoiceTotal { public function sum(): int { return 1; } }\n',
      'src/Domain/LeafHelper.php': '<?php\nnamespace App\\Domain;\nclass LeafHelper {}\n',
      'src/UseCases/U1.php': '<?php\nnamespace App\\UseCases;\nuse App\\Domain\\InvoiceTotal;\n',
      'src/UseCases/U2.php': '<?php\nnamespace App\\UseCases;\nuse App\\Domain\\InvoiceTotal;\n',
      'src/UseCases/U3.php': '<?php\nnamespace App\\UseCases;\nuse App\\Domain\\InvoiceTotal;\n',
      'src/UseCases/U4.php': '<?php\nnamespace App\\UseCases;\nuse App\\Domain\\InvoiceTotal;\n',
      'src/UseCases/U5.php': '<?php\nnamespace App\\UseCases;\nuse App\\Domain\\InvoiceTotal;\n',
      'tests/InvoiceTotalTest.php': '<?php\nuse App\\Domain\\InvoiceTotal;\n',
      'vendor/acme/ignored.php': '<?php\nuse App\\Domain\\InvoiceTotal;\n',
    });
    try {
      const pyMap = buildGraph(pyDir);
      assert.ok(!pyMap.has('.venv/lib/ignored_mod.py'));
      const pyHot = calculateBlastRadius('app/domain/tax_engine.py', pyMap);
      assert.equal(pyHot.metrics.directConsumersCount, 5);
      assert.equal(pyHot.riskLevel, 'HIGH');
      assert.equal(pyHot.ceremonyTier, 'FULL_EGM_DAG');
      assert.match(pyHot.recommendedTestCommand, /^pytest tests\/test_tax_engine\.py$/);
      assert.equal(calculateBlastRadius('app/domain/leaf_note.py', pyMap).ceremonyTier, 'XS_EXPRESS');

      const goMap = buildGraph(goDir);
      const goHot = calculateBlastRadius('pkg/money/currency.go', goMap);
      assert.equal(goHot.metrics.directConsumersCount, 5);
      assert.equal(goHot.riskLevel, 'HIGH');
      assert.equal(goHot.ceremonyTier, 'FULL_EGM_DAG');
      assert.equal(goHot.recommendedTestCommand, 'go test ./pkg/money');
      assert.equal(calculateBlastRadius('pkg/leaf/isolated.go', goMap).ceremonyTier, 'XS_EXPRESS');

      const rsMap = buildGraph(rsDir);
      assert.ok(!rsMap.has('target/debug/ignored.rs'));
      const rsHot = calculateBlastRadius('src/math.rs', rsMap);
      assert.equal(rsHot.metrics.directConsumersCount, 5);
      assert.equal(rsHot.riskLevel, 'HIGH');
      assert.equal(rsHot.ceremonyTier, 'FULL_EGM_DAG');
      assert.equal(rsHot.recommendedTestCommand, 'cargo test --test math_suite');
      assert.equal(calculateBlastRadius('src/leaf.rs', rsMap).ceremonyTier, 'XS_EXPRESS');

      const phpMap = buildGraph(phpDir);
      assert.ok(!phpMap.has('vendor/acme/ignored.php'));
      const phpHot = calculateBlastRadius('src/Domain/InvoiceTotal.php', phpMap);
      assert.equal(phpHot.metrics.directConsumersCount, 5);
      assert.equal(phpHot.riskLevel, 'HIGH');
      assert.equal(phpHot.ceremonyTier, 'FULL_EGM_DAG');
      assert.equal(phpHot.recommendedTestCommand, 'vendor/bin/phpunit tests/InvoiceTotalTest.php');
      assert.equal(calculateBlastRadius('src/Domain/LeafHelper.php', phpMap).ceremonyTier, 'XS_EXPRESS');
    } finally {
      for (const dir of [pyDir, goDir, rsDir, phpDir]) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('11. BDD-05 / BDD-05b / GF-05: resolve grafos políglotas em Java/Kotlin, C#, Dart/Flutter e Swift + proteção anti-ciclo A <-> B e stamp atômico', () => {
    const jvmDir = createTempRepo({
      'build.gradle.kts': 'plugins { kotlin("jvm") }\n',
      'src/main/java/com/acme/calc/RateTable.java': 'package com.acme.calc;\npublic class RateTable {}\n',
      'src/main/kotlin/com/acme/calc/LeafUtil.kt': 'package com.acme.calc\nclass LeafUtil {}\n',
      'src/main/kotlin/com/acme/s1/C1.kt': 'package com.acme.s1\nimport com.acme.calc.RateTable\nclass C1 { val r = RateTable() }\n',
      'src/main/java/com/acme/s2/C2.java': 'package com.acme.s2;\nimport com.acme.calc.*;\npublic class C2 { RateTable r; }\n',
      'src/main/java/com/acme/calc/C3.java': 'package com.acme.calc;\npublic class C3 { RateTable r; }\n',
      'src/main/java/com/acme/s4/C4.java': 'package com.acme.s4;\nimport com.acme.calc.RateTable;\npublic class C4 { RateTable r; }\n',
      'src/main/kotlin/com/acme/s5/C5.kt': 'package com.acme.s5\nimport com.acme.calc.RateTable\nclass C5 { val r = RateTable() }\n',
      'src/test/kotlin/com/acme/calc/RateTableTest.kt': 'package com.acme.calc\nclass RateTableTest { val t = RateTable() }\n',
    });
    const csDir = createTempRepo({
      'src/Core/DiscountRule.cs': 'namespace Acme.Core;\npublic record DiscountRule(decimal Pct);\n',
      'src/Core/IsolatedTag.cs': 'namespace Acme.Core;\npublic struct IsolatedTag {}\n',
      'src/App/S1.cs': 'using Acme.Core;\nnamespace Acme.App;\npublic class S1 { DiscountRule d; }\n',
      'src/App/S2.cs': 'using Acme.Core;\nnamespace Acme.App;\npublic class S2 { DiscountRule d; }\n',
      'src/App/S3.cs': 'using Acme.Core;\nnamespace Acme.App;\npublic class S3 { DiscountRule d; }\n',
      'src/App/S4.cs': 'using Acme.Core;\nnamespace Acme.App;\npublic class S4 { DiscountRule d; }\n',
      'src/Core/S5.cs': 'namespace Acme.Core;\npublic class S5 { DiscountRule d; }\n',
      'tests/Acme.Tests/DiscountRuleTests.cs': 'using Acme.Core;\npublic class DiscountRuleTests { DiscountRule d; }\n',
      'obj/Debug/Generated.cs': 'using Acme.Core;\npublic class Gen { DiscountRule d; }\n',
    });
    const dartDir = createTempRepo({
      'pubspec.yaml': 'name: acme_mobile\ndependencies:\n  flutter:\n    sdk: flutter\n',
      'lib/core/theme_tokens.dart': 'class ThemeTokens {}\n',
      'lib/core/leaf_badge.dart': 'class LeafBadge {}\n',
      'lib/ui/w1.dart': "import 'package:acme_mobile/core/theme_tokens.dart';\n",
      'lib/ui/w2.dart': "import 'package:acme_mobile/core/theme_tokens.dart';\n",
      'lib/ui/w3.dart': "import 'package:acme_mobile/core/theme_tokens.dart';\n",
      'lib/ui/w4.dart': "import 'package:acme_mobile/core/theme_tokens.dart';\n",
      'lib/core/w5.dart': "import './theme_tokens.dart';\n",
      'test/theme_tokens_test.dart': "import 'package:acme_mobile/core/theme_tokens.dart';\n",
    });
    const swiftDir = createTempRepo({
      'Sources/Core/MoneyFormatter.swift': 'public struct MoneyFormatter {}\n',
      'Sources/Core/LeafModel.swift': 'public struct LeafModel {}\n',
      'Sources/Features/F1.swift': 'let f1 = MoneyFormatter()\n',
      'Sources/Features/F2.swift': 'let f2 = MoneyFormatter()\n',
      'Sources/Features/F3.swift': 'let f3 = MoneyFormatter()\n',
      'Sources/Features/F4.swift': 'let f4 = MoneyFormatter()\n',
      'Sources/Features/F5.swift': 'let f5 = MoneyFormatter()\n',
      'Tests/CoreTests/MoneyFormatterTests.swift': 'final class MoneyFormatterTests { let s = MoneyFormatter() }\n',
    });
    const BYTES_PER_KB = 1024;
    const OVERSIZED_BYTES = BYTES_PER_KB * BYTES_PER_KB + 64;
    const cycleDir = createTempRepo({
      'src/alpha.ts': "import { beta } from './beta';\nexport * from './beta';\nexport const alpha = () => beta();\n",
      'src/beta.ts': "import { alpha } from './alpha';\nexport * from './alpha';\nexport const beta = () => alpha();\n",
      'src/oversized.ts': 'x'.repeat(OVERSIZED_BYTES),
    });
    try {
      const jvmMap = buildGraph(jvmDir);
      const jvmHot = calculateBlastRadius('src/main/java/com/acme/calc/RateTable.java', jvmMap);
      assert.equal(jvmHot.metrics.directConsumersCount, 5);
      assert.equal(jvmHot.riskLevel, 'HIGH');
      assert.equal(jvmHot.recommendedTestCommand, 'gradle test --tests RateTableTest');
      assert.equal(calculateBlastRadius('src/main/kotlin/com/acme/calc/LeafUtil.kt', jvmMap).ceremonyTier, 'XS_EXPRESS');

      const csMap = buildGraph(csDir);
      assert.ok(!csMap.has('obj/Debug/Generated.cs'));
      const csHot = calculateBlastRadius('src/Core/DiscountRule.cs', csMap);
      assert.equal(csHot.metrics.directConsumersCount, 5);
      assert.equal(csHot.riskLevel, 'HIGH');
      assert.equal(csHot.recommendedTestCommand, 'dotnet test --filter FullyQualifiedName~DiscountRuleTests');
      assert.equal(calculateBlastRadius('src/Core/IsolatedTag.cs', csMap).ceremonyTier, 'XS_EXPRESS');

      const dartMap = buildGraph(dartDir);
      const dartHot = calculateBlastRadius('lib/core/theme_tokens.dart', dartMap);
      assert.equal(dartHot.metrics.directConsumersCount, 5);
      assert.equal(dartHot.riskLevel, 'HIGH');
      assert.equal(dartHot.recommendedTestCommand, 'flutter test test/theme_tokens_test.dart');
      assert.equal(calculateBlastRadius('lib/core/leaf_badge.dart', dartMap).ceremonyTier, 'XS_EXPRESS');

      const swiftMap = buildGraph(swiftDir);
      const swiftHot = calculateBlastRadius('Sources/Core/MoneyFormatter.swift', swiftMap);
      assert.equal(swiftHot.metrics.directConsumersCount, 5);
      assert.equal(swiftHot.riskLevel, 'HIGH');
      assert.equal(swiftHot.recommendedTestCommand, 'swift test --filter MoneyFormatterTests');
      assert.equal(calculateBlastRadius('Sources/Core/LeafModel.swift', swiftMap).ceremonyTier, 'XS_EXPRESS');

      execFileSync('git', ['init'], { cwd: cycleDir, stdio: 'ignore' });
      const cycleMap = buildGraph(cycleDir);
      assert.ok(!cycleMap.has('src/oversized.ts'), 'Arquivos > 1 MB devem ser ignorados (GF-05)');
      const cycleReport = calculateBlastRadius('src/alpha.ts', cycleMap);
      assert.deepEqual(cycleReport.directConsumers, ['src/beta.ts']);
      assert.deepEqual(cycleReport.transitiveConsumers, []);
      recordBlastRadiusStamp(cycleDir, { ceremonyTier: 'FULL_EGM_DAG', evaluatedFiles: ['src/alpha.ts'] });
      const stamp = JSON.parse(fs.readFileSync(path.join(cycleDir, '.git', 'aegis-gate-stamp.json'), 'utf8'));
      assert.equal(stamp.headSha, 'UNBORN');
      assert.equal(stamp.blastRadiusEvaluation.ceremonyTier, 'FULL_EGM_DAG');
    } finally {
      for (const dir of [jvmDir, csDir, dartDir, swiftDir, cycleDir]) fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

const BLAST_RADIUS_SCRIPT = path.resolve(resolveDefaultRootDir(), 'templates', 'scripts', 'blast-radius.mjs');
const HOOK_GUARD_SCRIPT = path.resolve(resolveDefaultRootDir(), 'templates', 'scripts', 'aegis-hook-guard.mjs');

/**
 * Inicializa um repositório Git temporário com 1 commit inicial limpo.
 * @param {Record<string, string>} files
 */
function createGitTempRepo(files) {
  const tmpDir = createTempRepo(files);
  execFileSync('git', ['init'], { cwd: tmpDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@aegis.local'], { cwd: tmpDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Aegis Test'], { cwd: tmpDir, stdio: 'ignore' });
  execFileSync('git', ['add', '--', ...Object.keys(files)], { cwd: tmpDir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'chore: initial'], { cwd: tmpDir, stdio: 'ignore' });
  return tmpDir;
}

describe('blast-radius.mjs — Arquivos Novos Planejados (--new / plannedNewFile, Issue #7)', () => {
  it('12. BDD-01: avalia virtualmente --new com normalização Windows, grava evaluatedFiles e libera aegis-hook-guard --pre-commit', () => {
    const tmpDir = createGitTempRepo({
      'src/index.ts': 'export const ok = true;\n',
    });
    try {
      const cliRun = spawnSync(
        process.execPath,
        [BLAST_RADIUS_SCRIPT, '--new', '.\\backend\\prisma\\regras.bootstrap.example.json', '--json'],
        { cwd: tmpDir, encoding: 'utf8' }
      );
      assert.equal(cliRun.status, 0, `CLI deveria passar: ${cliRun.stderr}`);
      const report = JSON.parse(cliRun.stdout);
      assert.equal(report.target, 'backend/prisma/regras.bootstrap.example.json');
      assert.equal(report.plannedNewFile, true);
      assert.equal(report.layer, 'PERSISTENCE');
      assert.equal(report.governanceAxis, 'E_PERSISTENCE_STATE');
      assert.equal(report.securitySurfaceTouched, false);

      const stampPath = path.join(tmpDir, '.git', 'aegis-gate-stamp.json');
      const stamp = JSON.parse(fs.readFileSync(stampPath, 'utf8'));
      assert.deepEqual(stamp.blastRadiusEvaluation.evaluatedFiles, ['backend/prisma/regras.bootstrap.example.json']);

      const newFileAbs = path.join(tmpDir, 'backend', 'prisma', 'regras.bootstrap.example.json');
      fs.mkdirSync(path.dirname(newFileAbs), { recursive: true });
      fs.writeFileSync(newFileAbs, '{"rules":[]}\n', 'utf8');
      execFileSync('git', ['add', '--', 'backend/prisma/regras.bootstrap.example.json'], { cwd: tmpDir, stdio: 'ignore' });
      const blobSha = execFileSync('git', ['hash-object', 'backend/prisma/regras.bootstrap.example.json'], {
        cwd: tmpDir,
        encoding: 'utf8',
      }).trim();

      const now = Date.now();
      stamp.planValidatedAt = now;
      stamp.auditVerifyPassedAt = now;
      stamp.reviewDossierGeneratedAt = now;
      stamp.goldfishApprovedAt = now;
      stamp.verifiedBlobs = { 'backend/prisma/regras.bootstrap.example.json': blobSha };
      fs.writeFileSync(stampPath, JSON.stringify(stamp, null, 2), 'utf8');

      const preCommitRun = spawnSync(process.execPath, [HOOK_GUARD_SCRIPT, '--pre-commit'], {
        cwd: tmpDir,
        encoding: 'utf8',
      });
      assert.equal(preCommitRun.status, 0, `pre-commit deve aceitar arquivo novo planejado: ${preCommitRun.stderr}`);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('13. BDD-02: classifica os 3 tiers virtuais (DOC_OR_CHORE, XS_EXPRESS, FULL_EGM_DAG) e injeta skills de segurança e UI', () => {
    const tmpDir = createTempRepo({
      'src/existing.ts': 'export const base = 1;\n',
    });
    try {
      const fileMap = buildGraph(tmpDir);

      const docVirtual = calculateBlastRadius('docs/novo-guia.md', fileMap, { plannedNew: true });
      assert.equal(docVirtual.plannedNewFile, true);
      assert.equal(docVirtual.ceremonyTier, 'DOC_OR_CHORE');
      assert.equal(docVirtual.planGoldfishRequired, false);
      assert.equal(docVirtual.codeGoldfishRequired, false);

      const leafVirtual = calculateBlastRadius('src/utils/leaf-helper.ts', fileMap, { plannedNew: true });
      assert.equal(leafVirtual.plannedNewFile, true);
      assert.equal(leafVirtual.ceremonyTier, 'XS_EXPRESS');
      assert.equal(leafVirtual.planGoldfishRequired, false);
      assert.equal(leafVirtual.codeGoldfishRequired, true);

      const secVirtual = calculateBlastRadius('src/auth/jwt-rotator.ts', fileMap, { plannedNew: true });
      assert.equal(secVirtual.plannedNewFile, true);
      assert.equal(secVirtual.securitySurfaceTouched, true);
      assert.deepEqual(secVirtual.relatedDocs, ['workspace/kb/THREAT_MODEL.md']);
      assert.equal(secVirtual.ceremonyTier, 'FULL_EGM_DAG');
      assert.ok(secVirtual.recommendedSkills.includes('mantis-advise'));

      const uiVirtual = calculateBlastRadius('src/components/AlertBanner.tsx', fileMap, { plannedNew: true });
      assert.equal(uiVirtual.plannedNewFile, true);
      for (const expectedSkill of WEB_FRONTEND_SKILLS) {
        assert.ok(uiVirtual.recommendedSkills.includes(expectedSkill), `Deve recomendar ${expectedSkill} para alvo UI virtual`);
      }

      const multi = calculateMultiTargetBlastRadius(['src/existing.ts'], fileMap, {
        plannedNewPaths: ['src/auth/jwt-rotator.ts'],
      });
      assert.equal(multi.ceremonyTier, 'FULL_EGM_DAG');
      assert.equal(multi.securitySurfaceTouched, true);
      assert.deepEqual(multi.plannedNewFiles, ['src/auth/jwt-rotator.ts']);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('14. BDD-03: anti-mascaramento case-insensitive (grafo, disco e HEAD) sem falso match por prefixo e seguro em repo UNBORN', () => {
    const tmpDir = createGitTempRepo({
      'src/auth.ts': 'export function verify() { return true; }\n',
      'src/app.ts': "import { verify } from './auth';\nexport const ok = verify();\n",
      'src/only-in-head.ts': 'export const archived = 1;\n',
      'src/utils/outro.ts': 'export const outro = 2;\n',
    });
    const unbornDir = createTempRepo({
      'src/base.ts': 'export const base = 1;\n',
    });
    try {
      fs.unlinkSync(path.join(tmpDir, 'src', 'only-in-head.ts'));
      const fileMap = buildGraph(tmpDir);

      const upperCaseExisting = calculateBlastRadius('SRC/AUTH.TS', fileMap, { plannedNew: true });
      assert.equal(upperCaseExisting.target, 'src/auth.ts');
      assert.equal(upperCaseExisting.plannedNewFile, false);
      assert.equal(upperCaseExisting.metrics.directConsumersCount, 1);
      assert.equal(upperCaseExisting.riskLevel, 'MEDIUM');
      assert.equal(upperCaseExisting.ceremonyTier, 'FULL_EGM_DAG');

      const exactExisting = calculateBlastRadius('src/auth.ts', fileMap, { plannedNew: true });
      assert.equal(exactExisting.target, 'src/auth.ts');
      assert.equal(exactExisting.plannedNewFile, false);
      assert.equal(exactExisting.metrics.directConsumersCount, 1);

      const headOnlyExisting = calculateBlastRadius('SRC/ONLY-IN-HEAD.TS', fileMap, { plannedNew: true });
      assert.equal(headOnlyExisting.target, 'src/only-in-head.ts');
      assert.equal(headOnlyExisting.plannedNewFile, false);

      const distinctPrefixNew = calculateBlastRadius('utils/outro.ts', fileMap, { plannedNew: true });
      assert.equal(distinctPrefixNew.target, 'utils/outro.ts');
      assert.equal(distinctPrefixNew.plannedNewFile, true);

      execFileSync('git', ['init'], { cwd: unbornDir, stdio: 'ignore' });
      const unbornMap = buildGraph(unbornDir);
      const unbornNew = calculateBlastRadius('src/novo-em-unborn.ts', unbornMap, { plannedNew: true });
      assert.equal(unbornNew.error, undefined);
      assert.equal(unbornNew.plannedNewFile, true);
      assert.equal(unbornNew.target, 'src/novo-em-unborn.ts');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      fs.rmSync(unbornDir, { recursive: true, force: true });
    }
  });

  it('15. BDD-04: bloqueia CWE-22 fail-closed (traversal, .git, NTFS, diretório, symlink escape), preserva erro em typo sem --new e valida --new sem valor', () => {
    const tmpDir = createGitTempRepo({
      'src/utils/ok.ts': 'export const ok = 1;\n',
    });
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-outside-'));
    try {
      const fileMap = buildGraph(tmpDir);
      const maliciousPaths = [
        '../fora.ts',
        'src/../../fora.ts',
        '/etc/passwd',
        'C:\\Windows\\win.ini',
        '.git/config',
        '.GIT/hooks/pre-commit',
        'src/dir./a.ts',
        'src/dir /a.ts',
        'src/utils',
      ];
      for (const badPath of maliciousPaths) {
        const res = calculateBlastRadius(badPath, fileMap, { plannedNew: true });
        assert.ok(res.error, `Caminho perigoso deve ser rejeitado: ${badPath}`);
        assert.equal(res.securityViolation, 'CWE-22', `Deve marcar CWE-22 para: ${badPath}`);
      }

      const linkPath = path.join(tmpDir, 'src', 'escape-link');
      let symlinkCreated = false;
      try {
        fs.symlinkSync(outsideDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
        symlinkCreated = true;
      } catch {
        symlinkCreated = false;
      }
      if (symlinkCreated) {
        const escapeRes = calculateBlastRadius('src/escape-link/pwn.ts', fileMap, { plannedNew: true });
        assert.ok(escapeRes.error, 'Escape por symlink/junction em diretório pai deve ser bloqueado');
        assert.equal(escapeRes.securityViolation, 'CWE-22');
      }

      const typoRes = calculateBlastRadius('src/typo-nao-existe.ts', fileMap);
      assert.ok(typoRes.error, 'Typo sem --new deve continuar reportando erro');
      assert.equal(typoRes.ceremonyTier, 'FULL_EGM_DAG');

      const cliCwe = spawnSync(
        process.execPath,
        [BLAST_RADIUS_SCRIPT, 'src/utils/ok.ts', '--new', '../fora.ts', '--json'],
        { cwd: tmpDir, encoding: 'utf8' }
      );
      assert.notEqual(cliCwe.status, 0, 'CLI deve falhar fail-closed em violação CWE-22 no modo multi-target');
      assert.equal(fs.existsSync(path.join(tmpDir, '.git', 'aegis-gate-stamp.json')), false, 'Não deve gravar stamp em falha CWE-22');

      const cliMissingVal1 = spawnSync(process.execPath, [BLAST_RADIUS_SCRIPT, '--new', '--json'], {
        cwd: tmpDir,
        encoding: 'utf8',
      });
      assert.notEqual(cliMissingVal1.status, 0, '--new seguido de flag deve falhar fail-closed');

      const cliMissingVal2 = spawnSync(process.execPath, [BLAST_RADIUS_SCRIPT, '--new'], {
        cwd: tmpDir,
        encoding: 'utf8',
      });
      assert.notEqual(cliMissingVal2.status, 0, '--new sem valor no final deve falhar fail-closed');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  it('16. BDD-05: destaca plannedNewFile no dossiê Goldfish e na saída CLI humana', () => {
    const tmpDir = createGitTempRepo({
      'src/existing.ts': 'export const existing = 1;\n',
    });
    try {
      const fileMap = buildGraph(tmpDir);
      const multi = calculateMultiTargetBlastRadius(['src/existing.ts'], fileMap, {
        plannedNewPaths: ['src/utils/novo.ts'],
      });
      const md = formatGoldfishDossierMarkdown(multi);
      assert.match(md, /plannedNewFile: true/);
      assert.match(md, /src\/utils\/novo\.ts/);

      const humanRun = spawnSync(process.execPath, [BLAST_RADIUS_SCRIPT, '--new', 'src/utils/novo.ts'], {
        cwd: tmpDir,
        encoding: 'utf8',
      });
      assert.equal(humanRun.status, 0, `Saída humana deveria passar: ${humanRun.stderr}`);
      assert.match(humanRun.stdout, /NOVO PLANEJADO/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('17. Issue #15 BDD-03: blast-radius-heuristics.mjs decompõe heurísticas/formatadores preservando 100% da API pública e CLI --compact', () => {
    const tmpDir = createGitTempRepo({
      'src/auth/guard.ts': 'export const ok = true;\n',
      'src/utils/leaf.ts': 'export const leaf = 1;\n',
    });
    try {
      const ctx = classifyTargetContext({
        foundNorm: 'src/auth/guard.ts',
        isTest: false,
        repoRoot: tmpDir,
        directConsumers: [],
        transitiveCount: 0,
      });
      assert.equal(ctx.securitySurfaceTouched, true);
      assert.equal(ctx.governanceAxis, 'B_SECURITY_HARDENING');
      assert.deepEqual(ctx.relatedDocs, ['workspace/kb/THREAT_MODEL.md']);
      assert.equal(ctx.riskLevel, 'LOW');

      const compactRun = spawnSync(
        process.execPath,
        [BLAST_RADIUS_SCRIPT, 'src/utils/leaf.ts', '--json', '--compact'],
        { cwd: tmpDir, encoding: 'utf8' }
      );
      assert.equal(compactRun.status, 0, `CLI --compact deve sair com 0: ${compactRun.stderr}`);
      const parsed = JSON.parse(compactRun.stdout);
      assert.equal(parsed.ceremonyTier, 'XS_EXPRESS');
      assert.equal(parsed.target, 'src/utils/leaf.ts');

      // Issue #20 BDD-03 & BDD-04 (GF-03, GF-05, GF-06): Índice Vivo de Hubs, projectCustomSkills e requiredProjectRules
      assertProjectHubIndexAndRulesScenarios();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('21. Pós-B3 BDD-01/BDD-02: XS_EXPRESS cirúrgico com entrypoint bootstrap (src/index.ts) e preservação FULL_EGM_DAG em consumidor externo real', () => {
    const repoDir = createTempRepo({
      'src/services/invoice-service.ts': 'export function listInvoices(status?: string) { return status ?? "all"; }\n',
      'src/server.ts': "import { listInvoices } from './services/invoice-service';\nexport function createServer() { return listInvoices(); }\n",
      'src/index.ts': "import { createServer } from './server';\ncreateServer();\n",
      'src/other-caller.ts': "import { listInvoices } from './services/invoice-service';\nexport const x = listInvoices();\n",
      'tests/baseline.test.ts': "import { createServer } from '../src/server';\ncreateServer();\n",
    });
    const cleanRepoDir = createTempRepo({
      'src/services/invoice-service.ts': 'export function listInvoices(status?: string) { return status ?? "all"; }\n',
      'src/server.ts': "import { listInvoices } from './services/invoice-service';\nexport function createServer() { return listInvoices(); }\n",
      'src/index.ts': "import { createServer } from './server';\ncreateServer();\n",
      'tests/baseline.test.ts': "import { createServer } from '../src/server';\ncreateServer();\n",
    });
    try {
      const cleanMap = buildGraph(cleanRepoDir);
      const surgicalReport = calculateMultiTargetBlastRadius(
        ['src/services/invoice-service.ts', 'src/server.ts'],
        cleanMap,
      );
      assert.equal(surgicalReport.ceremonyTier, 'XS_EXPRESS', 'BDD-01: 2 arquivos sem segurança cujo único consumidor externo é src/index.ts deve ser XS_EXPRESS');
      assert.equal(surgicalReport.planGoldfishRequired, false);
      assert.equal(surgicalReport.codeGoldfishRequired, true);

      const surgicalWithNewTest = calculateMultiTargetBlastRadius(
        ['src/services/invoice-service.ts', 'src/server.ts'],
        cleanMap,
        { plannedNewPaths: ['tests/invoice-filter.test.ts'] },
      );
      assert.equal(
        surgicalWithNewTest.ceremonyTier,
        'XS_EXPRESS',
        'Pós-B4 BDD-01: par cirúrgico acoplado (único consumidor externo src/index.ts) + novo teste planejado deve ser XS_EXPRESS',
      );
      assert.equal(surgicalWithNewTest.planGoldfishRequired, false);
      assert.equal(surgicalWithNewTest.codeGoldfishRequired, true);

      const prodPlusNewProd = calculateMultiTargetBlastRadius(
        ['src/server.ts'],
        cleanMap,
        { plannedNewPaths: ['src/new-helper.ts'] },
      );
      assert.equal(
        prodPlusNewProd.ceremonyTier,
        'FULL_EGM_DAG',
        'Pós-B4 BDD-02: 1 arquivo de produção existente + 1 novo arquivo de produção planejado deve manter FULL_EGM_DAG',
      );

      const dirtyMap = buildGraph(repoDir);
      const nonEntrypointReport = calculateMultiTargetBlastRadius(
        ['src/services/invoice-service.ts', 'src/server.ts'],
        dirtyMap,
      );
      assert.equal(nonEntrypointReport.ceremonyTier, 'FULL_EGM_DAG', 'BDD-02: consumidor não-entrypoint fora do targetSet deve manter FULL_EGM_DAG');
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true });
      fs.rmSync(cleanRepoDir, { recursive: true, force: true });
    }
  });
});

function assertStructuralDocOrChoreScenarios() {
  const choreRepo = createGitTempRepo({
    'README.md': '# App\n',
    '.env.example': 'API_URL=https://api.example.com\n',
    '.env.sample': 'PORT=3000\n',
    '.env.template': 'LOG_LEVEL=info\n',
    'docs/arch.mmd': 'flowchart LR\n  A --> B\n',
    'docs/flow.excalidraw': '{"type":"excalidraw"}\n',
    'assets/logo-unused.svg': '<svg></svg>\n',
    'assets/logo-used.svg': '<svg id="used"></svg>\n',
    'docs/embedded-prompt.md': 'System prompt\n',
    '.prettierrc.json': '{"semi":true}\n',
    '.markdownlint.json': '{"default":true}\n',
    '.prettierrc.cjs': 'module.exports = { semi: true };\n',
    'eslint.config.mjs': 'export default [];\n',
    '.env': 'SECRET_KEY=real\n',
    '.env.local': 'SECRET_KEY=local\n',
    '.env.production': 'SECRET_KEY=prod\n',
    '.env.example.local': 'SECRET_KEY=tricky\n',
    'package.json': '{"name":"demo","version":"1.0.0"}\n',
    'package-lock.json': '{"name":"demo","lockfileVersion":3}\n',
    'Dockerfile': 'FROM node:22\n',
    'docker-compose.yml': 'services: {}\n',
    '.github/workflows/ci.yml': 'name: CI\n',
    '.gitlab-ci.yml': 'stages: [test]\n',
    'harness.config.json': '{"language":"javascript"}\n',
    'firestore.rules': 'rules_version = "2";\n',
    '.husky/pre-commit': 'echo ok\n',
    'scripts/deploy.sh': '#!/usr/bin/env bash\necho ok\n',
    'db/init.sql': 'SELECT 1;\n',
    'src/esm-helper.mts': 'export const esmHelper = 1;\n',
    'src/ui.ts': "import logo from '../assets/logo-used.svg';\nimport promptDoc from '../docs/embedded-prompt.md';\nimport { esmHelper } from './esm-helper.mts';\nexport const ui = [logo, promptDoc, esmHelper];\n",
  });
  try {
    const p6Run = spawnSync(
      process.execPath,
      [BLAST_RADIUS_SCRIPT, 'README.md', '.env.example', '.env.sample', '.env.template', 'docs/arch.mmd', 'docs/flow.excalidraw', 'assets/logo-unused.svg', '.prettierrc.json', '.markdownlint.json', '--json', '--compact'],
      { cwd: choreRepo, encoding: 'utf8' },
    );
    assert.equal(p6Run.status, 0, p6Run.stderr);
    const p6Json = JSON.parse(p6Run.stdout);
    assert.equal(p6Json.ceremonyTier, 'DOC_OR_CHORE');
    assert.equal(p6Json.goldfishRequired, false);
    assert.equal(p6Json.planGoldfishRequired, false);
    assert.equal(p6Json.codeGoldfishRequired, false);
    assert.deepEqual(p6Json.recommendedSkills, []);

    const fileMap = buildGraph(choreRepo);
    for (const blockedTarget of [
      '.env', '.env.local', '.env.production', '.env.example.local',
      'package.json', 'package-lock.json', 'Dockerfile', 'docker-compose.yml',
      '.github/workflows/ci.yml', '.gitlab-ci.yml', 'harness.config.json', 'firestore.rules',
      '.husky/pre-commit', '.prettierrc.cjs', 'eslint.config.mjs', 'scripts/deploy.sh', 'db/init.sql',
      'assets/logo-used.svg', 'docs/embedded-prompt.md',
    ]) {
      const multi = calculateMultiTargetBlastRadius(['README.md', blockedTarget], fileMap);
      assert.notEqual(multi.ceremonyTier, 'DOC_OR_CHORE', `Alvo bloqueado/com consumidor jamais pode ser DOC_OR_CHORE: ${blockedTarget}`);
    }
    const mtsReport = calculateBlastRadius('src/esm-helper.mts', fileMap);
    assert.ok(mtsReport.exportedSymbols.some((s) => s.name === 'esmHelper'), 'ACH-04: .mts importado deve preservar símbolos lidos do disco');
    const usedSvgReport = calculateBlastRadius('assets/logo-used.svg', fileMap);
    assert.equal(usedSvgReport.metrics.directConsumersCount, 1, 'GF-01: .svg importado em src/ui.ts deve ter consumidor reverso');
    assert.equal(isDocOrChoreFile('.env.example', choreRepo), true);
    assert.equal(isDocOrChoreFile('.env.example.local', choreRepo), false);
    assert.equal(isDocOrChoreFile('.env', choreRepo), false);
    assert.equal(isDocOrChoreFile('package.json', choreRepo), false);
    assert.equal(isDocOrChoreFile('.prettierrc.cjs', choreRepo), false);
  } finally {
    fs.rmSync(choreRepo, { recursive: true, force: true });
  }
}

function assertProjectHubIndexAndRulesScenarios() {
  assert.equal(NATIVE_AEGIS_HUB_NAMES.size, 15, 'Deve conter exatamente os 15 Hubs nativos do Aegis');
  const coldEmptyDir = createTempRepo({ 'src/index.ts': 'export const x = 1;\n' });
  const customRepo = createGitTempRepo({
    'src/ui/Card.tsx': 'export function Card() { return null; }\n',
    'src/domain/order.ts': 'export const order = 1;\n',
    '.agents/skills/using-agent-skills/SKILL.md': '---\nname: using-agent-skills\ndescription: Meta-skill hub.\n---\n# Hub\n',
    '.agents/skills/clean-code-audit/SKILL.md': '---\nname: clean-code-audit\ndescription: Clean code 22 rules.\n---\n# Hub\n',
    '.agents/skills/mantis-advise/SKILL.md': '---\nname: mantis-advise\ndescription: Native isolated Mantis skill.\n---\n# Mantis\n',
    '.agents/skills/editorial-rules/SKILL.md': '---\nname: editorial-rules\ndescription: |\n  Regras editoriais do domínio jornalístico.\n  Valida manchetes e lide.\n---\n# Editorial\n',
    '.agents/rules/web-frontend.md': '---\ntrigger: glob\nglobs: "**/*.tsx"\n---\n<!-- aegis:managed -->\n# Managed Web\n',
    '.agents/rules/project-domain.md': '---\ndescription: "Invariantes fiscais obrigatórios do projeto."\n---\n# Fiscal\n',
    '.agents/rules/project-ui.md': '---\ntrigger: glob\nglobs: "**/*.tsx, src/ui/**"\ndescription: Design tokens específicos do cliente.\n---\n# Client UI\n',
    '.agents/rules/project-sql.md': '---\ntrigger: glob\nglobs: "**/*.sql"\ndescription: Convenções DBA.\n---\n# SQL\n',
  });
  try {
    const coldRes = inspectProjectSkillsAndRules(coldEmptyDir, ['src/index.ts']);
    assert.deepEqual(coldRes.projectCustomSkills, []);
    assert.deepEqual(coldRes.requiredProjectRules, []);

    const outsideSecret = path.join(coldEmptyDir, 'secret-rule.md');
    fs.writeFileSync(outsideSecret, '---\ndescription: leaked\n---\n', 'utf8');
    try {
      fs.symlinkSync(outsideSecret, path.join(customRepo, '.agents', 'rules', 'project-symlink.md'));
    } catch {
      // Ignora em Windows sem Developer Mode
    }

    const uiInspection = inspectProjectSkillsAndRules(customRepo, ['src/ui/Card.tsx']);
    assert.equal(uiInspection.projectCustomSkills.length, 1);
    assert.equal(uiInspection.projectCustomSkills[0].name, 'editorial-rules');
    assert.equal(uiInspection.projectCustomSkills[0].path, '.agents/skills/editorial-rules/SKILL.md');
    assert.match(uiInspection.projectCustomSkills[0].description, /Regras editoriais/);

    const ruleNamesForUi = uiInspection.requiredProjectRules.map((r) => r.name);
    assert.deepEqual(ruleNamesForUi, ['project-domain', 'project-ui']);

    const domainInspection = inspectProjectSkillsAndRules(customRepo, ['src/domain/order.ts']);
    assert.deepEqual(domainInspection.requiredProjectRules.map((r) => r.name), ['project-domain']);

    const noTargetInspection = inspectProjectSkillsAndRules(customRepo, []);
    assert.deepEqual(
      noTargetInspection.requiredProjectRules.map((r) => r.name),
      ['project-domain'],
      'ACH-03: sem targetFiles, apenas rules always_on/sem globs são obrigatórias',
    );
    assert.equal(noTargetInspection.projectRules.length, 3, 'ACH-03: projectRules preserva todas as 3 rules não-gerenciadas');

    const mdIndexNoTarget = buildProjectHubIndex(customRepo, []);
    assert.match(mdIndexNoTarget, /project-domain/);
    assert.match(mdIndexNoTarget, /project-ui/, 'ACH-03: --hub-index sem alvos deve listar também project rules glob sob demanda');
    assert.match(mdIndexNoTarget, /project-sql/);

    const mdIndex = buildProjectHubIndex(customRepo, ['src/ui/Card.tsx']);
    assert.match(mdIndex, /using-agent-skills/);
    assert.match(mdIndex, /clean-code-audit/);
    assert.match(mdIndex, /editorial-rules/);
    assert.match(mdIndex, /project-domain/);
    assert.match(mdIndex, /project-ui/);

    const cliHubNoArgs = spawnSync(process.execPath, [BLAST_RADIUS_SCRIPT, '--hub-index', '--json'], {
      cwd: customRepo, encoding: 'utf8',
    });
    assert.equal(cliHubNoArgs.status, 0, cliHubNoArgs.stderr);
    const parsedNoArgs = JSON.parse(cliHubNoArgs.stdout);
    assert.deepEqual(parsedNoArgs.requiredProjectRules.map((r) => r.name), ['project-domain']);

    const cliHubRun = spawnSync(process.execPath, [BLAST_RADIUS_SCRIPT, '--hub-index', 'src/domain/order.ts'], {
      cwd: customRepo, encoding: 'utf8',
    });
    assert.equal(cliHubRun.status, 0, cliHubRun.stderr);
    assert.match(cliHubRun.stdout, /editorial-rules/);
    assert.match(cliHubRun.stdout, /project-domain/);
    assert.equal(fs.existsSync(path.join(customRepo, '.git', 'aegis-gate-stamp.json')), false, 'GF-05: --hub-index é read-only e não grava carimbo');

    const badCombo = spawnSync(process.execPath, [BLAST_RADIUS_SCRIPT, '--hub-index', '--register', '--issue', '20'], {
      cwd: customRepo, encoding: 'utf8',
    });
    assert.notEqual(badCombo.status, 0, '--hub-index + --register deve falhar fail-closed');
  } finally {
    fs.rmSync(coldEmptyDir, { recursive: true, force: true });
    fs.rmSync(customRepo, { recursive: true, force: true });
  }
}
