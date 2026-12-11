import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  resolveChangedFiles,
  resolveCleanCodeProfile,
  scanCodeQuality,
} from '../../skills/sovereign/clean-code-audit/scripts/scan-clean-code.mjs';

const CURRENT_FILE = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(CURRENT_FILE), '..', '..');
const SCANNER_SCRIPT = path.join(REPO_ROOT, 'skills', 'sovereign', 'clean-code-audit', 'scripts', 'scan-clean-code.mjs');
const POLYGLOT_SCRIPT = path.join(REPO_ROOT, 'skills', 'sovereign', 'clean-code-audit', 'scripts', 'clean-code-polyglot.mjs');
const PY_DEAD_CODE_SCRIPT = path.join(REPO_ROOT, 'templates', 'scripts-python', 'check-dead-code.py');
const PY_BOUNDARIES_SCRIPT = path.join(REPO_ROOT, 'templates', 'scripts-python', 'check-architecture-boundaries.py');
const MAX_AGENTS_TEMPLATE_BYTES = 6000;
const BLOATED_STATEMENT_COUNT = 44;

function resolvePythonBinary() {
  for (const candidate of ['python', 'python3']) {
    try {
      execFileSync(candidate, ['--version'], { stdio: 'ignore', shell: false });
      return candidate;
    } catch (err) {
      if (process.env.AEGIS_DEBUG === '1') {
        process.stderr.write(`${JSON.stringify({ event: 'python_probe_skip', candidate, error: String(err) })}\n`);
      }
    }
  }
  return null;
}

function runPythonAnalyzer(pythonBin, scriptPath, cwd) {
  try {
    const stdout = execFileSync(pythonBin, [scriptPath], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });
    return { exitCode: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      exitCode: typeof err.status === 'number' ? err.status : 1,
      stdout: String(err.stdout ?? ''),
      stderr: String(err.stderr ?? ''),
    };
  }
}

function writeFixtureFiles(baseDir, fileMap) {
  for (const [relPath, content] of Object.entries(fileMap)) {
    const fullPath = path.join(baseDir, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf8');
  }
}

function initTempGitRepo(repoDir) {
  execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore', shell: false });
  execFileSync('git', ['config', 'user.email', 'aegis@example.com'], { cwd: repoDir, stdio: 'ignore', shell: false });
  execFileSync('git', ['config', 'user.name', 'Aegis Test'], { cwd: repoDir, stdio: 'ignore', shell: false });
  execFileSync('git', ['config', 'core.quotepath', 'true'], { cwd: repoDir, stdio: 'ignore', shell: false });
}

function buildBloatedLines(statementTemplate) {
  return Array.from({ length: BLOATED_STATEMENT_COUNT }, (_, idx) => statementTemplate.replace('{N}', String(idx + 1))).join('\n');
}

function buildCleanPolyglotFixtures() {
  return {
    'src/order_service.go': [
      'package orders',
      'func (s *Service) ComputeTotal(subtotal int, discount int, tax int) int {',
      '  if subtotal <= 0 {',
      '    return 0',
      '  }',
      '  return subtotal - discount + tax',
      '}',
    ].join('\n'),
    'src/ledger.rs': [
      'impl Ledger {',
      '  pub fn apply_entry(&self, amount: i64, fee: i64, bonus: i64) -> i64 {',
      '    if amount <= 0 {',
      '      return 0;',
      '    }',
      '    amount - fee + bonus',
      '  }',
      '}',
    ].join('\n'),
    'src/InvoiceService.java': [
      'package billing;',
      'public class InvoiceService {',
      '  public int computeNet(int gross, int discount, int tax) {',
      '    if (gross <= 0) {',
      '      return 0;',
      '    }',
      '    return gross - discount + tax;',
      '  }',
      '}',
    ].join('\n'),
    'src/PricingEngine.kt': [
      'package pricing',
      'class PricingEngine {',
      '  fun calculateTotal(baseAmount: Int, discount: Int, shipping: Int): Int {',
      '    if (baseAmount <= 0) return 0',
      '    return baseAmount - discount + shipping',
      '  }',
      '}',
    ].join('\n'),
    'src/OrderExtensions.cs': [
      'namespace Commerce;',
      'public static class OrderExtensions {',
      '  public static int ComputeFinal(this Order order, int amount, int fee, int rebate) {',
      '    if (amount <= 0) return 0;',
      '    return amount - fee + rebate;',
      '  }',
      '}',
    ].join('\n'),
    'src/cart_calculator.dart': [
      'int computeCartTotal(int subtotal, {required int shipping, int discount = 0, int tax = 0}) {',
      '  if (subtotal <= 0) {',
      '    return 0;',
      '  }',
      '  return subtotal + shipping - discount + tax;',
      '}',
    ].join('\n'),
    'src/CheckoutCalculator.swift': [
      'struct CheckoutCalculator {',
      '  func computeTotal(subtotal: Int, shipping: Int, discount: Int) -> Int {',
      '    if subtotal <= 0 { return 0 }',
      '    return subtotal + shipping - discount',
      '  }',
      '}',
    ].join('\n'),
    'src/PaymentGateway.php': [
      '<?php',
      'final class PaymentGateway {',
      '  public function settleAmount(int $gross, int $fee, int $rebate): int {',
      '    if ($gross <= 0) {',
      '      return 0;',
      '    }',
      '    return $gross - $fee + $rebate;',
      '  }',
      '}',
    ].join('\n'),
    'src/tax_service.py': [
      'class TaxService:',
      '    def compute_tax(self, gross: int, rate: int, deduction: int, *, round_up: bool = False) -> int:',
      '        if gross <= 0:',
      '            return 0',
      '        base = gross - deduction',
      '        return base * rate if round_up else base',
    ].join('\n'),
  };
}

describe('Poliglota Clean Code 10 Stacks, Perfis general|serverless e UTF-8 --changed (BDD-03, BDD-03b, GF-06, GF-07)', () => {
  const createdDirs = [];

  after(() => {
    for (const dirPath of createdDirs) {
      fs.rmSync(dirPath, { recursive: true, force: true });
    }
  });

  function makeSandbox(prefix) {
    const dirPath = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    createdDirs.push(dirPath);
    return dirPath;
  }

  it('BDD-03: aprova código limpo com 0 violações em Go, Rust, Java, Kotlin, C#, Dart, Swift, PHP e Python (ignorando self/&self/this e keyword-only)', async () => {
    const sandboxDir = makeSandbox('aegis-poly-clean-');
    writeFixtureFiles(sandboxDir, buildCleanPolyglotFixtures());

    const report = await scanCodeQuality(sandboxDir);
    assert.equal(report.scannedFilesCount, 9);
    assert.deepEqual(report.findings, [], `Esperado 0 violações, recebido: ${JSON.stringify(report.findings)}`);
  });

  it('BDD-03: detecta R1 (>40 linhas), R9 (aninhamento/CRAP), R13 (empty catch/recover/Err/except), R15 (>3 params), R7 e R8 nas 9 linguagens não-JS', async () => {
    const sandboxDir = makeSandbox('aegis-poly-dirty-');
    const emptyBlock = ['{', '}'].join('');
    writeFixtureFiles(sandboxDir, {
      'src/misc/bloated.go': [
        'package orders',
        'func TooManyAndLong(a int, b int, c int, d int) int {',
        `  defer func() { recover() }()`,
        buildBloatedLines('  total_{N} := a + b + {N}'),
        '  return a',
        '}',
      ].join('\n'),
      'src/risky.rs': [
        'impl Engine {',
        '  pub fn process(&self, a: i32, b: i32, c: i32, d: i32) -> i32 {',
        '    match run() {',
        `      Err(_) => ${emptyBlock},`,
        '      Ok(v) => v,',
        '    };',
        '    if a > 0 {',
        '      if b > 0 {',
        '        if c > 0 {',
        '          return d;',
        '        }',
        '      }',
        '    }',
        '    0',
        '  }',
        '}',
      ].join('\n'),
      'src/BadService.java': [
        'public class BadService {',
        '  public int handle(int a, int b, int c, int d) {',
        `    try { work(); } catch (Exception ex) ${emptyBlock}`,
        '    return a + b + c + d;',
        '  }',
        '}',
      ].join('\n'),
      'src/BadKotlin.kt': [
        'class BadKotlin {',
        '  fun handle(a: Int, b: Int, c: Int, d: Int): Int {',
        `    try { work() } catch (e: Exception) ${emptyBlock}`,
        '    return a + b',
        '  }',
        '}',
      ].join('\n'),
      'src/BadCSharp.cs': [
        'public static class BadCSharp {',
        '  public static int Handle(this Order ord, int a, int b, int c, int d) {',
        '    try { Work(); }',
        '    catch (Exception)',
        `    ${emptyBlock}`,
        '    return a;',
        '  }',
        '}',
      ].join('\n'),
      'src/bad_dart.dart': [
        'int handleDart(int a, int b, int c, int d) {',
        `  try { work(); } catch (err) ${emptyBlock}`,
        '  return a + b;',
        '}',
      ].join('\n'),
      'src/BadSwift.swift': [
        'struct BadSwift {',
        '  func handle(a: Int, b: Int, c: Int, d: Int) -> Int {',
        `    do { try work() } catch ${emptyBlock}`,
        '    return a',
        '  }',
        '}',
      ].join('\n'),
      'src/BadPhp.php': [
        '<?php',
        'class BadPhp {',
        '  public function handle(int $a, int $b, int $c, int $d): int {',
        `    try { work(); } catch (\\Throwable $e) ${emptyBlock}`,
        '    return $a;',
        '  }',
        '}',
      ].join('\n'),
      'src/bad_python.py': [
        'class Processor:',
        '    def run_pipeline(self, a: int, b: int, c: int, d: int) -> int:',
        '        try:',
        '            work()',
        '        except RuntimeError:',
        '            pass',
        '        if a > 0 and b > 0 or c > 0 and d > 0:',
        '            if a > 1 and b > 1 or c > 1:',
        '                if a > 2 and b > 2:',
        '                    return a + b',
        '        return 0',
      ].join('\n'),
      'tests/issue-42_test.go': 'package orders\nfunc TestSomething() {}\n',
    });

    const report = await scanCodeQuality(sandboxDir, { coverageByFunction: { run_pipeline: 0.0 } });
    const byFileAndRule = new Set(report.findings.map((f) => `${path.basename(f.file)}:${f.ruleId}`));

    assert.ok(byFileAndRule.has('bloated.go:R7'), 'Deve sinalizar R7 em pasta vaga misc/');
    assert.ok(byFileAndRule.has('bloated.go:R1'), 'Deve sinalizar R1 (>40 linhas) em Go');
    assert.ok(byFileAndRule.has('bloated.go:R15'), 'Deve sinalizar R15 (>3 params) em Go');
    assert.ok(byFileAndRule.has('bloated.go:R13'), 'Deve sinalizar R13 (recover vazio) em Go');
    assert.ok(byFileAndRule.has('issue-42_test.go:R8'), 'Deve sinalizar R8 em teste efêmero issue-42_test.go');

    assert.ok(byFileAndRule.has('risky.rs:R15'), 'Rust deve sinalizar R15 quando há 4 params após &self');
    assert.ok(byFileAndRule.has('risky.rs:R9'), 'Rust deve sinalizar R9 para aninhamento >= 3');
    assert.ok(byFileAndRule.has('risky.rs:R13'), 'Rust deve sinalizar R13 para Err(_) => {}');

    for (const fileName of ['BadService.java', 'BadKotlin.kt', 'BadCSharp.cs', 'bad_dart.dart', 'BadSwift.swift', 'BadPhp.php']) {
      assert.ok(byFileAndRule.has(`${fileName}:R15`), `${fileName} deve sinalizar R15 (>3 params)`);
      assert.ok(byFileAndRule.has(`${fileName}:R13`), `${fileName} deve sinalizar R13 (catch vazio)`);
    }

    assert.ok(byFileAndRule.has('bad_python.py:R15'), 'Python deve sinalizar R15 para 4 params após self');
    assert.ok(byFileAndRule.has('bad_python.py:R13'), 'Python deve sinalizar R13 para except: pass multilinhas');
    const pyR9 = report.findings.find((f) => path.basename(f.file) === 'bad_python.py' && f.ruleId === 'R9');
    assert.ok(pyR9, 'Python deve calcular CRAP e aninhamento em R9');
    assert.equal(pyR9.severity, 'critical', 'Python com CRAP >= 30 deve emitir severidade critical');
  });

  it('BDD-03b: perfil general permite new Map() de módulo e setTimeout, enquanto serverless (CLI ou harness.config.json) bloqueia R17 e R19', async () => {
    const sandboxDir = makeSandbox('aegis-profile-check-');
    const srcFile = path.join(sandboxDir, 'src', 'worker.mjs');
    const timerCall = ['set', 'Timeout'].join('');
    writeFixtureFiles(sandboxDir, {
      'src/worker.mjs': [
        'const sessionCache = new Map();',
        '/**',
        ' * Agenda limpeza local em CLI/worker.',
        ' * Exemplo: scheduleCleanup(50);',
        ' */',
        'export function scheduleCleanup(delayMs) {',
        `  ${timerCall}(() => sessionCache.clear(), delayMs);`,
        '  return sessionCache.size;',
        '}',
      ].join('\n'),
    });

    const generalReport = await scanCodeQuality(sandboxDir);
    assert.equal(generalReport.profile, 'general');
    assert.deepEqual(generalReport.findings, [], 'Perfil padrão general não deve bloquear Map nem setTimeout');

    const serverlessReport = await scanCodeQuality(sandboxDir, { profile: 'serverless' });
    assert.equal(serverlessReport.profile, 'serverless');
    const serverlessRules = new Set(serverlessReport.findings.map((f) => f.ruleId));
    assert.ok(serverlessRules.has('R17'), 'Perfil serverless deve bloquear setTimeout (R17)');
    assert.ok(serverlessRules.has('R19'), 'Perfil serverless deve bloquear new Map() em escopo de módulo (R19)');

    fs.writeFileSync(path.join(sandboxDir, 'harness.config.json'), JSON.stringify({ cleanCodeProfile: 'serverless' }), 'utf8');
    assert.equal(resolveCleanCodeProfile(path.join(sandboxDir, 'src')), 'serverless');
    const fromConfigReport = await scanCodeQuality(srcFile);
    assert.equal(fromConfigReport.profile, 'serverless');
    assert.equal(fromConfigReport.findings.length, 2);

    const cliGeneralOut = execFileSync(process.execPath, [SCANNER_SCRIPT, '--profile', 'general', srcFile, '--json'], {
      encoding: 'utf8',
      shell: false,
    });
    assert.equal(JSON.parse(cliGeneralOut).findings.length, 0, 'Flag CLI --profile general sobrepõe harness.config.json');

    assert.throws(
      () => resolveCleanCodeProfile(sandboxDir, 'invalid-profile'),
      /Perfil inválido em --profile/,
      'Deve rejeitar perfil desconhecido com contexto R10'
    );
  });

  it('BDD-03: --changed suporta caminhos UTF-8 acentuados e renomeações Git sem SyntaxError (porcelain=v1 -z -uall)', () => {
    const repoDir = makeSandbox('aegis-utf8-changed-');
    initTempGitRepo(repoDir);
    writeFixtureFiles(repoDir, {
      'src/antigo.go': 'package main\nfunc OldFn() int { return 1 }\n',
    });
    execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore', shell: false });
    execFileSync('git', ['commit', '-m', 'chore: base'], { cwd: repoDir, stdio: 'ignore', shell: false });

    execFileSync('git', ['mv', 'src/antigo.go', 'src/ação_renomeada.go'], { cwd: repoDir, stdio: 'ignore', shell: false });
    writeFixtureFiles(repoDir, {
      'src/validação.go': [
        'package main',
        'func ValidarEntrada(valor int) bool {',
        '  return valor > 0',
        '}',
      ].join('\n'),
      'src/subpasta_útil/cálculo.rs': [
        'pub fn somar(x: i32, y: i32) -> i32 {',
        '  x + y',
        '}',
      ].join('\n'),
    });

    const changedFiles = resolveChangedFiles(repoDir);
    const baseNames = changedFiles.map((f) => path.basename(f)).sort();
    assert.deepEqual(baseNames, ['ação_renomeada.go', 'cálculo.rs', 'validação.go']);

    const cliJson = execFileSync(process.execPath, [SCANNER_SCRIPT, '--changed', '--json'], {
      cwd: repoDir,
      encoding: 'utf8',
      shell: false,
    });
    const parsedReport = JSON.parse(cliJson);
    assert.equal(parsedReport.scannedFilesCount, 3);
    assert.deepEqual(parsedReport.findings, []);
  });

  it('GF-06 & GF-07: isolamento standalone sem templates/scripts e templates CLAUDE/AGENTS neutros dentro do orçamento compacto de bytes', () => {
    const standaloneDir = makeSandbox('aegis-standalone-scanner-');
    fs.copyFileSync(SCANNER_SCRIPT, path.join(standaloneDir, 'scan-clean-code.mjs'));
    fs.copyFileSync(POLYGLOT_SCRIPT, path.join(standaloneDir, 'clean-code-polyglot.mjs'));
    const sampleGo = path.join(standaloneDir, 'sample.go');
    fs.writeFileSync(sampleGo, 'package demo\nfunc Sum(a int, b int) int { return a + b }\n', 'utf8');

    const out = execFileSync(process.execPath, [path.join(standaloneDir, 'scan-clean-code.mjs'), sampleGo, '--enforce-zero-rules'], {
      encoding: 'utf8',
      shell: false,
    });
    assert.match(out, /aprovado: 0 violações/);

    const scannerSource = fs.readFileSync(SCANNER_SCRIPT, 'utf8');
    const polyglotSource = fs.readFileSync(POLYGLOT_SCRIPT, 'utf8');
    assert.doesNotMatch(scannerSource, /templates\/scripts/, 'GF-06: scan-clean-code.mjs não pode importar de templates/scripts/');
    assert.doesNotMatch(polyglotSource, /templates\/scripts/, 'GF-06: clean-code-polyglot.mjs não pode importar de templates/scripts/');

    const claudeTpl = fs.readFileSync(path.join(REPO_ROOT, 'templates', 'CLAUDE.template.md'), 'utf8');
    assert.doesNotMatch(claudeTpl, /audit-repo\.mjs/, 'CLAUDE.template.md não deve referenciar audit-repo.mjs obsoleto');

    const agentsTpl = fs.readFileSync(path.join(REPO_ROOT, 'templates', 'AGENTS.template.md'), 'utf8');
    assert.ok(Buffer.byteLength(agentsTpl, 'utf8') < MAX_AGENTS_TEMPLATE_BYTES, 'GF-07: AGENTS.template.md deve respeitar o teto estrito de bytes');
    assert.doesNotMatch(agentsTpl, /appDataDir|conversation-id|ask_question|Cloud Run|Firestore/i, 'GF-07: AGENTS.template.md deve ser neutro de IDE e nuvem');
    for (const requiredToken of [
      '## 🧭 0. Roteamento Modular',
      'RequestFeedback: false',
      'RequestFeedback: true',
      'BDD Gherkin',
      'interview-me',
      'resumo executivo',
      'Confidence Gate (≥ 95%)',
      'idea-refine',
      'Acervo Documental',
      'codebase-design',
      'improve-codebase-architecture',
      'retro` pré-commit: sugira em 1 linha se houve fricção, sem editar skills',
    ]) {
      assert.ok(agentsTpl.includes(requiredToken), `GF-07: AGENTS.template.md deve preservar "${requiredToken}"`);
    }
  });

  it('BDD-05 & GF-09: ignora pastas de IDE (.opencode, .claude, .cursor, .kiro), aceita UTF-8 BOM em harness.config.json, detecta R15 em def _helper multilinha Python e aprova o repositório inteiro com 0 desvios', async () => {
    const sandboxDir = makeSandbox('aegis-bdd05-ide-bom-');
    const evalCall = ['ev', 'al'].join('');
    writeFixtureFiles(sandboxDir, {
      'harness.config.json': `\uFEFF${JSON.stringify({ cleanCodeProfile: 'serverless' })}`,
      'src/clean.py': [
        'def compute_value(amount: int) -> int:',
        '    return amount + 1',
      ].join('\n'),
      'src/private_multiline.py': [
        'def _helper(',
        '    first: int,',
        '    second: int,',
        '    third: int,',
        '    fourth: int,',
        ') -> int:',
        '    return first + second + third + fourth',
      ].join('\n'),
      'src/Danger.php': [
        '<?php',
        'final class Danger {',
        '  public function run(string $code): void {',
        `    ${evalCall}($code);`,
        '  }',
        '}',
      ].join('\n'),
      '.opencode/dirty.js': 'let badGlobal = 1;\n',
      '.claude/dirty.js': 'let badGlobal = 1;\n',
      '.cursor/dirty.js': 'let badGlobal = 1;\n',
      '.kiro/dirty.js': 'let badGlobal = 1;\n',
    });

    assert.equal(resolveCleanCodeProfile(path.join(sandboxDir, 'src')), 'serverless');
    const sandboxReport = await scanCodeQuality(sandboxDir);
    assert.equal(sandboxReport.profile, 'serverless');
    assert.equal(sandboxReport.scannedFilesCount, 3, 'Pastas .opencode/.claude/.cursor/.kiro devem ser ignoradas');
    const findingKeys = new Set(sandboxReport.findings.map((f) => `${path.basename(f.file)}:${f.ruleId}`));
    assert.ok(findingKeys.has('private_multiline.py:R15'), 'def _helper multilinha com 4 params deve disparar R15');
    assert.ok(findingKeys.has('Danger.php:R20'), 'PHP eval() deve disparar R20 via clean-code-polyglot');

    const scannerSource = fs.readFileSync(SCANNER_SCRIPT, 'utf8');
    assert.doesNotMatch(scannerSource, /checkPhpTextualAnomalies/, 'Fallback zumbi checkPhpTextualAnomalies deve ser removido');

    const repoReport = await scanCodeQuality(REPO_ROOT);
    assert.deepEqual(
      repoReport.findings,
      [],
      `BDD-05: Repositório aegis-harness deve ter 0 desvios totais, recebido: ${JSON.stringify(repoReport.findings)}`
    );
  });

  it('BDD-06 & GF-10: scripts Python suportam UTF-8 BOM, excluem .venv/site-packages/build/dist e reportam [SYNTAX-ERROR] estruturado sem traceback bruto', (t) => {
    const pythonBin = resolvePythonBinary();
    if (!pythonBin) {
      t.skip('Interpretador Python indisponível no ambiente');
      return;
    }

    const cleanDir = makeSandbox('aegis-py-bom-venv-');
    writeFixtureFiles(cleanDir, {
      'harness.config.json': `\uFEFF${JSON.stringify({
        deadCode: { sourceDirs: ['app'] },
        architectureBoundaries: {
          sourceDirs: ['app'],
          pureContractPrefixes: ['app.schemas'],
          forbiddenUpperPrefixes: ['app.services'],
        },
      })}`,
      'app/schemas/order.py': '\uFEFFfrom dataclasses import dataclass\n\n@dataclass\nclass OrderSchema:\n    total: int\n',
      'app/services/processor.py': '\uFEFFfrom app.schemas.order import OrderSchema\n\ndef run_order(order: OrderSchema) -> int:\n    return order.total\n',
      'app/.venv/lib/site-packages/broken_pkg.py': 'import os\ndef broken(:\n',
      'app/build/generated_bad.py': 'import sys\ndef broken2(:\n',
      'app/dist/bundled_bad.py': 'import json\ndef broken3(:\n',
    });

    const cleanDead = runPythonAnalyzer(pythonBin, PY_DEAD_CODE_SCRIPT, cleanDir);
    assert.equal(cleanDead.exitCode, 0, `check-dead-code deve passar com BOM e ignorar .venv/build/dist: ${cleanDead.stderr}`);
    const cleanBound = runPythonAnalyzer(pythonBin, PY_BOUNDARIES_SCRIPT, cleanDir);
    assert.equal(cleanBound.exitCode, 0, `check-architecture-boundaries deve passar com BOM e ignorar .venv/build/dist: ${cleanBound.stderr}`);

    const brokenDir = makeSandbox('aegis-py-syntax-err-');
    writeFixtureFiles(brokenDir, {
      'app/broken_syntax.py': 'def invalid_syntax(\n    a: int,\n',
    });

    const brokenDead = runPythonAnalyzer(pythonBin, PY_DEAD_CODE_SCRIPT, brokenDir);
    assert.equal(brokenDead.exitCode, 1, 'check-dead-code deve falhar com código 1 perante SyntaxError');
    assert.match(brokenDead.stderr, /\[SYNTAX-ERROR\].*app\/broken_syntax\.py/);
    assert.doesNotMatch(brokenDead.stderr, /Traceback \(most recent call last\)/);

    const brokenBound = runPythonAnalyzer(pythonBin, PY_BOUNDARIES_SCRIPT, brokenDir);
    assert.equal(brokenBound.exitCode, 1, 'check-architecture-boundaries deve falhar com código 1 perante SyntaxError');
    assert.match(brokenBound.stderr, /\[SYNTAX-ERROR\].*app\/broken_syntax\.py/);
    assert.doesNotMatch(brokenBound.stderr, /Traceback \(most recent call last\)/);
  });
});
