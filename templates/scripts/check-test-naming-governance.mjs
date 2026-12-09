#!/usr/bin/env node
/**
 * templates/scripts/check-test-naming-governance.mjs — Governança Semântica Políglota de Testes (10 Stacks)
 *
 * Bloqueia arquivos de teste nomeados com IDs efêmeros (issue/PR/task/fatia) em TS/JS, Python, PHP,
 * Go, Rust, Java, Kotlin, C#, Dart/Flutter e Swift.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const BANNED_NAME_RE = /(issue[-_]?\d+|pr[-_]?\d+|task[-_]?\d+|fatia[-_]?\d+)/i;
const TEST_FILE_RE = /(?:\.(?:test|spec)|_tests?|^test_[^.]*|Tests?)\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|cs|php|dart|swift)$/i;
const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  'target',
  'venv',
  '.venv',
  'vendor',
  '.agents',
  '.agent',
  'scratch',
  '.dart_tool',
  '.build',
  'bin',
  'obj',
]);

/**
 * Coleta imutavelmente arquivos de teste nas 10 stacks ignorando `.agents`, `.agent` e diretórios de build.
 * Exemplo: const files = collectTestFiles(process.cwd());
 * @param {string} startDir
 * @returns {string[]}
 */
export function collectTestFiles(startDir) {
  if (!fs.existsSync(startDir)) return [];
  /** @type {string[]} */
  const found = [];
  for (const entry of fs.readdirSync(startDir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
    const fullPath = path.join(startDir, entry.name);
    if (entry.isDirectory()) {
      found.push(...collectTestFiles(fullPath));
    } else if (TEST_FILE_RE.test(entry.name)) {
      found.push(fullPath);
    }
  }
  return found;
}

/**
 * Audita nomes de arquivos de teste contra padrões efêmeros banidos (Regra 1.14 / R8).
 * Exemplo: const report = checkTestNamingGovernance(process.cwd());
 * @param {string} [rootDir]
 */
export function checkTestNamingGovernance(rootDir = process.cwd()) {
  const testFiles = collectTestFiles(rootDir);
  const violations = testFiles
    .filter((filePath) => BANNED_NAME_RE.test(path.basename(filePath)))
    .map((filePath) => path.relative(rootDir, filePath).replace(/\\/g, '/'));
  return { ok: violations.length === 0, checkedCount: testFiles.length, violations };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const res = checkTestNamingGovernance(process.cwd());
  if (!res.ok) {
    process.stderr.write(`${JSON.stringify({ event: 'test_naming_violations', violations: res.violations })}\n`);
    process.exit(1);
  }
  process.stdout.write(`${JSON.stringify({ event: 'test_naming_ok', checkedCount: res.checkedCount })}\n`);
}
