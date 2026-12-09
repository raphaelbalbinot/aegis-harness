import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
});
