#!/usr/bin/env node
// @ts-check
/**
 * scripts/test-integrity-guard.mjs — Sensor Determinístico Anti-Test-Tampering & Rastreabilidade BDD-ID
 *
 * Previne "Reward Hacking" em testes gerados/editados por LLMs (adição de .skip/.only/todo sem justificativa
 * ou esvaziamento de asserções em suítes existentes) e cruza IDs BDD-XX do plano com os testes alterados.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const TEST_FILE_RE = /(?:^|\/)(?:tests?\/.*|(?:__tests__)\/.*|.*\.(?:test|spec)\.[cm]?[jt]sx?|test_[^/]+\.py|[^/]+_test\.(?:py|go))$/i;
const SKIP_OR_ONLY_RE = /\b(?:it|test|describe|context)\s*\.\s*(?:skip|only|todo)\s*\(|@(?:pytest\.mark\.skip|unittest\.skip)\b/;
const ASSERTION_RE = /\b(?:assert(?:\.[A-Za-z0-9_]+)?\s*\(|expect\s*\(|pytest\.raises\s*\(|should\.[A-Za-z0-9_]+|require\.(?:NoError|Equal|True)\s*\()/;
const ALLOW_SKIP_MARKER = 'aegis-allow-skip';
const ALLOW_REFACTOR_MARKER = 'aegis-allow-test-refactor';
const BDD_ID_RE = /\bBDD-\d+\b/gi;

function runGitDiffSafe(repoRoot) {
  try {
    execFileSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: repoRoot, stdio: 'ignore', shell: false });
  } catch {
    return '';
  }
  try {
    return execFileSync('git', ['diff', 'HEAD', '--unified=0', '--no-color'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
    });
  } catch {
    return '';
  }
}

function stripCommentsAndStrings(codeLine) {
  const withoutStrings = codeLine
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/`(?:\\.|[^`\\])*`/g, '``');
  return withoutStrings.replace(/\/\/.*$/, '').replace(/(^|\s)#.*$/, '$1');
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
    if (!currentFile || line.startsWith('--- ')) continue;
    const entry = files.get(currentFile);
    if (!entry) continue;
    if (line.startsWith('+')) {
      entry.added.push({ lineNo: currentNewLine, raw: line.slice(1) });
      currentNewLine += 1;
    } else if (line.startsWith('-')) {
      entry.removed.push(line.slice(1));
    }
  }
  return files;
}

function checkSkipAndAssertionTampering(relFile, entry, repoRoot) {
  const violations = [];
  for (const item of entry.added) {
    if (item.raw.includes(ALLOW_SKIP_MARKER)) continue;
    const stripped = stripCommentsAndStrings(item.raw);
    if (SKIP_OR_ONLY_RE.test(stripped)) {
      violations.push({
        file: relFile,
        line: item.lineNo,
        message: `Test Tampering detectado: uso de .skip / .only / .todo ou skip decorator introduzido no diff.`,
        remediation: `Remova o .skip/.only/.todo em ${relFile}:${item.lineNo} e corrija a causa real da falha (ou documente com "${ALLOW_SKIP_MARKER}: <motivo>").`,
      });
    }
  }
  const removedAsserts = entry.removed.filter((raw) => ASSERTION_RE.test(stripCommentsAndStrings(raw))).length;
  const addedAsserts = entry.added.filter((item) => ASSERTION_RE.test(stripCommentsAndStrings(item.raw))).length;
  if (removedAsserts > 0 && addedAsserts === 0) {
    const absPath = path.join(repoRoot, relFile);
    const fullText = fs.existsSync(absPath) ? fs.readFileSync(absPath, 'utf8') : '';
    const hasAllowMarker = fullText.includes(ALLOW_REFACTOR_MARKER);
    const remainingAsserts = fullText
      .split(/\r?\n/)
      .filter((l) => ASSERTION_RE.test(stripCommentsAndStrings(l))).length;
    if (!hasAllowMarker && (remainingAsserts === 0 || removedAsserts >= 2)) {
      violations.push({
        file: relFile,
        line: 1,
        message: `Test Tampering detectado: ${removedAsserts} asserção(ões) removida(s) em ${relFile} sem nenhuma asserção adicionada.`,
        remediation: `Restaure asserções equivalentes em ${relFile} para preservar o oráculo de teste (ou anote "${ALLOW_REFACTOR_MARKER}" se for consolidação autorizada).`,
      });
    }
  }
  return violations;
}

function buildBddTraceability(planText, testFiles, repoRoot) {
  const planIds = Array.from(new Set((String(planText ?? '').match(BDD_ID_RE) ?? []).map((id) => id.toUpperCase())));
  if (planIds.length === 0 || testFiles.length === 0) return { covered: [], missing: [], warnings: [] };
  /** @type {Map<string, string[]>} */
  const foundMap = new Map();
  for (const relFile of testFiles) {
    const abs = path.join(repoRoot, relFile);
    if (!fs.existsSync(abs)) continue;
    const content = fs.readFileSync(abs, 'utf8');
    for (const id of planIds) {
      if (new RegExp(`\\b${id}\\b`, 'i').test(content)) {
        const list = foundMap.get(id) ?? [];
        list.push(relFile);
        foundMap.set(id, list);
      }
    }
  }
  const covered = planIds.filter((id) => foundMap.has(id)).map((id) => ({ id, files: foundMap.get(id) ?? [] }));
  const missing = planIds.filter((id) => !foundMap.has(id));
  const warnings = missing.length > 0
    ? [`IDs Gherkin do plano sem referência literal nos testes tocados: ${missing.join(', ')}. → Como corrigir: inclua o identificador (ex.: "${missing[0]}") na descrição de it()/test() correspondente.`]
    : [];
  return { covered, missing, warnings };
}

/**
 * Audita integridade de arquivos de teste no `git diff` contra Test Tampering e avalia rastreabilidade `BDD-ID`.
 * @param {{ repoRoot: string; diffText?: string; planText?: string }} options
 */
export function analyzeTestDiffIntegrity(options) {
  const repoRoot = path.resolve(options.repoRoot);
  const diffText = options.diffText ?? runGitDiffSafe(repoRoot);
  if (!diffText.trim()) {
    return { ok: true, skipped: true, violations: [], warnings: [], bddMatrix: { covered: [], missing: [] } };
  }
  const parsedFiles = parseDiffPerFile(diffText);
  const touchedTests = Array.from(parsedFiles.keys()).filter((rel) => TEST_FILE_RE.test(rel));
  if (touchedTests.length === 0) {
    return { ok: true, skipped: true, violations: [], warnings: [], bddMatrix: { covered: [], missing: [] } };
  }
  const violations = [];
  for (const relFile of touchedTests) {
    const entry = parsedFiles.get(relFile);
    if (entry) violations.push(...checkSkipAndAssertionTampering(relFile, entry, repoRoot));
  }
  const bdd = buildBddTraceability(options.planText ?? '', touchedTests, repoRoot);
  return {
    ok: violations.length === 0,
    skipped: false,
    violations,
    warnings: bdd.warnings,
    bddMatrix: { covered: bdd.covered, missing: bdd.missing },
  };
}

/**
 * Formata seção Markdown de integridade e rastreabilidade `BDD-ID` para o dossiê do 2º Goldfish.
 * @param {ReturnType<typeof analyzeTestDiffIntegrity>} report
 */
export function formatTestIntegrityDossierSection(report) {
  if (report.skipped && report.violations.length === 0) return '';
  const lines = ['### 🧪 Integridade de Testes & Rastreabilidade BDD-ID'];
  for (const v of report.violations) {
    lines.push(`- ❌ **[TEST_TAMPERING]** \`${v.file}:${v.line ?? 1}\` — ${v.message} → Como corrigir: ${v.remediation}`);
  }
  for (const item of report.bddMatrix.covered) {
    lines.push(`- ✅ \`${item.id}\` referenciado em: ${item.files.map((f) => `\`${f}\``).join(', ')}`);
  }
  if (report.bddMatrix.missing.length > 0) {
    lines.push(`- ⚠️ **BDD-IDs sem tag literal nos testes tocados:** ${report.bddMatrix.missing.map((id) => `\`${id}\``).join(', ')} (verifique cobertura semântica 1:1).`);
  }
  return lines.length > 1 ? lines.join('\n') : '';
}
