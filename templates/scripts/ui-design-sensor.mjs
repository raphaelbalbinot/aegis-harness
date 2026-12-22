#!/usr/bin/env node
// @ts-check
/**
 * scripts/ui-design-sensor.mjs — Micro-Linter Determinístico de UI (GF-03/GF-04)
 *
 * Inspeciona apenas arquivos UI recém-adicionados ou não rastreados (`A` ou `??` no `git status`),
 * respeitando sistemas de design já travados (`DESIGN.md`/`design.md`) e CSS utilitário puro Tailwind.
 * Aplica regras determinísticas de acessibilidade, movimento e layout sem depender de carimbos ou linters externos.
 */

import fs from 'node:fs';
import path from 'node:path';
import { listPorcelainEntries } from './aegis-runtime-core.mjs';

const UI_FILE_RE = /\.(?:css|scss|html|tsx|jsx|vue|svelte)$/i;
const CSS_FILE_RE = /\.(?:css|scss)$/i;
const STYLE_TAG_FILE_RE = /\.(?:html|vue|svelte)$/i;
const TEST_UI_RE = /(?:^|\/)(?:tests?\/|__tests__\/|e2e\/)|(?:\.(?:test|spec|stories)\.[^/]+)$/i;
const EXCLUDED_UI_DIR_RE = /(?:^|\/)(?:node_modules|\.agents|\.agent|scratch|skills|dist|build|coverage|\.next)(?:\/|$)/i;
const TAILWIND_ONLY_LINE_RE =
  /^@(?:tailwind\s+[a-z-]+|import\s+['"]tailwindcss(?:\/[^'"]*)?['"]|source\s+['"][^'"]+['"]|plugin\s+['"][^'"]+['"]|config\s+['"][^'"]+['"])\s*;?$/i;

const STYLE_BLOCK_RE = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
const TRANSITION_ALL_RE = /\btransition\s*:\s*all\b/gi;
const WIDTH_100VW_RE = /\b100vw\b/gi;
const MOTION_DECL_RE = /(?:@keyframes\b|\b(?:animation|transition)(?:-[a-z-]+)?\s*:)/i;
const REDUCED_MOTION_RE = /prefers-reduced-motion/i;
const FOCUS_TRIGGER_RE = /(?:outline\s*:\s*(?:none|0)\b|:(?:hover|focus)\b)/i;
const FOCUS_VISIBLE_RE = /:focus-visible\b/i;

const REMEDIATIONS = Object.freeze({
  transitionAll:
    'Substitua `transition: all` por propriedades explícitas (ex.: `transition: transform 200ms ease, opacity 200ms ease`) conforme `gemini-frontend-design`.',
  width100vw:
    'Substitua `100vw` por `100%` (ou use `overflow-x: clip`) para evitar overflow horizontal em barras de rolagem, conforme `gemini-frontend-design`.',
  reducedMotion:
    'Adicione `@media (prefers-reduced-motion: reduce) { ... }` ao declarar animações, transições ou `@keyframes`, conforme `gemini-frontend-design`.',
  focusVisible:
    'Adicione estilos `:focus-visible` acessíveis ao usar `:hover`/`:focus` ou remover `outline`, conforme `gemini-frontend-design`.',
});

function hasLockedDesignSystem(repoRoot) {
  return fs.existsSync(path.join(repoRoot, 'DESIGN.md')) || fs.existsSync(path.join(repoRoot, 'design.md'));
}

function isEligibleUiRelPath(relPosix) {
  if (!relPosix || !UI_FILE_RE.test(relPosix)) return false;
  if (TEST_UI_RE.test(relPosix) || EXCLUDED_UI_DIR_RE.test(relPosix)) return false;
  return true;
}

function isNewlyAddedStatus(statusXY) {
  return statusXY === '??' || (statusXY[0] === 'A' && statusXY[1] !== 'D');
}

function collectNewlyAddedUiFiles(repoRoot) {
  if (!fs.existsSync(path.join(repoRoot, '.git'))) return [];
  const added = [];
  for (const entry of listPorcelainEntries(repoRoot)) {
    if (!isNewlyAddedStatus(entry.statusXY) || !isEligibleUiRelPath(entry.path)) continue;
    const absPath = path.join(repoRoot, entry.path);
    if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) added.push(entry.path);
  }
  return added;
}

function stripCssCommentsPreserveLines(rawCss) {
  return rawCss.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ''));
}

function isPureUtilityCss(rawContent) {
  const withoutComments = stripCssCommentsPreserveLines(rawContent).trim();
  if (!withoutComments) return true;
  const lines = withoutComments.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.every((line) => TAILWIND_ONLY_LINE_RE.test(line));
}

function countLineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function extractCssSegments(relPosix, rawContent) {
  if (CSS_FILE_RE.test(relPosix)) {
    if (relPosix.toLowerCase().endsWith('.css') && isPureUtilityCss(rawContent)) return [];
    return [{ css: stripCssCommentsPreserveLines(rawContent), baseLine: 1 }];
  }
  if (!STYLE_TAG_FILE_RE.test(relPosix)) return [];

  const segments = [];
  STYLE_BLOCK_RE.lastIndex = 0;
  let match = STYLE_BLOCK_RE.exec(rawContent);
  while (match !== null) {
    const openTagEnd = match.index + match[0].indexOf('>') + 1;
    const baseLine = countLineNumberAt(rawContent, openTagEnd);
    segments.push({ css: stripCssCommentsPreserveLines(match[1] ?? ''), baseLine });
    match = STYLE_BLOCK_RE.exec(rawContent);
  }
  return segments;
}

function collectPatternViolations({ relPosix, segment, regex, ruleLabel, remediation }) {
  const violations = [];
  const matcher = new RegExp(regex.source, regex.flags);
  let match = matcher.exec(segment.css);
  while (match !== null) {
    const line = segment.baseLine + countLineNumberAt(segment.css, match.index) - 1;
    violations.push({
      file: relPosix,
      line,
      message: `${ruleLabel} em ${relPosix}:${line}. → Como corrigir: ${remediation}`,
      remediation,
    });
    match = matcher.exec(segment.css);
  }
  return violations;
}

function inspectCssSegment(relPosix, segment) {
  return [
    ...collectPatternViolations({
      relPosix,
      segment,
      regex: TRANSITION_ALL_RE,
      ruleLabel: 'Proibido `transition: all`',
      remediation: REMEDIATIONS.transitionAll,
    }),
    ...collectPatternViolations({
      relPosix,
      segment,
      regex: WIDTH_100VW_RE,
      ruleLabel: 'Proibido `100vw`',
      remediation: REMEDIATIONS.width100vw,
    }),
  ];
}

function inspectSingleUiFile(repoRoot, relPosix) {
  const absFile = path.join(repoRoot, relPosix);
  const rawContent = fs.readFileSync(absFile, 'utf8');
  const segments = extractCssSegments(relPosix, rawContent);
  if (segments.length === 0) return [];

  const violations = segments.flatMap((segment) => inspectCssSegment(relPosix, segment));
  const combinedCss = segments.map((s) => s.css).join('\n');
  const firstLine = segments[0].baseLine;

  if (MOTION_DECL_RE.test(combinedCss) && !REDUCED_MOTION_RE.test(combinedCss)) {
    violations.push({
      file: relPosix,
      line: firstLine,
      message: `Animação/transição sem \`prefers-reduced-motion\` em ${relPosix}. → Como corrigir: ${REMEDIATIONS.reducedMotion}`,
      remediation: REMEDIATIONS.reducedMotion,
    });
  }

  if (FOCUS_TRIGGER_RE.test(combinedCss) && !FOCUS_VISIBLE_RE.test(combinedCss)) {
    violations.push({
      file: relPosix,
      line: firstLine,
      message: `Estilos interativos ou remoção de outline sem \`:focus-visible\` em ${relPosix}. → Como corrigir: ${REMEDIATIONS.focusVisible}`,
      remediation: REMEDIATIONS.focusVisible,
    });
  }

  return violations;
}

/**
 * Executa o micro-linter determinístico de UI exclusivamente sobre novos arquivos UI adicionados no repositório.
 * Exemplo: const result = checkUiDesignCompliance(process.cwd());
 *
 * @param {string} repoRoot Raiz do repositório Git alvo
 * @param {{ newFiles?: string[] }} [options] Opções de injeção para testes
 */
export function checkUiDesignCompliance(repoRoot, options = {}) {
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

  const violations = addedUiFiles.flatMap((relPosix) => inspectSingleUiFile(resolvedRoot, relPosix));
  return { ok: violations.length === 0, skipped: false, violations, warnings: [], checkedFiles: addedUiFiles };
}
