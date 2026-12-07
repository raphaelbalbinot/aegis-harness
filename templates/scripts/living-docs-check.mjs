#!/usr/bin/env node
/**
 * templates/scripts/living-docs-check.mjs — Governança Determinística da Tríade Viva (Estado Atual In-Place)
 *
 * Detecta apêndices cronológicos/incrementais ("tripona") em docs/{PRD,ARCHITECTURE,DIRETRIZES_DOMINIO}.md,
 * emite avisos consultivos de tamanho e sinaliza possível drift documental para o 2º Auditor Goldfish.
 */
import fs from 'node:fs';
import path from 'node:path';

const LIVING_DOC_PATHS = [
  'docs/PRD.md',
  'docs/ARCHITECTURE.md',
  'docs/DIRETRIZES_DOMINIO.md',
];

const BYTES_PER_KB = 1024;
const MAX_ADVISORY_DOC_BYTES = 25 * BYTES_PER_KB;
const MAX_ADVISORY_DOC_LINES = 400;
const MIN_PROD_FILES_FOR_STALE_WARN = 2;
const STATUS_LINE_RE = /^\s*(\?\?|[MADRCU?!]{1,2})\s+(.+)$/;

const APPEND_HEADING_PATTERNS = [
  /^#{2,3}\s+(?:Atualiza[cç][aã]o|Atualiza[cç][oõ]es|Changelog|Fase\s+\d+|Sprint\s+\d+)\b/i,
  /^#{2,3}\s+Hist[oó]rico\s+(?:de\s+)?(?:Mudan[cç]as|Altera[cç][oõ]es|Vers[oõ]es|Atualiza[cç][oõ]es)\b/i,
  /^#{2,3}\s+Update\s+(?:\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4}|#\d+|v\d|[-–—:])/i,
  /^#{2,3}\s+(?:Fix|Hotfix|Issue|PR)\s*#\d+\b/i,
  /^#{2,3}\s+(?:\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})\b/,
];

const HARNESS_META_RE = /^(?:(?:\.agents?|\.claude|\.cursor|\.opencode|\.kiro|\.github|docs|rules|scratch|workspace|tests)\/|AGENTS\.md$|CLAUDE\.md$|README[^/]*\.md$|CHANGELOG\.md$|\.gitignore$|harness\.config\.json$)/i;

function isAppendOnlyHeading(line) {
  return APPEND_HEADING_PATTERNS.some((rx) => rx.test(line));
}

function scanDocForAppendHeadings(relPath, content) {
  const violations = [];
  const lines = content.split(/\r?\n/);
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !isAppendOnlyHeading(trimmed)) continue;
    violations.push({
      file: relPath,
      line: i + 1,
      heading: trimmed,
      reason: 'Cabeçalho cronológico/incremental detectado (Anti-Tripona): edite a seção correspondente in-place e remova o trecho obsoleto.',
    });
  }
  return { violations, lineCount: lines.length };
}

function buildSizeWarning(relPath, byteSize, lineCount) {
  if (byteSize <= MAX_ADVISORY_DOC_BYTES && lineCount <= MAX_ADVISORY_DOC_LINES) return null;
  const kb = (byteSize / BYTES_PER_KB).toFixed(1);
  return `${relPath} está extenso (${kb} KB, ${lineCount} linhas) — sugestão consultiva: consolide seções e remova trechos obsoletos.`;
}

/**
 * Audita a Tríade Viva (`docs/{PRD,ARCHITECTURE,DIRETRIZES_DOMINIO}.md`) contra append cronológico (bloqueante)
 * e emite sugestões consultivas de consolidação por tamanho (não-bloqueante).
 * Exemplo: const res = checkLivingDocsHealth(process.cwd());
 * @param {string} repoRoot
 */
export function checkLivingDocsHealth(repoRoot) {
  const checkedFiles = [];
  const violations = [];
  const warnings = [];
  for (const relPath of LIVING_DOC_PATHS) {
    const absPath = path.join(repoRoot, relPath);
    if (!fs.existsSync(absPath)) continue;
    checkedFiles.push(relPath);
    const content = fs.readFileSync(absPath, 'utf8');
    const byteSize = Buffer.byteLength(content, 'utf8');
    const { violations: docViolations, lineCount } = scanDocForAppendHeadings(relPath, content);
    violations.push(...docViolations);
    const warn = buildSizeWarning(relPath, byteSize, lineCount);
    if (warn) warnings.push(warn);
  }
  if (checkedFiles.length === 0) {
    return { ok: true, skipped: true, checkedFiles, violations, warnings };
  }
  return { ok: violations.length === 0, skipped: false, checkedFiles, violations, warnings };
}

function extractStatusEntries(statusContent) {
  const entries = [];
  for (const raw of String(statusContent ?? '').split(/\r?\n/)) {
    const match = STATUS_LINE_RE.exec(raw);
    if (!match) continue;
    const code = match[1];
    const rel = match[2].trim().replace(/^"+|"+$/g, '').replace(/\\/g, '/');
    const relPath = rel.includes(' -> ') ? rel.split(' -> ').pop().trim() : rel;
    if (relPath) entries.push({ code, relPath });
  }
  return entries;
}

function isStructuralChangeCode(code) {
  return code === '??' || code.includes('A') || code.includes('D');
}

/**
 * Monta seção de cobrança documental (Anti-Tripona & Stale Docs) para o dossiê do 2º Auditor Goldfish.
 * Exemplo: const md = buildLivingDocsAuditSection(process.cwd(), statusOut);
 * @param {string} repoRoot
 * @param {string} statusContent
 */
export function buildLivingDocsAuditSection(repoRoot, statusContent) {
  const health = checkLivingDocsHealth(repoRoot);
  if (health.skipped) return '';
  const entries = extractStatusEntries(statusContent);
  const livingTouched = entries.some((item) => LIVING_DOC_PATHS.includes(item.relPath));
  const prodEntries = entries.filter((item) => !HARNESS_META_RE.test(item.relPath));
  const hasStructuralProd = prodEntries.some((item) => isStructuralChangeCode(item.code));
  const staleWarning = !livingTouched && (prodEntries.length >= MIN_PROD_FILES_FOR_STALE_WARN || hasStructuralProd);
  if (health.ok && health.warnings.length === 0 && !staleWarning) return '';

  const lines = ['## 📚 Auditoria da Tríade Viva (Estado Atual In-Place)'];
  for (const v of health.violations) {
    lines.push(`- ❌ **[ANTI-TRIPONA]** \`${v.file}:${v.line}\` — \`${v.heading}\` (${v.reason})`);
  }
  if (staleWarning) {
    lines.push(`- ⚠️ **Alerta de Sincronia da Tríade Viva (Anti-Drift):** ${prodEntries.length} arquivo(s) de produção alterado(s)/criado(s) sem atualização em \`docs/{PRD,ARCHITECTURE,DIRETRIZES_DOMINIO}.md\`. Verifique se houve mudança funcional, arquitetural ou de domínio que exija atualização in-place.`);
  }
  for (const w of health.warnings) {
    lines.push(`- ℹ️ **Sugestão Consultiva:** ${w}`);
  }
  return lines.join('\n');
}
