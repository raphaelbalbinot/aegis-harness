import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildGraph, calculateBlastRadius, isSecuritySurfaceFile } from '../../templates/scripts/blast-radius.mjs';
import { isPolyglotTestFile } from '../../templates/scripts/blast-radius-polyglot.mjs';
import { checkJsArchitectureBoundaries } from '../../templates/scripts/check-architecture-boundaries.mjs';
import { checkJsDeadCode } from '../../templates/scripts/check-dead-code.mjs';

function writeFiles(rootDir, filesMap) {
  for (const [rel, content] of Object.entries(filesMap)) {
    const abs = path.join(rootDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
}

describe('JS/TS Zero-Deps Sensors (Architecture Boundaries & Dead Code)', () => {
  it('aprova projeto JS/TS com camadas limpas (infra -> domain) e sem ciclos', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-js-arch-ok-'));
    try {
      writeFiles(tmpDir, {
        'src/domain/order.ts': 'export const calcTotal = (price: number) => price * 2;\n',
        'src/infra/order-repo.ts': "import { calcTotal } from '../domain/order.js';\nexport const save = () => calcTotal(10);\n",
      });
      const report = checkJsArchitectureBoundaries(tmpDir);
      assert.equal(report.ok, true);
      assert.equal(report.violations.length, 0);
      assert.equal(report.cycles.length, 0);
      assert.equal(report.scannedFiles, 2);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('bloqueia violacao de camada (domain -> infra) e ciclo de importacao circular', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-js-arch-fail-'));
    try {
      writeFiles(tmpDir, {
        'src/domain/user.ts': "import { db } from '../infra/db';\nexport const getUser = () => db;\n",
        'src/infra/db.ts': "import { helperA } from '../services/a';\nexport const db = helperA;\n",
        'src/services/a.ts': "import type { ExternalType } from 'external-pkg';\nimport { helperB } from './b';\nexport const helperA = (): ExternalType => helperB();\n",
        'src/services/b.ts': "import { helperA } from './a';\nexport const helperB = () => helperA();\n",
      });
      const report = checkJsArchitectureBoundaries(tmpDir);
      assert.equal(report.ok, false);
      assert.ok(report.violations.some((v) => v.includes('src/domain/user.ts') && v.includes('src/infra/db.ts')));
      assert.ok(report.cycles.some((c) => c.includes('src/services/a.ts') && c.includes('src/services/b.ts')));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('detecta import nao utilizado e export orfao em check-dead-code.mjs', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-js-dead-fail-'));
    try {
      writeFiles(tmpDir, {
        'src/utils/math.ts': 'export const usedFn = () => 1;\nexport const orphanFn = () => 2;\n',
        'src/app/runner.ts': "import { usedFn, unusedThing } from '../utils/math';\nexport const run = () => usedFn();\n",
        'src/index.ts': "import { run } from './app/runner';\nrun();\n",
      });
      const report = checkJsDeadCode(tmpDir);
      assert.equal(report.ok, false);
      assert.ok(report.findings.some((f) => f.includes('[DEAD-IMPORT]') && f.includes('unusedThing')));
      assert.ok(report.findings.some((f) => f.includes('[DEAD-EXPORT]') && f.includes('orphanFn')));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('isenta entrypoints, re-exports barrel e exports consumidos por testes', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-js-dead-ok-'));
    try {
      writeFiles(tmpDir, {
        'src/lib/barrel-target.ts': 'export const publicApi = () => true;\n',
        'src/index.ts': "export * from './lib/barrel-target';\nexport const entryExport = 42;\n",
        'src/lib/tested-only.ts': 'export const testedHelper = () => 99;\nexport const nestedTestHelper = () => 100;\n',
        'src/__tests__/nested.test.ts': "import './polyfill';\nimport { nestedTestHelper } from '../lib/tested-only';\nnestedTestHelper();\n",
        'tests/tested-only.test.ts': "import { testedHelper } from '../src/lib/tested-only';\ntestedHelper();\n",
      });
      const report = checkJsDeadCode(tmpDir);
      assert.equal(report.ok, true, `Achados inesperados: ${report.findings.join('; ')}`);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('BDD-09 / GF-07 / GF-11: unifica resolucao de imports NodeNext (.js -> .ts) e tsconfig paths JSONC (@/) em boundaries, dead-code e blast-radius + integration_test Flutter', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-bdd09-unify-'));
    try {
      writeFiles(tmpDir, {
        'tsconfig.json': `{
          // JSONC comment + trailing comma
          "compilerOptions": {
            "baseUrl": ".",
            "paths": {
              "@/*": ["src/*"],
            },
          },
        }\n`,
        'src/domain/order.ts': "import { db } from '@/infra/db';\nimport axios from 'axios';\nexport const createOrder = () => ({ db, axios });\n",
        'src/infra/db.ts': "import { calcFee } from './fee-service.js';\nexport const db = () => calcFee(10);\n",
        'src/infra/fee-service.ts': 'export const calcFee = (amount: number) => amount * 0.1;\n',
        'src/lib/aliased-target.ts': 'export const aliasedHelper = () => 1;\n',
        'src/lib/nodenext-target.ts': 'export const nodeNextHelper = () => 2;\n',
        'src/index.ts': "export * from '@/lib/aliased-target';\nexport { nodeNextHelper } from './lib/nodenext-target.js';\nexport const mainEntry = () => createOrder();\nimport { createOrder } from '@/domain/order';\n",
        '.opencode/plugins/ignore-me.ts': "import { db } from '../../src/infra/db';\nexport const ignoredUnused = 123;\n",
        '.cursor/hooks/ignore-cursor.ts': 'export const ignoredCursor = 456;\n',
        'pubspec.yaml': 'name: demo_app\ndependencies:\n  flutter:\n    sdk: flutter\n',
        'lib/core/auth_flow.dart': 'class AuthFlow {}\n',
        'integration_test/app_test.dart': "import 'package:demo_app/core/auth_flow.dart';\nvoid main() {}\n",
      });

      const boundaryReport = checkJsArchitectureBoundaries(tmpDir);
      assert.equal(boundaryReport.ok, false, 'BDD-09: domain importando @/infra/db deve falhar na fronteira de camada');
      assert.ok(
        boundaryReport.violations.some((v) => v.includes('src/domain/order.ts') && v.includes('src/infra/db.ts')),
        `Violacao esperada nao encontrada: ${boundaryReport.violations.join('; ')}`,
      );

      const deadReport = checkJsDeadCode(tmpDir);
      assert.equal(deadReport.ok, true, `GF-07: falsos positivos em NodeNext/@/ re-export: ${deadReport.findings.join('; ')}`);

      const fileMap = buildGraph(tmpDir);
      const feeBlast = calculateBlastRadius('src/infra/fee-service.ts', fileMap);
      assert.deepEqual(feeBlast.directConsumers, ['src/infra/db.ts']);
      assert.ok(feeBlast.transitiveConsumers.includes('src/domain/order.ts'));

      assert.equal(isPolyglotTestFile('integration_test/app_test.dart').isTest, true);
      const dartBlast = calculateBlastRadius('lib/core/auth_flow.dart', fileMap);
      assert.equal(dartBlast.metrics.directConsumersCount, 0);
      assert.ok(
        dartBlast.impactedTestSuites.includes('integration_test/app_test.dart') ||
          dartBlast.impactedE2ESuites.includes('integration_test/app_test.dart'),
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('BDD-10 / GF-03: classifica securitySurfaceTouched com precisao cirurgica para fallback-cache, hooks universais e bin/templates apenas no repo-fonte Aegis', () => {
    const consumerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-bdd10-consumer-'));
    const aegisSourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-bdd10-source-'));
    try {
      writeFiles(consumerDir, {
        'package.json': '{"name":"consumer-app"}\n',
        'bin/www': '#!/usr/bin/env node\n',
        'bin/rails': '#!/usr/bin/env ruby\n',
        'bin/init-harness.mjs': 'export const fake = 1;\n',
        'templates/scripts/custom.mjs': 'export const tpl = 1;\n',
        'skills/fallback-cache/mantis-security/SKILL.md': '# Security Skill Cache\n',
      });
      writeFiles(aegisSourceDir, {
        'sources.manifest.json': '{"version":1}\n',
        'templates/AGENTS.template.md': '# Aegis Template\n',
        'skills/fallback-cache/mantis-security/SKILL.md': '# Security Skill Cache\n',
      });

      assert.equal(isSecuritySurfaceFile('skills/fallback-cache/mantis-security/SKILL.md', consumerDir), false);
      assert.equal(isSecuritySurfaceFile('skills/fallback-cache/mantis-security/SKILL.md', aegisSourceDir), false);
      assert.equal(isSecuritySurfaceFile('fallback-cache/auth-guide.md', aegisSourceDir), false);

      for (const protectedPath of [
        '.agents/scripts/review.mjs',
        '.agent/scripts/audit-verify.mjs',
        '.opencode/plugins/aegis-guard.mjs',
        '.husky/pre-commit',
        '.githooks/pre-push',
        '.mcp.json',
        '.cursor/mcp.json',
        '.claude/settings.json',
        'harness.config.json',
      ]) {
        assert.equal(isSecuritySurfaceFile(protectedPath, consumerDir), true, `Deveria proteger ${protectedPath}`);
      }

      assert.equal(isSecuritySurfaceFile('bin/www', consumerDir), false);
      assert.equal(isSecuritySurfaceFile('bin/rails', consumerDir), false);
      assert.equal(isSecuritySurfaceFile('bin/init-harness.mjs', consumerDir), false);
      assert.equal(isSecuritySurfaceFile('templates/scripts/custom.mjs', consumerDir), false);

      assert.equal(isSecuritySurfaceFile('bin/init-harness.mjs', aegisSourceDir), true);
      assert.equal(isSecuritySurfaceFile('bin/mcp-setup.mjs', aegisSourceDir), true);
      assert.equal(isSecuritySurfaceFile('bin/lib/installer.mjs', aegisSourceDir), true);
      assert.equal(isSecuritySurfaceFile('templates/scripts/blast-radius.mjs', aegisSourceDir), true);
      assert.equal(isSecuritySurfaceFile('bin/www', aegisSourceDir), false);
    } finally {
      fs.rmSync(consumerDir, { recursive: true, force: true });
      fs.rmSync(aegisSourceDir, { recursive: true, force: true });
    }
  });
});
