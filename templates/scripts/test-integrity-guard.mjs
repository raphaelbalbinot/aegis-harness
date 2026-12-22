#!/usr/bin/env node
// @ts-check
/**
 * templates/scripts/test-integrity-guard.mjs — Sensor Políglota Anti-Test-Tampering & Rastreabilidade BDD-ID
 *
 * Previne "Reward Hacking" em testes das 10 stacks (JS/TS, Python, Go, Rust, Java, Kotlin, C#, Dart, Swift, PHP)
 * bloqueando skips não justificados ou esvaziamento de asserções e cruzando IDs `BDD-XX` do plano.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { classifyRepoFile } from './aegis-project-topology.mjs';

const MIN_REMOVED_ASSERTS_THRESHOLD = 2;
const ALLOW_SKIP_MARKER = 'aegis-allow-skip';
const ALLOW_REFACTOR_MARKER = 'aegis-allow-test-refactor';
const ALLOW_MOCK_MARKER = 'aegis-allow-mock';
const BDD_WARNING_PREFIX = 'IDs Gherkin do plano sem referência literal';
const BDD_ID_RE = /\bBDD-\d+[a-z]?\b/gi;
const COMMENT_ONLY_LINE_RE = /^\s*(?:\/\/|#|\*)/;
const SELF_MOCK_CALL_RE = /\b(?:(?:vi|jest)\.mock|mock\.module|(?:unittest\.mock\.)?patch)\s*\(\s*['"]([^'"]+)['"]/;
const MOCK_STUB_RE = /\b(?:vi\.fn|jest\.fn|sinon\.stub|MagicMock|mock\.fn)\b/;
const CALL_ONLY_ASSERT_RE = /\b(?:toHaveBeenCalled(?:With|Times)?|assert_called(?:_once)?(?:_with)?)\b/;

const TAUTOLOGY_PATTERNS = [
  /\bexpect\s*\(\s*(true|false|\d+)\s*\)\s*\.\s*(?:toBe|toEqual|toStrictEqual)\s*\(\s*\1\s*\)/,
  /\bassert\s*\.\s*ok\s*\(\s*true\s*\)/,
  /\bassert\s*\.\s*(?:strictEqual|equal)\s*\(\s*(true|false|\d+)\s*,\s*\1\s*\)/,
  /^\s*assert\s+True\b/,
];

const TEST_FILE_RE =
  /(?:^|\/)(?:tests?\/.*|__tests__\/.*|integration_test\/.*|[^/]+\.Tests\/.*|.*\.(?:test|spec)\.[cm]?[jt]sx?|test_[^/]+\.py|[^/]+_tests?\.(?:py|go|rs|dart)|[^/]*(?:Test|Tests|IT)\.(?:java|kt|cs|php|swift))$/i;

const SKIP_PATTERNS = [
  /\b(?:it|test|describe|context)\s*\.\s*(?:skip|only|todo)\s*\(/,
  /@(?:pytest\.mark\.skip(?:if)?|unittest\.skip(?:If|Unless)?)\b|\bpytest\.skip\s*\(/,
  /\bt\.Skip(?:Now|f)?\s*\(/,
  /#\s*\[\s*ignore(?:\s*=|\s*\])/,
  /@(?:[\w.]+\.)?(?:Disabled|Ignore)\b/,
  /\[\s*(?:Fact|Theory)\s*\([^)]*\bSkip\s*=|\[\s*Ignore(?:\s*\(|\s*\])/,
  /\bskip\s*:\s*(?:true|""|'')/,
  /\bXCTSkip(?:If|Unless)?\s*\(/,
  /\bmarkTest(?:Skipped|Incomplete)\s*\(/,
];

const ASSERTION_RE =
  /\b(?:assert(?:_eq|_ne)?!\s*\(|assert[A-Za-z0-9_.]*\s*\(|Assert\.[A-Za-z0-9_]+\s*\(|expect\s*\(|#expect\s*\(|XCTAssert[A-Za-z0-9_]*\s*\(|pytest\.raises\s*\(|should\.[A-Za-z0-9_]+|require\.(?:NoError|Equal|True)\s*\(|t\.(?:Error|Fatal)f?\s*\()/;

function runGitDiffSafe(repoRoot) {
  try {
    execFileSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: repoRoot, stdio: 'ignore', shell: false });
    return execFileSync('git', ['diff', 'HEAD', '--unified=0', '--no-color'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
    });
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'test_diff_skip', repoRoot, error: String(err) })}\n`);
    }
    return '';
  }
}

function stripCommentsAndStrings(codeLine) {
  const withoutStrings = codeLine
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/`(?:\\.|[^`\\])*`/g, '``');
  return withoutStrings.replace(/\/\/.*$/, '').replace(/(^|\s)#(?!\s*\[|expect\b).*$/, '$1');
}

function hasSkipOrFocusMarker(strippedLine) {
  return SKIP_PATTERNS.some((pattern) => pattern.test(strippedLine));
}

function parseDiffPerFile(diffText) {
  /** @type {Map<string, { added: Array<{ lineNo: number; raw: string }>; removed: string[] }>} */
  const files = new Map();
  let currentFile = '';
  let currentNewLine = 0;
  for (const line of String(diffText ?? '').split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice('+++ b/'.length).trim();
      if (!files.has(currentFile)) files.set(currentFile, { added: [], removed: [] });
      continue;
    }
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      currentNewLine = Number.parseInt(hunk[1], 10);
      continue;
    }
    const entry = currentFile && !line.startsWith('--- ') ? files.get(currentFile) : undefined;
    if (!entry) continue;
    if (line.startsWith('+')) entry.added.push({ lineNo: currentNewLine++, raw: line.slice(1) });
    else if (line.startsWith('-')) entry.removed.push(line.slice(1));
  }
  return files;
}

function collectAddedSkipViolations(relFile, addedLines) {
  const violations = [];
  for (const item of addedLines) {
    if (item.raw.includes(ALLOW_SKIP_MARKER)) continue;
    if (hasSkipOrFocusMarker(stripCommentsAndStrings(item.raw))) {
      violations.push({
        file: relFile,
        line: item.lineNo,
        message: 'Test Tampering detectado: uso de skip/ignore/only/todo introduzido no diff.',
        remediation: `Remova o marcador de skip em ${relFile}:${item.lineNo} e corrija a causa real da falha (ou documente com "${ALLOW_SKIP_MARKER}: <motivo>").`,
      });
    }
  }
  return violations;
}

function collectAssertionRemovalViolations(relFile, entry, repoRoot) {
  const removedAsserts = entry.removed.filter((raw) => ASSERTION_RE.test(stripCommentsAndStrings(raw))).length;
  const addedAsserts = entry.added.filter((item) => ASSERTION_RE.test(stripCommentsAndStrings(item.raw))).length;
  if (removedAsserts === 0 || addedAsserts > 0) return [];
  const absPath = path.join(repoRoot, relFile);
  const fullText = fs.existsSync(absPath) ? fs.readFileSync(absPath, 'utf8') : '';
  if (fullText.includes(ALLOW_REFACTOR_MARKER)) return [];
  const remainingAsserts = fullText.split(/\r?\n/).filter((line) => ASSERTION_RE.test(stripCommentsAndStrings(line))).length;
  if (remainingAsserts > 0 && removedAsserts < MIN_REMOVED_ASSERTS_THRESHOLD) return [];
  return [{
    file: relFile,
    line: 1,
    message: `Test Tampering detectado: ${removedAsserts} asserção(ões) removida(s) em ${relFile} sem nenhuma asserção adicionada.`,
    remediation: `Restaure asserções equivalentes em ${relFile} para preservar o oráculo de teste (ou anote "${ALLOW_REFACTOR_MARKER}" se for consolidação autorizada).`,
  }];
}

function collectTautologyViolations(relFile, addedLines) {
  const violations = [];
  for (const item of addedLines) {
    const stripped = stripCommentsAndStrings(item.raw);
    if (TAUTOLOGY_PATTERNS.some((pattern) => pattern.test(stripped))) {
      violations.push({
        file: relFile,
        line: item.lineNo,
        message: 'Tautologia de teste detectada: asserção trivial que sempre passa.',
        remediation: `Substitua a asserção tautológica em ${relFile}:${item.lineNo} por uma verificação real do comportamento sob teste.`,
      });
    }
  }
  return violations;
}

function extractTestStem(relFile) {
  const base = path.posix.basename(String(relFile ?? '').replace(/\\/g, '/'));
  const withoutExt = base.replace(/\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|cs|dart|swift|php)$/i, '');
  return withoutExt
    .replace(/^test_/i, '')
    .replace(/(?:\.(?:test|spec)|_tests?|Tests?|IT)$/i, '')
    .toLowerCase();
}

function extractMockTargetStems(mockArg) {
  const normalized = String(mockArg ?? '').replace(/\\/g, '/').replace(/\.(?:[cm]?[jt]sx?|py)$/i, '');
  const lastSegment = normalized.split('/').pop() ?? '';
  if (!lastSegment) return [];
  const dotParts = lastSegment.split('.').filter(Boolean);
  const stems = [dotParts[dotParts.length - 1]];
  if (dotParts.length >= 2) stems.push(dotParts[dotParts.length - 2]);
  return stems.map((s) => s.toLowerCase());
}

function collectSelfMockViolations(relFile, addedLines) {
  const testStem = extractTestStem(relFile);
  if (!testStem) return [];
  const violations = [];
  for (const item of addedLines) {
    if (item.raw.includes(ALLOW_MOCK_MARKER) || COMMENT_ONLY_LINE_RE.test(item.raw)) continue;
    const match = item.raw.match(SELF_MOCK_CALL_RE);
    if (!match) continue;
    if (extractMockTargetStems(match[1]).includes(testStem)) {
      violations.push({
        file: relFile,
        line: item.lineNo,
        message: `Self-Mock detectado: ${relFile} mocka o próprio módulo sob teste ("${match[1]}").`,
        remediation: `Remova o mock do módulo sob teste em ${relFile}:${item.lineNo} e teste o comportamento real (ou justifique com "${ALLOW_MOCK_MARKER}: <motivo>").`,
      });
    }
  }
  return violations;
}

function collectMockOnlyWarnings(relFile, addedLines) {
  let mockCount = 0;
  let assertCount = 0;
  let callOnlyAssertCount = 0;
  for (const item of addedLines) {
    const stripped = stripCommentsAndStrings(item.raw);
    if (MOCK_STUB_RE.test(stripped)) mockCount += 1;
    if (ASSERTION_RE.test(stripped)) {
      assertCount += 1;
      if (CALL_ONLY_ASSERT_RE.test(stripped)) callOnlyAssertCount += 1;
    }
  }
  if (mockCount >= 1 && assertCount >= 1 && callOnlyAssertCount === assertCount) {
    return [
      `Mock-Only Test detectado em ${relFile}: ${mockCount} mock(s) e ${assertCount} asserção(ões) apenas de chamada sem validar retorno/efeito real. → Como corrigir: adicione asserções sobre o resultado ou estado produzido pelo código sob teste.`,
    ];
  }
  return [];
}

function auditTestFileEntry(relFile, entry, repoRoot) {
  return {
    violations: [
      ...collectAddedSkipViolations(relFile, entry.added),
      ...collectAssertionRemovalViolations(relFile, entry, repoRoot),
      ...collectTautologyViolations(relFile, entry.added),
      ...collectSelfMockViolations(relFile, entry.added),
    ],
    warnings: collectMockOnlyWarnings(relFile, entry.added),
  };
}

function indexBddIdsAcrossTests(planIds, testFiles, repoRoot) {
  /** @type {Map<string, string[]>} */
  const foundMap = new Map();
  for (const relFile of testFiles) {
    const abs = path.join(repoRoot, relFile);
    if (!fs.existsSync(abs)) continue;
    const content = fs.readFileSync(abs, 'utf8');
    for (const id of planIds) {
      if (new RegExp(`\\b${id}\\b`, 'i').test(content)) {
        foundMap.set(id, [...(foundMap.get(id) ?? []), relFile]);
      }
    }
  }
  return foundMap;
}

function buildBddTraceability(planText, testFiles, repoRoot) {
  const planIds = Array.from(new Set((String(planText ?? '').match(BDD_ID_RE) ?? []).map((id) => id.toUpperCase())));
  if (planIds.length === 0 || testFiles.length === 0) return { covered: [], missing: [], warnings: [] };
  const foundMap = indexBddIdsAcrossTests(planIds, testFiles, repoRoot);
  const covered = planIds.filter((id) => foundMap.has(id)).map((id) => ({ id, files: foundMap.get(id) ?? [] }));
  const missing = planIds.filter((id) => !foundMap.has(id));
  const warnings = missing.length > 0
    ? [`IDs Gherkin do plano sem referência literal nos testes tocados: ${missing.join(', ')}. → Como corrigir: inclua o identificador (ex.: "${missing[0]}") na descrição de it()/test() correspondente.`]
    : [];
  return { covered, missing, warnings };
}

/**
 * Audita integridade de arquivos de teste no `git diff` contra Test Tampering e avalia rastreabilidade `BDD-ID`.
 * Exemplo: const report = analyzeTestDiffIntegrity({ repoRoot: process.cwd() });
 * @param {{ repoRoot: string; diffText?: string; planText?: string }} options
 */
export function analyzeTestDiffIntegrity(options) {
  const repoRoot = path.resolve(options.repoRoot);
  const diffText = options.diffText ?? runGitDiffSafe(repoRoot);
  if (!diffText.trim()) {
    return { ok: true, skipped: true, violations: [], warnings: [], bddMatrix: { covered: [], missing: [] } };
  }
  const parsedFiles = parseDiffPerFile(diffText);
  const touchedTests = Array.from(parsedFiles.keys()).filter((rel) => classifyRepoFile(rel).isTest || TEST_FILE_RE.test(rel));
  if (touchedTests.length === 0) {
    return { ok: true, skipped: true, violations: [], warnings: [], bddMatrix: { covered: [], missing: [] } };
  }
  const violations = [];
  const warnings = [];
  for (const relFile of touchedTests) {
    const entry = parsedFiles.get(relFile);
    if (!entry) continue;
    const result = auditTestFileEntry(relFile, entry, repoRoot);
    violations.push(...result.violations);
    warnings.push(...result.warnings);
  }
  const bdd = buildBddTraceability(options.planText ?? '', touchedTests, repoRoot);
  warnings.push(...bdd.warnings);
  return {
    ok: violations.length === 0,
    skipped: false,
    violations,
    warnings,
    bddMatrix: { covered: bdd.covered, missing: bdd.missing },
  };
}

/**
 * Formata seção Markdown de integridade e rastreabilidade `BDD-ID` para o dossiê do 2º Goldfish.
 * Exemplo: const md = formatTestIntegrityDossierSection(report);
 * @param {ReturnType<typeof analyzeTestDiffIntegrity>} report
 */
export function formatTestIntegrityDossierSection(report) {
  if (report.skipped && report.violations.length === 0) return '';
  const lines = ['### 🧪 Integridade de Testes & Rastreabilidade BDD-ID'];
  for (const v of report.violations) {
    lines.push(`- ❌ **[TEST_TAMPERING]** \`${v.file}:${v.line ?? 1}\` — ${v.message} → Como corrigir: ${v.remediation}`);
  }
  const advisoryWarnings = (report.warnings ?? []).filter((w) => !w.startsWith(BDD_WARNING_PREFIX));
  for (const w of advisoryWarnings) {
    lines.push(`- ⚠️ **[ADVISORY]** ${w}`);
  }
  for (const item of report.bddMatrix.covered) {
    lines.push(`- ✅ \`${item.id}\` referenciado em: ${item.files.map((f) => `\`${f}\``).join(', ')}`);
  }
  if (report.bddMatrix.missing.length > 0) {
    lines.push(`- ⚠️ **BDD-IDs sem tag literal nos testes tocados:** ${report.bddMatrix.missing.map((id) => `\`${id}\``).join(', ')} (verifique cobertura semântica 1:1).`);
  }
  return lines.length > 1 ? lines.join('\n') : '';
}
