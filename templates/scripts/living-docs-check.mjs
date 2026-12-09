#!/usr/bin/env node
// @ts-check
/**
 * templates/scripts/living-docs-check.mjs — Governança Determinística da Tríade Viva & Doc-Gardening 0-Token
 *
 * 1. Bloqueia apêndices cronológicos/incrementais ("tripona") em docs/{PRD,ARCHITECTURE,DIRETRIZES_DOMINIO}.md.
 * 2. Doc-Gardening Síncrono: valida links relativos Markdown no Acervo Documental (bloqueia links quebrados
 *    em documentos tocados no diff; avisa consultivamente sobre passivos em documentos intocados).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const LIVING_DOC_PATHS = ['docs/PRD.md', 'docs/ARCHITECTURE.md', 'docs/DIRETRIZES_DOMINIO.md'];
const LIVING_DOC_SET = new Set(LIVING_DOC_PATHS);
const README_DOC_RE = /^README.*\.md$/i;

const BYTES_PER_KB = 1024;
const MAX_ADVISORY_DOC_BYTES = 25 * BYTES_PER_KB;
const MAX_ADVISORY_DOC_LINES = 400;
const MIN_PROD_FILES_FOR_STALE_WARN = 2;
const STATUS_LINE_RE = /^\s*(\?\?|[MADRCU?!]{1,2})\s+(.+)$/;
const MD_LINK_RE = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const SKIP_SCHEME_RE = /^(?:https?:|mailto:|mdc:|conversation:|data:|javascript:|tel:|file:)/i;

const APPEND_HEADING_PATTERNS = [
  /^#{2,3}\s+(?:Atualiza[cç][aã]o|Atualiza[cç][oõ]es|Changelog)\b/i,
  /^#{2,3}\s+Hist[oó]rico\s+(?:de\s+)?(?:Mudan[cç]as|Altera[cç][oõ]es|Vers[oõ]es|Atualiza[cç][oõ]es)\b/i,
  /^#{2,3}\s+Update\s+(?:\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4}|#\d+|v\d|[-–—:])/i,
  /^#{2,3}\s+(?:Fix|Hotfix|Issue|PR)\s*#\d+\b/i,
  /^#{2,3}\s+(?:\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})\b/,
];
const ADVISORY_HEADING_PATTERN = /^#{2,3}\s+(?:Fase|Sprint)\s+\d+\b/i;
const DIAGRAM_FILE_EXT_RE = /\.(?:md|mmd|html|excalidraw)$/i;
const DIAGRAM_SOURCES_RE = /<!--\s*aegis-diagram-sources:\s*([^>]+?)\s*-->/gi;
const WINDOWS_DRIVE_PREFIX_RE = /^[A-Za-z]:/;

const HARNESS_META_RE = /^(?:(?:\.agents?|\.claude|\.cursor|\.opencode|\.kiro|\.github|docs|rules|scratch|workspace|tests)\/|AGENTS\.md$|CLAUDE\.md$|README[^/]*\.md$|CHANGELOG\.md$|\.gitignore$|harness\.config\.json$)/i;

function isAppendOnlyHeading(line) {
  return APPEND_HEADING_PATTERNS.some((rx) => rx.test(line));
}

function scanDocForAppendHeadings(relPath, content) {
  const violations = [];
  const warnings = [];
  const lines = content.split(/\r?\n/);
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (ADVISORY_HEADING_PATTERN.test(trimmed)) {
      warnings.push(`Cabeçalho temporal "${trimmed}" em ${relPath}:${i + 1} — sugestão consultiva: avalie consolidar in-place.`);
      continue;
    }
    if (!isAppendOnlyHeading(trimmed)) continue;
    const remediation = `Edite a seção correspondente de ${relPath} in-place mantendo apenas o estado atual e remova o cabeçalho cronológico.`;
    violations.push({
      file: relPath,
      line: i + 1,
      heading: trimmed,
      reason: `Cabeçalho cronológico/incremental detectado (Anti-Tripona). → Como corrigir: ${remediation}`,
      remediation,
    });
  }
  return { violations, warnings, lineCount: lines.length };
}

function buildSizeWarning(relPath, byteSize, lineCount) {
  if (byteSize <= MAX_ADVISORY_DOC_BYTES && lineCount <= MAX_ADVISORY_DOC_LINES) return null;
  const kb = (byteSize / BYTES_PER_KB).toFixed(1);
  return `${relPath} está extenso (${kb} KB, ${lineCount} linhas) — sugestão consultiva: consolide seções e remova trechos obsoletos.`;
}

function extractStatusEntries(statusContent) {
  const entries = [];
  for (const raw of String(statusContent ?? '').split(/\r?\n/)) {
    const match = STATUS_LINE_RE.exec(raw);
    if (!match) continue;
    const code = match[1];
    const rel = match[2].trim().replace(/^"+|"+$/g, '').replace(/\\/g, '/');
    const relPath = rel.includes(' -> ') ? rel.split(' -> ').pop()?.trim() ?? '' : rel;
    if (relPath) entries.push({ code, relPath });
  }
  return entries;
}

function resolveGitTouchedSet(repoRoot, explicitTouched) {
  if (Array.isArray(explicitTouched)) {
    return new Set(explicitTouched.map((f) => f.replace(/\\/g, '/')));
  }
  if (!fs.existsSync(path.join(repoRoot, '.git'))) return new Set();
  try {
    const out = execFileSync('git', ['status', '--porcelain'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
    });
    return new Set(extractStatusEntries(out).map((e) => e.relPath));
  } catch {
    return new Set();
  }
}

function matchesGitignoreRule(relTarget, rawRule) {
  const normRule = rawRule.replace(/^\.\//, '').replace(/^\/+/, '').replace(/\/+$/, '');
  if (!normRule) return false;
  return relTarget === normRule || relTarget.startsWith(`${normRule}/`);
}

function isPathGitIgnored(repoRoot, relTarget) {
  const cleanRel = relTarget.replace(/\\/g, '/').replace(/^\.\//, '');
  if (fs.existsSync(path.join(repoRoot, '.git'))) {
    try {
      execFileSync('git', ['check-ignore', '-q', '--', cleanRel], { cwd: repoRoot, stdio: 'ignore', shell: false });
      return true;
    } catch {
      return false;
    }
  }
  const gitignorePath = path.join(repoRoot, '.gitignore');
  if (!fs.existsSync(gitignorePath)) return false;
  const rules = fs.readFileSync(gitignorePath, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#') && !line.startsWith('!'));
  return rules.some((rule) => matchesGitignoreRule(cleanRel, rule));
}

function resolveCandidateLinkTarget(repoRoot, docRelPath, rawTarget) {
  const cleaned = rawTarget.replace(/^<|>$/g, '').split(/[?#]/)[0].trim();
  if (!cleaned || rawTarget.startsWith('#') || SKIP_SCHEME_RE.test(rawTarget)) return null;
  if (cleaned.includes('{{') || cleaned.includes('<') || cleaned.includes('*')) return null;
  const baseDir = cleaned.startsWith('/') ? repoRoot : path.dirname(path.join(repoRoot, docRelPath));
  const resolvedAbs = path.resolve(baseDir, cleaned.replace(/^\/+/, ''));
  const normRoot = path.resolve(repoRoot);
  if (resolvedAbs !== normRoot && !resolvedAbs.startsWith(`${normRoot}${path.sep}`)) return null;
  const relTarget = path.relative(normRoot, resolvedAbs).replace(/\\/g, '/');
  return { resolvedAbs, relTarget };
}

function evaluateMarkdownLink({ repoRoot, docRelPath, docIsGitIgnored, rawLink, lineNum }) {
  const targetInfo = resolveCandidateLinkTarget(repoRoot, docRelPath, rawLink);
  if (!targetInfo) return null;
  if (isPathGitIgnored(repoRoot, targetInfo.relTarget)) {
    if (docIsGitIgnored) return null;
    const remediation = `Remova o link "${rawLink}" em ${docRelPath}:${lineNum} ou retire "${targetInfo.relTarget}" do .gitignore para evitar 404 no GitHub.`;
    const reason = `Link documental aponta para alvo gitignored (404 no GitHub): "${targetInfo.relTarget}" em ${docRelPath}:${lineNum}. → Como corrigir: ${remediation}`;
    return { file: docRelPath, line: lineNum, heading: rawLink, reason, remediation };
  }
  if (fs.existsSync(targetInfo.resolvedAbs)) return null;
  const remediation = `Atualize o link "${rawLink}" em ${docRelPath}:${lineNum} para um caminho existente ou remova a referência órfã.`;
  const reason = `Link documental quebrado para "${targetInfo.relTarget}" em ${docRelPath}:${lineNum}. → Como corrigir: ${remediation}`;
  return { file: docRelPath, line: lineNum, heading: rawLink, reason, remediation };
}

function scanMarkdownLinksInDoc({ repoRoot, docRelPath, content, isTouched }) {
  const violations = [];
  const warnings = [];
  const docIsGitIgnored = isPathGitIgnored(repoRoot, docRelPath);
  const lines = content.split(/\r?\n/);
  let inFence = false;
  for (let idx = 0; idx < lines.length; idx += 1) {
    const rawLine = lines[idx];
    if (rawLine.trim().startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const withoutInlineCode = rawLine.replace(/`[^`]*`/g, '');
    for (const match of withoutInlineCode.matchAll(MD_LINK_RE)) {
      const finding = evaluateMarkdownLink({ repoRoot, docRelPath, docIsGitIgnored, rawLink: match[1], lineNum: idx + 1 });
      if (!finding) continue;
      if (isTouched) violations.push(finding);
      else warnings.push(finding.reason);
    }
  }
  return { violations, warnings };
}

function walkDiagramFiles(absDir, repoRoot, acc = []) {
  if (!fs.existsSync(absDir)) return acc;
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const fullPath = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      walkDiagramFiles(fullPath, repoRoot, acc);
    } else if (entry.isFile() && DIAGRAM_FILE_EXT_RE.test(entry.name)) {
      acc.push(path.relative(repoRoot, fullPath).replace(/\\/g, '/'));
    }
  }
  return acc;
}

function collectDiagramCandidateFiles(repoRoot) {
  const candidates = [];
  if (fs.existsSync(path.join(repoRoot, 'docs', 'ARCHITECTURE.md'))) {
    candidates.push('docs/ARCHITECTURE.md');
  }
  walkDiagramFiles(path.join(repoRoot, 'docs', 'diagrams'), repoRoot, candidates);
  return candidates;
}

function parseSafeDiagramSourceToken(repoRoot, rawToken) {
  const clean = rawToken.trim().replace(/^['"`]|['"`]$/g, '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!clean || clean.startsWith('/') || WINDOWS_DRIVE_PREFIX_RE.test(clean) || clean.includes('..')) {
    return null;
  }
  const normRoot = path.resolve(repoRoot);
  const resolvedAbs = path.resolve(normRoot, clean);
  if (resolvedAbs !== normRoot && !resolvedAbs.startsWith(`${normRoot}${path.sep}`)) return null;
  return clean.replace(/\/+$/, '');
}

function extractDeclaredDiagramSources(repoRoot, content) {
  const sources = new Set();
  for (const match of content.matchAll(DIAGRAM_SOURCES_RE)) {
    for (const token of match[1].split(',')) {
      const safe = parseSafeDiagramSourceToken(repoRoot, token);
      if (safe) sources.add(safe);
    }
  }
  return Array.from(sources);
}

function findMatchedTouchedFiles(touchedFiles, sources) {
  const matchedFiles = [];
  for (const touched of touchedFiles) {
    const norm = touched.replace(/\\/g, '/').replace(/^\.\//, '');
    if (sources.some((src) => norm === src || norm.startsWith(`${src}/`))) {
      matchedFiles.push(norm);
    }
  }
  return matchedFiles;
}

/**
 * Sensor 0-token que detecta diagramas (`docs/ARCHITECTURE.md` e `docs/diagrams/*`) potencialmente desatualizados
 * com base na anotação `<!-- aegis-diagram-sources: path1/, path2/ -->` (BDD-06, BDD-06b).
 * @param {string} repoRoot
 * @param {{ touchedFiles?: string[] }} [options]
 */
export function checkDiagramSourcesStaleness(repoRoot, options = {}) {
  const touchedSet = resolveGitTouchedSet(repoRoot, options.touchedFiles);
  const touchedFiles = Array.from(touchedSet);
  const warnings = [];
  const staleDiagrams = [];
  if (touchedFiles.length === 0) return { ok: true, warnings, staleDiagrams };

  for (const diagramRel of collectDiagramCandidateFiles(repoRoot)) {
    if (touchedSet.has(diagramRel)) continue;
    const content = fs.readFileSync(path.join(repoRoot, diagramRel), 'utf8');
    const sources = extractDeclaredDiagramSources(repoRoot, content);
    if (sources.length === 0) continue;
    const matchedFiles = findMatchedTouchedFiles(touchedFiles, sources);
    if (matchedFiles.length === 0) continue;
    staleDiagrams.push({ diagram: diagramRel, sources, matchedFiles });
    warnings.push(
      `DIAGRAM_STALE: \`${diagramRel}\` declara fontes [${sources.join(', ')}], mas arquivos alterados (${matchedFiles.join(', ')}) não atualizaram o diagrama.`
    );
  }
  return { ok: true, warnings, staleDiagrams };
}

function auditSingleLivingDoc({ repoRoot, relPath, touchedSet, checkedFiles, violations, warnings }) {
  const absPath = path.join(repoRoot, relPath);
  if (!fs.existsSync(absPath)) return;
  checkedFiles.push(relPath);
  const content = fs.readFileSync(absPath, 'utf8');
  const { violations: appendViolations, warnings: appendWarnings, lineCount } = scanDocForAppendHeadings(relPath, content);
  violations.push(...appendViolations);
  warnings.push(...appendWarnings);
  const linkRes = scanMarkdownLinksInDoc({ repoRoot, docRelPath: relPath, content, isTouched: touchedSet.has(relPath) });
  violations.push(...linkRes.violations);
  warnings.push(...linkRes.warnings);
  const warn = buildSizeWarning(relPath, Buffer.byteLength(content, 'utf8'), lineCount);
  if (warn) warnings.push(warn);
}

function collectExtraAcervoDocs(repoRoot) {
  const docs = [];
  if (fs.existsSync(repoRoot)) {
    for (const entry of fs.readdirSync(repoRoot, { withFileTypes: true })) {
      if (entry.isFile() && README_DOC_RE.test(entry.name)) docs.push(entry.name);
    }
  }
  const docsDir = path.join(repoRoot, 'docs');
  if (fs.existsSync(docsDir) && fs.statSync(docsDir).isDirectory()) {
    for (const entry of fs.readdirSync(docsDir, { withFileTypes: true })) {
      const rel = `docs/${entry.name}`;
      if (entry.isFile() && entry.name.endsWith('.md') && !LIVING_DOC_SET.has(rel)) docs.push(rel);
    }
  }
  return docs.sort();
}

/**
 * Audita a Tríade Viva contra append cronológico (bloqueante), Doc-Gardening 0-token de links Markdown e staleness de diagramas.
 * @param {string} repoRoot
 * @param {{ touchedFiles?: string[] }} [options]
 */
export function checkLivingDocsHealth(repoRoot, options = {}) {
  const checkedFiles = [];
  const violations = [];
  const warnings = [];
  const touchedSet = resolveGitTouchedSet(repoRoot, options.touchedFiles);

  for (const relPath of LIVING_DOC_PATHS) {
    auditSingleLivingDoc({ repoRoot, relPath, touchedSet, checkedFiles, violations, warnings });
  }
  for (const extraRel of collectExtraAcervoDocs(repoRoot)) {
    const absExtra = path.join(repoRoot, extraRel);
    if (!fs.existsSync(absExtra)) continue;
    const linkRes = scanMarkdownLinksInDoc({
      repoRoot,
      docRelPath: extraRel,
      content: fs.readFileSync(absExtra, 'utf8'),
      isTouched: touchedSet.has(extraRel),
    });
    violations.push(...linkRes.violations);
    warnings.push(...linkRes.warnings);
  }
  const diagramCheck = checkDiagramSourcesStaleness(repoRoot, { touchedFiles: Array.from(touchedSet) });
  warnings.push(...diagramCheck.warnings);
  const skipped = checkedFiles.length === 0 && violations.length === 0 && warnings.length === 0;
  return { ok: violations.length === 0, skipped, checkedFiles, violations, warnings, diagramStaleWarnings: diagramCheck.warnings };
}

function isStructuralChangeCode(code) {
  return code === '??' || code.includes('A') || code.includes('D');
}

/**
 * Monta seção de cobrança documental (Anti-Tripona, Links & Stale Docs) para o dossiê do 2º Auditor Goldfish.
 * @param {string} repoRoot
 * @param {string} statusContent
 */
export function buildLivingDocsAuditSection(repoRoot, statusContent) {
  const entries = extractStatusEntries(statusContent);
  const health = checkLivingDocsHealth(repoRoot, { touchedFiles: entries.map((e) => e.relPath) });
  if (health.skipped) return '';
  const livingTouched = entries.some((item) => LIVING_DOC_PATHS.includes(item.relPath));
  const prodEntries = entries.filter((item) => !HARNESS_META_RE.test(item.relPath));
  const hasStructuralProd = prodEntries.some((item) => isStructuralChangeCode(item.code));
  const staleWarning = !livingTouched && (prodEntries.length >= MIN_PROD_FILES_FOR_STALE_WARN || hasStructuralProd);
  if (health.ok && health.warnings.length === 0 && !staleWarning) return '';

  const lines = ['## 📚 Auditoria da Tríade Viva & Doc-Gardening (Estado Atual In-Place)'];
  for (const v of health.violations) {
    lines.push(`- ❌ **[DOC_VIOLATION]** \`${v.file}:${v.line}\` — \`${v.heading}\` (${v.reason})`);
  }
  if (staleWarning) {
    lines.push(`- ⚠️ **Alerta de Sincronia da Tríade Viva (Anti-Drift):** ${prodEntries.length} arquivo(s) de produção alterado(s)/criado(s) sem atualização em \`docs/{PRD,ARCHITECTURE,DIRETRIZES_DOMINIO}.md\`. Verifique se houve mudança funcional, arquitetural ou de domínio que exija atualização in-place.`);
  }
  for (const w of health.warnings) {
    lines.push(`- ℹ️ **Sugestão Consultiva / Passivo Documental:** ${w}`);
  }
  return lines.join('\n');
}
