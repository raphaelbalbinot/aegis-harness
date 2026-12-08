#!/usr/bin/env node
// @ts-check
/**
 * scripts/hallmark-ui-sensor.mjs — Sensor Reativo de Conformidade Estética Hallmark (GF-06/GF-07a)
 *
 * Inspeciona apenas arquivos UI recém-adicionados ou não rastreados (`A` ou `??` no `git status`),
 * respeitando sistemas de design já travados (`DESIGN.md`/`design.md`) e CSS utilitário puro Tailwind.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SLOPLINT_TIMEOUT_MS = 15000;
const STATUS_PREFIX_LEN = 2;
const PATH_START_OFFSET = 3;

const UI_FILE_RE = /\.(?:css|scss|html|tsx|jsx|vue|svelte)$/i;
const STAMP_TARGET_RE = /\.(?:css|html)$/i;
const TEST_UI_RE = /(?:^|\/)(?:tests?\/|__tests__\/|e2e\/)|(?:\.(?:test|spec|stories)\.[^/]+)$/i;
const EXCLUDED_UI_DIR_RE = /(?:^|\/)(?:node_modules|\.agents|\.agent|scratch|skills|dist|build|coverage|\.next)(?:\/|$)/i;
const CSS_HALLMARK_STAMP_RE = /\/\*\s*Hallmark\b/i;
const HTML_HALLMARK_STAMP_RE = /(?:\/\*|<!--)\s*Hallmark\b/i;
const TAILWIND_ONLY_LINE_RE =
  /^@(?:tailwind\s+[a-z-]+|import\s+['"]tailwindcss(?:\/[^'"]*)?['"]|source\s+['"][^'"]+['"]|plugin\s+['"][^'"]+['"]|config\s+['"][^'"]+['"])\s*;?$/i;
const SLOPLINT_FAIL_LINE_RE = /^\s*FAIL\b/;
const SLOPLINT_LINE_NUM_RE = /:(\d+)\b/;

const HALLMARK_STAMP_REMEDIATION =
  'Acione a skill /hallmark para desenhar/validar esta interface e inclua o carimbo /* Hallmark ... */ na primeira linha do CSS.';
const SLOPLINT_REMEDIATION =
  'Acione a skill /hallmark para corrigir os achados FAIL do sloplint.mjs antes de concluir a entrega.';

function hasLockedDesignSystem(repoRoot) {
  return fs.existsSync(path.join(repoRoot, 'DESIGN.md')) || fs.existsSync(path.join(repoRoot, 'design.md'));
}

function isEligibleUiRelPath(relPosix) {
  if (!relPosix || !UI_FILE_RE.test(relPosix)) return false;
  if (TEST_UI_RE.test(relPosix) || EXCLUDED_UI_DIR_RE.test(relPosix)) return false;
  return true;
}

function parsePorcelainStatusEntry(rawEntry) {
  if (rawEntry.length < PATH_START_OFFSET + 1) return null;
  const statusCode = rawEntry.slice(0, STATUS_PREFIX_LEN);
  const isUntracked = statusCode === '??';
  const isNewlyAdded = statusCode[0] === 'A' && statusCode[1] !== 'D';
  if (!isUntracked && !isNewlyAdded) return null;
  const rawPath = rawEntry.slice(PATH_START_OFFSET).trim().replace(/^"+|"+$/g, '');
  return rawPath.replace(/\\/g, '/');
}

function collectNewlyAddedUiFiles(repoRoot) {
  if (!fs.existsSync(path.join(repoRoot, '.git'))) return [];
  try {
    const out = execFileSync('git', ['status', '--porcelain', '-z', '-uall'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
    });
    const entries = out.split('\0').filter(Boolean);
    const added = [];
    for (const entry of entries) {
      const relPosix = parsePorcelainStatusEntry(entry);
      if (!relPosix || !isEligibleUiRelPath(relPosix)) continue;
      const absPath = path.join(repoRoot, relPosix);
      if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) added.push(relPosix);
    }
    return added;
  } catch {
    return [];
  }
}

function isPureUtilityCss(rawContent) {
  const withoutComments = rawContent.replace(/\/\*[\s\S]*?\*\//g, '').trim();
  if (!withoutComments) return true;
  const lines = withoutComments.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.every((line) => TAILWIND_ONLY_LINE_RE.test(line));
}

function hasHallmarkStamp(relPosix, rawContent) {
  if (relPosix.toLowerCase().endsWith('.css')) return CSS_HALLMARK_STAMP_RE.test(rawContent);
  return HTML_HALLMARK_STAMP_RE.test(rawContent);
}

function resolveSloplintScriptPath(repoRoot, explicitPath) {
  if (explicitPath && fs.existsSync(explicitPath)) return explicitPath;
  const candidates = [
    path.join(repoRoot, '.agents', 'skills', 'hallmark', 'scripts', 'sloplint.mjs'),
    path.join(repoRoot, '.agent', 'skills', 'hallmark', 'scripts', 'sloplint.mjs'),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

function executeSloplintOnFile(repoRoot, sloplintPath, absFile) {
  try {
    return execFileSync(process.execPath, [sloplintPath, absFile], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      timeout: SLOPLINT_TIMEOUT_MS,
    });
  } catch (err) {
    const errObj = /** @type {{ stdout?: string; stderr?: string }} */ (err ?? {});
    return `${String(errObj.stdout ?? '')}\n${String(errObj.stderr ?? '')}`;
  }
}

function parseSloplintFailures(relPosix, rawOutput) {
  const failLines = rawOutput
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => SLOPLINT_FAIL_LINE_RE.test(line));
  return failLines.map((failLine) => {
    const lineMatch = SLOPLINT_LINE_NUM_RE.exec(failLine);
    const lineNo = lineMatch ? Number.parseInt(lineMatch[1], 10) : 1;
    return {
      file: relPosix,
      line: lineNo,
      message: `Hallmark sloplint reprovou ${relPosix}: ${failLine}. → Como corrigir: ${SLOPLINT_REMEDIATION}`,
      remediation: SLOPLINT_REMEDIATION,
    };
  });
}

function inspectSingleUiFile({ repoRoot, relPosix, hasPreflight, sloplintPath }) {
  if (!STAMP_TARGET_RE.test(relPosix)) return [];
  const absFile = path.join(repoRoot, relPosix);
  const rawContent = fs.readFileSync(absFile, 'utf8');
  if (relPosix.toLowerCase().endsWith('.css') && isPureUtilityCss(rawContent)) return [];

  const fileViolations = [];
  if (!hasPreflight && !hasHallmarkStamp(relPosix, rawContent)) {
    fileViolations.push({
      file: relPosix,
      line: 1,
      message: `Novo arquivo UI sem carimbo Hallmark (${relPosix}). → Como corrigir: ${HALLMARK_STAMP_REMEDIATION}`,
      remediation: HALLMARK_STAMP_REMEDIATION,
    });
  }
  if (sloplintPath) {
    const sloplintOut = executeSloplintOnFile(repoRoot, sloplintPath, absFile);
    fileViolations.push(...parseSloplintFailures(relPosix, sloplintOut));
  }
  return fileViolations;
}

/**
 * Executa o sensor reativo Hallmark exclusivamente sobre novos arquivos UI adicionados no repositório.
 * Exemplo: const result = checkHallmarkUiCompliance(process.cwd());
 *
 * @param {string} repoRoot Raiz do repositório Git alvo
 * @param {{ sloplintPath?: string; newFiles?: string[] }} [options] Opções de injeção para testes
 */
export function checkHallmarkUiCompliance(repoRoot, options = {}) {
  const resolvedRoot = path.resolve(repoRoot);
  if (hasLockedDesignSystem(resolvedRoot)) {
    return { ok: true, skipped: true, violations: [], warnings: [], checkedFiles: [] };
  }
  const addedUiFiles = Array.isArray(options.newFiles)
    ? options.newFiles.map((f) => f.replace(/\\/g, '/')).filter(isEligibleUiRelPath)
    : collectNewlyAddedUiFiles(resolvedRoot);
  if (addedUiFiles.length === 0) {
    return { ok: true, skipped: true, violations: [], warnings: [], checkedFiles: [] };
  }

  const hasPreflight = fs.existsSync(path.join(resolvedRoot, '.hallmark', 'preflight.json'));
  const sloplintPath = resolveSloplintScriptPath(resolvedRoot, options.sloplintPath);
  const violations = addedUiFiles.flatMap((relPosix) =>
    inspectSingleUiFile({ repoRoot: resolvedRoot, relPosix, hasPreflight, sloplintPath })
  );
  return { ok: violations.length === 0, skipped: false, violations, warnings: [], checkedFiles: addedUiFiles };
}
