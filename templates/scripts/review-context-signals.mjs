#!/usr/bin/env node
// @ts-check
/**
 * scripts/review-context-signals.mjs — Sinais Contextuais Enxutos para o Dossiê do 2º Goldfish (GF-04/GF-06/GF-07)
 *
 * Agrega em uma única seção:
 * 1. Integridade de testes e rastreabilidade `BDD-ID` (`test-integrity-guard.mjs`);
 * 2. Mutantes sobreviventes da faixa consultiva `80%–99%` lidos de `<gitDir>/aegis-mutation-report.json`;
 * 3. Índice comprimido de assinaturas públicas dos arquivos impactados em diffs extensos (`> 400` linhas).
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { analyzeTestDiffIntegrity, formatTestIntegrityDossierSection } from './test-integrity-guard.mjs';

const DEFAULT_MIN_DIFF_LINES_FOR_SIGNATURES = 400;
const MAX_SIGNATURE_FILES = 12;
const MAX_SIGNATURES_PER_FILE = 12;
const STATUS_ENTRY_RE = /^\s*(?:\?\?|[MADRCU?!]{1,2})\s+(.+)$/;
const SOURCE_CODE_EXT_RE = /\.(?:[cm]?[jt]sx?|py|go|rs|php|java|kt|cs|dart|swift)$/i;
const PUBLIC_SIG_RE = /^\s*(?:export\s+(?:async\s+)?(?:function|class|const|interface|type)\s+[A-Za-z0-9_$]+[^\n{;]*|(?:async\s+)?def\s+[A-Za-z0-9_]+\s*\([^)]*\)|class\s+[A-Za-z0-9_]+[^\n{:]*|func\s+[A-Za-z0-9_]+\s*\([^)]*\)|pub\s+(?:async\s+)?fn\s+[A-Za-z0-9_]+)/gm;

function resolveGitCommonOrLocalDir(repoRoot) {
  const dotGit = path.join(repoRoot, '.git');
  if (!fs.existsSync(dotGit)) return null;
  try {
    if (fs.statSync(dotGit).isDirectory()) return dotGit;
    const match = fs.readFileSync(dotGit, 'utf8').match(/^gitdir:\s*(.+)$/im);
    return match ? path.resolve(repoRoot, match[1].trim()) : null;
  } catch {
    return null;
  }
}

function readCurrentHeadSha(repoRoot) {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
    }).trim();
  } catch {
    return 'UNBORN';
  }
}

function formatMutationSurvivorsSection(repoRoot) {
  const gitDir = resolveGitCommonOrLocalDir(repoRoot);
  if (!gitDir) return '';
  const reportPath = path.join(gitDir, 'aegis-mutation-report.json');
  if (!fs.existsSync(reportPath)) return '';
  try {
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    if (report?.headSha !== readCurrentHeadSha(repoRoot)) return '';
    const survivors = Array.isArray(report?.survivors) ? report.survivors : [];
    if (survivors.length === 0) return '';
    const lines = [
      `### 🧬 Mutantes Sobreviventes para Avaliação Semântica (Score: ${report.scorePct}% — ${report.killed}/${report.total} mortos)`,
    ];
    for (const item of survivors) {
      lines.push(`- ⚠️ \`${item.file}:${item.line}\` — mutação \`${item.original}\` → \`${item.mutated}\` sobreviveu em \`${item.testFile}\`. Julgue se representa lacuna real de borda ou mutante equivalente.`);
    }
    return lines.join('\n');
  } catch {
    return '';
  }
}

function extractTouchedSourceFiles(statusContent) {
  const files = [];
  for (const raw of String(statusContent ?? '').split(/\r?\n/)) {
    const match = STATUS_ENTRY_RE.exec(raw);
    if (!match) continue;
    const cleaned = match[1].trim().replace(/^"+|"+$/g, '').replace(/\\/g, '/');
    const rel = cleaned.includes(' -> ') ? cleaned.split(' -> ').pop()?.trim() ?? '' : cleaned;
    if (rel && SOURCE_CODE_EXT_RE.test(rel)) files.push(rel);
  }
  return files.slice(0, MAX_SIGNATURE_FILES);
}

function extractFilePublicSignatures(absPath) {
  if (!fs.existsSync(absPath)) return [];
  try {
    const content = fs.readFileSync(absPath, 'utf8');
    const matches = content.match(PUBLIC_SIG_RE) ?? [];
    return matches.slice(0, MAX_SIGNATURES_PER_FILE).map((sig) => sig.trim().replace(/\s+/g, ' '));
  } catch {
    return [];
  }
}

function buildCompressedSignatureIndex({ repoRoot, statusContent, diffContent, minDiffLines = DEFAULT_MIN_DIFF_LINES_FOR_SIGNATURES }) {
  const diffLinesCount = String(diffContent ?? '').split(/\r?\n/).length;
  if (diffLinesCount < minDiffLines) return '';
  const touchedFiles = extractTouchedSourceFiles(statusContent);
  const blocks = [];
  for (const relFile of touchedFiles) {
    const sigs = extractFilePublicSignatures(path.join(repoRoot, relFile));
    if (sigs.length > 0) blocks.push(`- \`${relFile}\`: ${sigs.map((s) => `\`${s}\``).join(' | ')}`);
  }
  if (blocks.length === 0) return '';
  return ['### 🗺️ Índice Comprimido de Assinaturas Públicas (Diff Extenso)', ...blocks].join('\n');
}

/**
 * Consolida sinais de integridade de testes (`BDD-ID`), mutantes sobreviventes e índice de assinaturas para o `review.mjs`.
 * @param {{ root: string; statusContent: string; diffContent: string; planContent?: string; minDiffLinesForSignatures?: number }} options
 */
export function buildReviewContextSignalsSection(options) {
  const testReport = analyzeTestDiffIntegrity({
    repoRoot: options.root,
    diffText: options.diffContent,
    planText: options.planContent ?? '',
  });
  const testSection = formatTestIntegrityDossierSection(testReport);
  const mutationSection = formatMutationSurvivorsSection(options.root);
  const sigSection = buildCompressedSignatureIndex({
    repoRoot: options.root,
    statusContent: options.statusContent,
    diffContent: options.diffContent,
    minDiffLines: options.minDiffLinesForSignatures,
  });
  return [testSection, mutationSection, sigSection].filter(Boolean).join('\n\n');
}
