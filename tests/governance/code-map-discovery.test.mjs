// @ts-check
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { createGitSeedFactory } from './helpers/git-seed.mjs';
import {
  CODE_MAP_MIN_FILES,
  CODE_MAP_PARSER_VERSION,
  CODE_MAP_SCHEMA_VERSION,
  discoverCodeMap,
  syncCodeMapIndex,
} from '../../templates/scripts/aegis-code-map.mjs';
import { evaluatePreToolUseHook } from '../../templates/scripts/aegis-hook-guard.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const BLAST_CLI = path.join(REPO_ROOT, 'templates', 'scripts', 'blast-radius.mjs');
const CODE_MAP_CLI = path.join(REPO_ROOT, 'templates', 'scripts', 'aegis-code-map.mjs');
const MAX_SNAPSHOT_BYTES = 1536;

/**
 * Gera um mapa com >= 30 arquivos de código-fonte para exercitar o modo persistido do Code Map.
 * @param {number} fillerCount
 */
function buildLargeFixtureFiles(fillerCount = 26) {
  /** @type {Record<string, string>} */
  const files = {
    'src/core.mjs': [
      '/**',
      ' * Calcula subtotal com metadados `{ currency: "BRL" }` em JSDoc.',
      ' * @param {{ amount: number }} input',
      ' */',
      'export function computeCoreTotal(input) {',
      '  const base = input?.amount ?? 0;',
      '  return base;',
      '}',
      'export const CORE_CURRENCY = "BRL";',
      '',
    ].join('\n'),
    'src/consumer.mjs': [
      'import { computeCoreTotal } from "./core.mjs";',
      'export function runConsumer(item) {',
      '  return computeCoreTotal(item);',
      '}',
      '',
    ].join('\n'),
    'src/billing/invoice-service.mjs': [
      'import { computeCoreTotal } from "../core.mjs";',
      'import { lateHelper } from "./late-helper.mjs";',
      '/**',
      ' * Emite fatura de billing com comentário `/* {ignored} */` inline.',
      ' */',
      'export function createBillingInvoice(order) {',
      '  const total = computeCoreTotal(order);',
      '  return { total, tag: typeof lateHelper === "function" ? "ok" : "raw" };',
      '}',
      'export const INVOICE_VERSION = 1;',
      '',
    ].join('\n'),
    'src/billing/invoice-controller.mjs': [
      'import { createBillingInvoice } from "./invoice-service.mjs";',
      'export function handleBillingRequest(req) {',
      '  return createBillingInvoice(req);',
      '}',
      '',
    ].join('\n'),
    'src/billing/py_billing.py': [
      'def calculate_invoice_tax(amount):',
      '    # Comentário interno não encerra o bloco',
      '',
      '    rate = 0.1',
      '    return amount * rate',
      '',
      'def helper_after():',
      '    return 1',
      '',
    ].join('\n'),
    'tests/billing-invoice.test.mjs': [
      'import { createBillingInvoice } from "../src/billing/invoice-service.mjs";',
      'export const testRef = createBillingInvoice;',
      '',
    ].join('\n'),
  };
  for (let i = 1; i <= fillerCount; i += 1) {
    const pad = String(i).padStart(2, '0');
    files[`src/modules/mod-${pad}.mjs`] = `export function moduleFn${pad}() {\n  return ${i};\n}\n`;
  }
  return files;
}

function runGit(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: false });
}

function runBlastCli(cwd, args) {
  return spawnSync(process.execPath, [BLAST_CLI, ...args], {
    cwd,
    encoding: 'utf8',
    shell: false,
  });
}

function runCodeMapCli(cwd, args) {
  return spawnSync(process.execPath, [CODE_MAP_CLI, ...args], {
    cwd,
    encoding: 'utf8',
    shell: false,
  });
}

function normalizeComparableIndex(result) {
  /** @type {Record<string, { sha256: string; isTest: boolean; exports: unknown[]; imports: string[] }>} */
  const files = {};
  for (const key of Object.keys(result.files).sort()) {
    const entry = result.files[key];
    files[key] = {
      sha256: entry.sha256,
      isTest: entry.isTest,
      exports: entry.exports,
      imports: entry.imports,
    };
  }
  return { files, importedBy: result.importedBy };
}

const largeSeed = createGitSeedFactory({
  prefix: 'aegis-codemap-large-',
  files: buildLargeFixtureFiles(26),
});

const smallSeed = createGitSeedFactory({
  prefix: 'aegis-codemap-small-',
  files: {
    'src/auth/login-service.mjs': 'export function authenticateUser(user) {\n  return Boolean(user);\n}\n',
    'src/auth/token-utils.mjs': 'export const TOKEN_TTL_SEC = 3600;\n',
    'tests/auth-login.test.mjs': 'import { authenticateUser } from "../src/auth/login-service.mjs";\nexport const ref = authenticateUser;\n',
  },
});

after(() => {
  largeSeed.cleanup();
  smallSeed.cleanup();
});

describe('aegis-code-map.mjs — Índice Incremental Determinístico & Descoberta Transparente (Issue #16)', () => {
  it('BDD-01 (GF-02, GF-03, GF-04): Sync-on-Read reconcilia working tree, reversão git checkout --, rename, novo alvo e mudança de HEAD igual ao rebuild do zero', () => {
    const repoDir = largeSeed.clone('aegis-cm-bdd01-');
    const cachePath = path.join(repoDir, '.git', 'aegis-code-map.json');

    const initial = syncCodeMapIndex(repoDir);
    assert.equal(initial.mode, 'persistent');
    assert.equal(initial.persisted, true);
    assert.equal(initial.rebuilt, true);
    assert.ok(initial.fileCount >= CODE_MAP_MIN_FILES);
    assert.equal(fs.existsSync(cachePath), true);

    // 1. Edição no working tree sem commit
    const corePath = path.join(repoDir, 'src', 'core.mjs');
    const originalCore = fs.readFileSync(corePath, 'utf8');
    fs.writeFileSync(corePath, `${originalCore}\nexport function computeBonus(x) {\n  return x * 2;\n}\n`, 'utf8');

    const afterEdit = syncCodeMapIndex(repoDir);
    assert.equal(afterEdit.rebuilt, false);
    assert.ok(afterEdit.deltaCount >= 1);
    assert.ok(afterEdit.files['src/core.mjs'].exports.some((e) => e.name === 'computeBonus'));

    // 2. GF-02: Reversão no working tree sem mudar HEAD (`git checkout --`)
    runGit(repoDir, ['checkout', '--', 'src/core.mjs']);
    const afterRestore = syncCodeMapIndex(repoDir);
    assert.equal(afterRestore.rebuilt, false);
    assert.equal(afterRestore.files['src/core.mjs'].exports.some((e) => e.name === 'computeBonus'), false);

    // 3. GF-03 & GF-04: Novo arquivo-alvo (já importado por invoice-service.mjs) + rename via git mv + commit
    fs.writeFileSync(path.join(repoDir, 'src', 'billing', 'late-helper.mjs'), 'export function lateHelper() {\n  return true;\n}\n', 'utf8');
    runGit(repoDir, ['mv', 'src/modules/mod-01.mjs', 'src/modules/mod-01-renamed.mjs']);
    runGit(repoDir, ['add', '.']);
    runGit(repoDir, ['commit', '-m', 'feat: add late-helper and rename mod-01']);

    const afterCommit = syncCodeMapIndex(repoDir);
    assert.equal(afterCommit.rebuilt, false);
    assert.equal(afterCommit.files['src/modules/mod-01.mjs'], undefined);
    assert.ok(afterCommit.files['src/modules/mod-01-renamed.mjs']);
    assert.ok(
      afterCommit.files['src/billing/invoice-service.mjs'].imports.includes('src/billing/late-helper.mjs'),
      'GF-04: rawImports locais devem resolver novo arquivo-alvo em memória sem re-parsear consumidor',
    );
    assert.ok(afterCommit.importedBy['src/billing/late-helper.mjs'].includes('src/billing/invoice-service.mjs'));

    // 4. Comparação byte a byte contra rebuild limpo do zero
    fs.unlinkSync(cachePath);
    const freshRebuild = syncCodeMapIndex(repoDir);
    assert.equal(freshRebuild.rebuilt, true);
    assert.deepEqual(normalizeComparableIndex(afterCommit), normalizeComparableIndex(freshRebuild));
  });

  it('BDD-02: derivação de importedBy em memória garante zero consumidores fantasmas ao remover import ou deletar arquivo', () => {
    const repoDir = largeSeed.clone('aegis-cm-bdd02-');
    const first = syncCodeMapIndex(repoDir);
    assert.ok(first.importedBy['src/core.mjs'].includes('src/consumer.mjs'));

    // Remover import de src/consumer.mjs
    const consumerPath = path.join(repoDir, 'src', 'consumer.mjs');
    fs.writeFileSync(consumerPath, 'export function runConsumer() {\n  return 42;\n}\n', 'utf8');
    const afterRemoveImport = syncCodeMapIndex(repoDir);
    assert.equal(afterRemoveImport.importedBy['src/core.mjs'].includes('src/consumer.mjs'), false);

    // Deletar src/billing/invoice-controller.mjs
    fs.unlinkSync(path.join(repoDir, 'src', 'billing', 'invoice-controller.mjs'));
    const afterDelete = syncCodeMapIndex(repoDir);
    assert.equal(afterDelete.files['src/billing/invoice-controller.mjs'], undefined);
    assert.equal(
      (afterDelete.importedBy['src/billing/invoice-service.mjs'] ?? []).includes('src/billing/invoice-controller.mjs'),
      false,
    );
  });

  it('BDD-03 (GF-08): limiar adaptativo transparente para greenfield (< 30 arquivos) opera sem gravar nem ler cache persistido', () => {
    const repoDir = smallSeed.clone('aegis-cm-bdd03-');
    const cachePath = path.join(repoDir, '.git', 'aegis-code-map.json');

    const cliRes = runBlastCli(repoDir, ['--discover', 'auth', '--json']);
    assert.equal(cliRes.status, 0, cliRes.stderr);
    const payload = JSON.parse(cliRes.stdout);
    assert.equal(payload.mode, 'ephemeral');
    assert.equal(payload.persisted, false);
    assert.equal(fs.existsSync(cachePath), false, 'Repositório greenfield não deve gravar cache persistido');
    assert.ok(payload.matches.some((m) => m.path === 'src/auth/login-service.mjs'));

    // GF-08: mesmo que exista um cache obsoleto em .git/, modo efêmero (< 30) deve ignorá-lo totalmente
    fs.writeFileSync(cachePath, JSON.stringify({ schemaVersion: CODE_MAP_SCHEMA_VERSION, parserVersion: CODE_MAP_PARSER_VERSION, headSha: 'stale', files: { 'ghost.mjs': {} } }), 'utf8');
    const afterStale = discoverCodeMap(repoDir, 'auth');
    assert.equal(afterStale.mode, 'ephemeral');
    assert.equal(afterStale.matches.some((m) => m.path === 'ghost.mjs'), false);
  });

  it('BDD-04 (GF-05, GF-06): --discover com --skeleton retorna assinaturas literais com startLine..endLine, ordem estável e rejeita flags inválidas', () => {
    const repoDir = largeSeed.clone('aegis-cm-bdd04-');
    const run1 = runBlastCli(repoDir, ['--discover', 'billing invoice', '--skeleton', '--json']);
    const run2 = runBlastCli(repoDir, ['--discover', 'billing invoice', '--skeleton', '--json']);
    const run3 = runBlastCli(repoDir, ['--discover', 'billing invoice', '--skeleton', '--json']);
    assert.equal(run1.status, 0, run1.stderr);
    assert.equal(run2.status, 0, run2.stderr);
    assert.equal(run3.status, 0, run3.stderr);
    assert.equal(run2.stdout, run3.stdout, 'Execuções consecutivas com cache quente devem ser determinísticas byte a byte');

    const payload1 = JSON.parse(run1.stdout);
    const payload = JSON.parse(run2.stdout);
    assert.equal(payload1.rebuilt, true);
    assert.equal(payload.rebuilt, false);
    assert.equal(payload.deltaCount, 0);
    assert.equal(JSON.stringify(payload1.matches), JSON.stringify(payload.matches), 'Matches devem ser idênticos entre cold rebuild e cache quente');
    assert.equal(payload.mode, 'persistent');
    assert.equal(payload.skeleton, true);
    assert.ok(payload.matches.length >= 2);
    assert.equal(payload.matches[0].path, 'src/billing/invoice-service.mjs');
    assert.ok(payload.matches[0].importedBy.includes('src/billing/invoice-controller.mjs'));
    assert.ok(payload.matches[0].relatedTests.includes('tests/billing-invoice.test.mjs'));

    // GF-05: JSDoc com `{ignored}` e declaração const sem `{}`
    const fnSym = payload.matches[0].exports.find((e) => e.name === 'createBillingInvoice');
    const constSym = payload.matches[0].exports.find((e) => e.name === 'INVOICE_VERSION');
    assert.ok(fnSym && fnSym.startLine === 6 && fnSym.endLine === 9, `Esperado 6..9, recebido ${JSON.stringify(fnSym)}`);
    assert.ok(constSym && constSym.startLine === 10 && constSym.endLine === 10, `Esperado 10..10, recebido ${JSON.stringify(constSym)}`);

    // GF-05: Python com comentário `#` e linha vazia dentro da função
    const pyMatch = payload.matches.find((m) => m.path === 'src/billing/py_billing.py');
    assert.ok(pyMatch, 'Arquivo Python de billing deve aparecer nos matches');
    const pyFn = pyMatch.exports.find((e) => e.name === 'calculate_invoice_tax');
    assert.ok(pyFn && pyFn.startLine === 1 && pyFn.endLine === 5, `Esperado 1..5, recebido ${JSON.stringify(pyFn)}`);

    // GF-06: rejeição fail-closed de --limit inválido e conflito --discover + --register
    const badLimit = runBlastCli(repoDir, ['--discover', 'billing', '--limit', '0', '--json']);
    assert.notEqual(badLimit.status, 0);
    const conflictFlag = runBlastCli(repoDir, ['--discover', 'billing', '--register', '--issue', '16', '--json']);
    assert.notEqual(conflictFlag.status, 0);
  });

  it('BDD-05 (F-07, GF-07): aegis-hook-guard bloqueia edição autônoma em .git/aegis-code-map.json e scripts/aegis-code-map.mjs; syncCodeMapIndex auto-invalida parserVersion divergente', () => {
    const repoDir = largeSeed.clone('aegis-cm-bdd05-');
    const cachePath = path.join(repoDir, '.git', 'aegis-code-map.json');

    // F-07 via write_file em .git/aegis-code-map.json e .agents/scripts/aegis-code-map.mjs
    const writeCacheDeny = evaluatePreToolUseHook({
      cwd: repoDir,
      toolCall: { name: 'write_file', args: { Path: '.git/aegis-code-map.json', Content: '{}' } },
    });
    assert.equal(writeCacheDeny.decision, 'deny');
    assert.match(writeCacheDeny.reason ?? '', /F-07/);

    const writeScriptDeny = evaluatePreToolUseHook({
      cwd: repoDir,
      toolCall: { name: 'write_file', args: { Path: '.agents/scripts/aegis-code-map.mjs', Content: '// tampered' } },
    });
    assert.equal(writeScriptDeny.decision, 'deny');
    assert.match(writeScriptDeny.reason ?? '', /F-07/);

    // F-07 via shell
    const shellDeny = evaluatePreToolUseHook({
      cwd: repoDir,
      toolCall: { name: 'run_command', args: { CommandLine: 'echo "{}" > .git/aegis-code-map.json' } },
    });
    assert.equal(shellDeny.decision, 'deny');

    // Auto-invalidação por parserVersion divergente
    syncCodeMapIndex(repoDir);
    const tampered = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    tampered.parserVersion = '0.0.1-obsolete';
    tampered.files = { 'src/fake-obsolete.mjs': { sha256: '0'.repeat(64), mtimeMs: 0, size: 0, isTest: false, exports: [], rawImports: [] } };
    fs.writeFileSync(cachePath, JSON.stringify(tampered), 'utf8');

    const rebuilt = syncCodeMapIndex(repoDir);
    assert.equal(rebuilt.rebuilt, true);
    assert.equal(rebuilt.files['src/fake-obsolete.mjs'], undefined);
    const persistedAfter = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    assert.equal(persistedAfter.parserVersion, CODE_MAP_PARSER_VERSION);
    assert.equal(persistedAfter.schemaVersion, CODE_MAP_SCHEMA_VERSION);
  });

  it('BDD-06 (Fatia 1): --slices lê por intervalo de linhas e por #simbolo com numeração e truncamento determinístico por maxBytes', () => {
    const repoDir = largeSeed.clone('aegis-cm-bdd06-');
    const res = runCodeMapCli(repoDir, [
      '--slices',
      'src/core.mjs:5-8,src/billing/invoice-service.mjs#createBillingInvoice',
      '--json',
    ]);
    assert.equal(res.status, 0, res.stderr);
    const payload = JSON.parse(res.stdout);
    assert.equal(payload.ok, true);
    assert.equal(payload.truncated, false);
    assert.equal(payload.slices.length, 2);

    const rangeSlice = payload.slices[0];
    assert.equal(rangeSlice.file, 'src/core.mjs');
    assert.equal(rangeSlice.startLine, 5);
    assert.equal(rangeSlice.endLine, 8);
    assert.match(rangeSlice.content, /^5: export function computeCoreTotal/m);

    const symSlice = payload.slices[1];
    assert.equal(symSlice.file, 'src/billing/invoice-service.mjs');
    assert.equal(symSlice.symbol, 'createBillingInvoice');
    assert.match(symSlice.content, /6: export function createBillingInvoice/);

    // Truncamento determinístico por --max-bytes
    const tiny = runCodeMapCli(repoDir, [
      '--slices',
      'src/core.mjs:1-9,src/billing/invoice-service.mjs:1-10',
      '--max-bytes',
      '80',
      '--json',
    ]);
    assert.equal(tiny.status, 0, tiny.stderr);
    const tinyPayload = JSON.parse(tiny.stdout);
    assert.equal(tinyPayload.truncated, true);
    assert.ok(tinyPayload.totalBytes <= 80, `Esperado <= 80 bytes, recebido ${tinyPayload.totalBytes}`);
    assert.ok(tinyPayload.slices.some((s) => s.truncated === true));
  });

  it('BDD-07 (GF-01, GF-04): --slices bloqueia CWE-22 (../, symlink escape, .git/, .env, *.key) e retorna erros determinísticos sem derrubar slices válidos', () => {
    const repoDir = smallSeed.clone('aegis-cm-bdd07-');
    fs.writeFileSync(path.join(repoDir, '.env'), 'SECRET=123\n', 'utf8');
    fs.writeFileSync(path.join(repoDir, 'secret.key'), 'PRIVATE KEY\n', 'utf8');
    fs.writeFileSync(path.join(repoDir, '.env.example'), 'EXAMPLE=1\n', 'utf8');

    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-outside-'));
    const outsideFile = path.join(outsideDir, 'leak.txt');
    fs.writeFileSync(outsideFile, 'TOP_SECRET\n', 'utf8');
    const symlinkPath = path.join(repoDir, 'escape-link.txt');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(outsideFile, symlinkPath, 'file');
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }

    try {
      const specs = [
        '../outside.txt:1-2',
        '.git/config:1-5',
        '.env:1-2',
        'secret.key:1-2',
        'src/missing.mjs:1-3',
        'src/auth/login-service.mjs:10-2',
        'src/auth/login-service.mjs#naoExiste',
        '.env.example:1-1',
        'src/auth/login-service.mjs:1-3',
      ];
      if (symlinkCreated) specs.push('escape-link.txt:1-2');

      const res = runCodeMapCli(repoDir, ['--slices', specs.join(','), '--json']);
      assert.equal(res.status, 0, res.stderr);
      const payload = JSON.parse(res.stdout);
      assert.equal(payload.ok, false);

      const bySpec = new Map(payload.slices.map((s) => [s.spec, s]));
      assert.equal(bySpec.get('../outside.txt:1-2')?.error, 'PATH_OUTSIDE_ROOT');
      assert.equal(bySpec.get('.git/config:1-5')?.error, 'SENSITIVE_PATH_BLOCKED');
      assert.equal(bySpec.get('.env:1-2')?.error, 'SENSITIVE_PATH_BLOCKED');
      assert.equal(bySpec.get('secret.key:1-2')?.error, 'SENSITIVE_PATH_BLOCKED');
      assert.equal(bySpec.get('src/missing.mjs:1-3')?.error, 'FILE_NOT_FOUND');
      assert.equal(bySpec.get('src/auth/login-service.mjs:10-2')?.error, 'INVALID_RANGE');
      assert.equal(bySpec.get('src/auth/login-service.mjs#naoExiste')?.error, 'SYMBOL_NOT_FOUND');
      assert.equal(bySpec.get('.env.example:1-1')?.error, undefined);
      assert.match(bySpec.get('src/auth/login-service.mjs:1-3')?.content ?? '', /1: export function authenticateUser/);
      if (symlinkCreated) {
        assert.equal(bySpec.get('escape-link.txt:1-2')?.error, 'PATH_OUTSIDE_ROOT');
      }
    } finally {
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  it('BDD-08 (GF-03): --snapshot gera resumo compacto dentro do limite de bytes sem criar arquivos em disco e opera fail-open sem Git/package.json', () => {
    const repoDir = smallSeed.clone('aegis-cm-bdd08-');
    fs.writeFileSync(
      path.join(repoDir, 'package.json'),
      JSON.stringify({ name: 'demo', scripts: { test: 'node --test', build: 'echo ok' } }, null, 2),
      'utf8',
    );
    const beforeFiles = fs.readdirSync(repoDir).sort();
    const res = runCodeMapCli(repoDir, ['--snapshot', '--json']);
    assert.equal(res.status, 0, res.stderr);
    const payload = JSON.parse(res.stdout);
    assert.equal(payload.ok, true);
    assert.ok(payload.bytes <= MAX_SNAPSHOT_BYTES, `Esperado <= ${MAX_SNAPSHOT_BYTES} bytes, recebido ${payload.bytes}`);
    assert.match(payload.markdown, /# Session Snapshot/);
    assert.match(payload.markdown, /Scripts:.*test/);
    assert.deepEqual(fs.readdirSync(repoDir).sort(), beforeFiles, '--snapshot não deve criar arquivos em disco');

    // Fail-open em diretório sem Git e sem package.json
    const plainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-nogit-'));
    try {
      fs.writeFileSync(path.join(plainDir, 'notes.txt'), 'hello\n', 'utf8');
      const plainRes = runCodeMapCli(plainDir, ['--snapshot']);
      assert.equal(plainRes.status, 0, plainRes.stderr);
      assert.match(plainRes.stdout, /# Session Snapshot/);
      assert.match(plainRes.stdout, /`no-git`/);
      assert.deepEqual(fs.readdirSync(plainDir), ['notes.txt']);
    } finally {
      fs.rmSync(plainDir, { recursive: true, force: true });
    }
  });
});
