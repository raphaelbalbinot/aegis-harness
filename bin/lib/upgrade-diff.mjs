// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { writeTextResilient } from './skill-sync.mjs';

const HEADING_RE = /^(#{2,3})\s+(.+)$/;
const TOPIC_RE = /^(?:(?:#{2,3})\s+(.+)|(?:(?:\d+\.|[-*])\s+\*\*([^*]+)\*\*))/;
const CODE_FENCE_RE = /^\s*```/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MIN_WORD_LENGTH = 4;
const MIN_TOPIC_WORDS = 2;
const MIN_SHARED_WORDS = 2;
const STRONG_SHARED_WORDS = 3;
const MIN_OVERLAP_RATIO = 0.5;
const STOP_WORDS = new Set([
  'para', 'como', 'pelo', 'pela', 'entre', 'sobre', 'regra', 'regras',
  'projeto', 'modulo', 'arquivo', 'arquivos', 'sempre', 'nunca', 'antes', 'depois',
  'verify', 'review', 'plan', 'build', 'ship', 'define', 'gate', 'gates',
  'skill', 'skills', 'goldfish', 'fase', 'fases',
]);

function extractRuleTopics(content) {
  const topics = [];
  const lines = String(content ?? '').replace(/^\uFEFF/, '').split(/\r?\n/);
  let inCodeFence = false;
  for (const line of lines) {
    if (CODE_FENCE_RE.test(line)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;
    const match = TOPIC_RE.exec(line);
    const raw = (match?.[1] ?? match?.[2] ?? '').trim();
    if (!raw) continue;
    const wordSet = new Set(
      normalizeHeading(raw)
        .split(' ')
        .filter((w) => w.length >= MIN_WORD_LENGTH && !STOP_WORDS.has(w)),
    );
    if (wordSet.size >= MIN_TOPIC_WORDS) topics.push({ label: raw.replace(/:$/, ''), words: wordSet });
  }
  return topics;
}

function hasTopicOverlap(wordsA, wordsB) {
  const minSize = Math.min(wordsA.size, wordsB.size);
  if (minSize === 0) return false;
  let shared = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) shared++;
  }
  return shared >= STRONG_SHARED_WORDS || (shared >= MIN_SHARED_WORDS && shared / minSize >= MIN_OVERLAP_RATIO);
}

function findManagedTopicMatch(cTopic, managed) {
  for (const mFile of managed) {
    const hit = mFile.topics.find((mTopic) => hasTopicOverlap(cTopic.words, mTopic.words));
    if (hit) return { managedFile: mFile.name, managedTopic: hit.label };
  }
  return null;
}

/**
 * Detecta possíveis sobreposições entre rules customizadas locais e rules `aegis:managed` (somente leitura).
 * @param {string} rulesDir
 * @returns {Array<{ customFile: string; managedFile: string; customTopic: string; managedTopic: string }>}
 */
export function detectCustomRuleOverlaps(rulesDir) {
  if (!fs.existsSync(rulesDir) || !fs.statSync(rulesDir).isDirectory()) return [];
  const managed = [];
  const custom = [];
  const mdFiles = fs
    .readdirSync(rulesDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
  for (const name of mdFiles) {
    const content = fs.readFileSync(path.join(rulesDir, name), 'utf8');
    const entry = { name, topics: extractRuleTopics(content) };
    if (/<!--\s*aegis:managed\b/i.test(content)) managed.push(entry);
    else custom.push(entry);
  }
  const overlaps = [];
  for (const cFile of custom) {
    for (const cTopic of cFile.topics) {
      const match = findManagedTopicMatch(cTopic, managed);
      if (match) overlaps.push({ customFile: cFile.name, customTopic: cTopic.label, ...match });
    }
  }
  return overlaps;
}

function normalizeHeading(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Extrai seções Markdown (`##` e `###`) com título original e corpo completo.
 * @param {string} content
 * @returns {Array<{ key: string; title: string; block: string }>}
 */
export function parseMarkdownSections(content) {
  const lines = String(content ?? '').split(/\r?\n/);
  const sections = [];
  let current = null;
  for (const line of lines) {
    const match = HEADING_RE.exec(line);
    if (match) {
      if (current) sections.push({ key: current.key, title: current.title, block: current.lines.join('\n').trim() });
      current = { key: normalizeHeading(match[2]), title: line.trim(), lines: [line] };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) sections.push({ key: current.key, title: current.title, block: current.lines.join('\n').trim() });
  return sections;
}

/**
 * Compara seções estruturais entre um arquivo local e o template atualizado.
 * @param {string} localContent
 * @param {string} templateContent
 */
export function diffMarkdownSections(localContent, templateContent) {
  const localSections = parseMarkdownSections(localContent);
  const templateSections = parseMarkdownSections(templateContent);
  const localMap = new Map(localSections.map((s) => [s.key, s]));
  const templateMap = new Map(templateSections.map((s) => [s.key, s]));
  const missing = templateSections.filter((s) => !localMap.has(s.key));
  const extra = localSections.filter((s) => !templateMap.has(s.key));
  const changed = templateSections.filter((s) => localMap.has(s.key) && localMap.get(s.key)?.block !== s.block);
  return { missing, extra, changed, hasDiff: localContent.trim() !== templateContent.trim() };
}

function formatFileDiffSection(item) {
  const lines = [`## \`${item.relPath}\``, ''];
  if (item.diff.missing.length > 0) {
    lines.push('### Seções faltantes (novas no template)');
    for (const sec of item.diff.missing) {
      lines.push(`- ${sec.title}`, '', '```markdown', sec.block, '```', '');
    }
  }
  if (item.diff.extra.length > 0) {
    lines.push('### Seções extras no projeto (customizações locais ou removidas do template)');
    for (const sec of item.diff.extra) lines.push(`- ${sec.title}`);
    lines.push('');
  }
  if (item.diff.changed.length > 0) {
    lines.push('### Seções com conteúdo divergente');
    for (const sec of item.diff.changed) lines.push(`- ${sec.title}`);
    lines.push('');
  }
  return lines.join('\n');
}

/**
 * Gera `scratch/upgrade-diff-report.md` com o diagnóstico completo de seções divergentes.
 * @param {string} targetDir
 * @param {Array<{ relPath: string; diff: ReturnType<typeof diffMarkdownSections> }>} diffs
 */
export function writeUpgradeDiffReport(targetDir, diffs) {
  if (diffs.length === 0) return null;
  const scratchDir = path.join(targetDir, 'scratch');
  fs.mkdirSync(scratchDir, { recursive: true });
  const reportPath = path.join(scratchDir, 'upgrade-diff-report.md');
  const header = [
    '# Relatório de Upgrade Inteligente — Aegis Harness',
    '',
    'Os arquivos abaixo foram **preservados** porque possuem customizações locais em relação ao template atual.',
    'Revise as seções faltantes, extras ou divergentes e aplique apenas o que desejar (ou rode com `--upgrade --interactive`).',
    '',
  ].join('\n');
  writeTextResilient(reportPath, `${header}${diffs.map(formatFileDiffSection).join('\n')}\n`);
  return reportPath;
}

function printCompactLineDiff(localContent, templateContent) {
  const localLines = new Set(localContent.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
  const templateLines = new Set(templateContent.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
  const onlyInLocal = [...localLines].filter((l) => !templateLines.has(l)).slice(0, 20);
  const onlyInTemplate = [...templateLines].filter((l) => !localLines.has(l)).slice(0, 20);
  process.stdout.write('\n   --- Linhas presentes APENAS no seu projeto (perdidas se escolher S) ---\n');
  for (const line of onlyInLocal) process.stdout.write(`   - ${line.slice(0, 120)}\n`);
  process.stdout.write('   +++ Linhas presentes APENAS no template novo (ganhas se escolher S) +++\n');
  for (const line of onlyInTemplate) process.stdout.write(`   + ${line.slice(0, 120)}\n`);
  process.stdout.write('\n');
}

function printInteractiveSummary(relPath, diff) {
  process.stdout.write(`\n📄 Divergência detectada em ${relPath}:\n`);
  process.stdout.write(`   • Faltantes: ${diff.missing.length} | Extras/Customizadas: ${diff.extra.length} | Alteradas: ${diff.changed.length}\n`);
  for (const sec of diff.missing) process.stdout.write(`     + [Faltante — entra em A ou S] ${sec.title}\n`);
  for (const sec of diff.extra) process.stdout.write(`     ~ [Extra/Customizada — MANTIDA em A/M, removida em S] ${sec.title}\n`);
  for (const sec of diff.changed) process.stdout.write(`     ± [Alterada — MANTIDA em A/M, substituída em S] ${sec.title}\n`);
}

/**
 * Permite ao usuário escolher interativamente o que fazer em cada arquivo customizado divergente.
 * @param {{ targetPath: string; relPath: string; localContent: string; templateContent: string; diff: ReturnType<typeof diffMarkdownSections> }} params
 */
export async function resolveUpgradeDiffInteractive({ targetPath, relPath, localContent, templateContent, diff }) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    printInteractiveSummary(relPath, diff);
    const prompt = diff.missing.length > 0
      ? '   Escolha: [D] Ver diff | [A]dicionar faltantes | [S]obrescrever tudo | [M]anter local (padrão M): '
      : '   Escolha: [D] Ver diff | [S]obrescrever tudo | [M]anter local (padrão M): ';
    while (true) {
      const answer = (await rl.question(prompt)).trim().toLowerCase();
      if (answer === 'd') {
        printCompactLineDiff(localContent, templateContent);
        continue;
      }
      if (answer === 's') {
        writeTextResilient(targetPath, templateContent);
        return 'overwritten';
      }
      if (answer === 'a' && diff.missing.length > 0) {
        const appended = `${localContent.trimEnd()}\n\n${diff.missing.map((s) => s.block).join('\n\n')}\n`;
        writeTextResilient(targetPath, appended);
        return 'appended_missing';
      }
      return 'kept_local';
    }
  } finally {
    rl.close();
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isIsoDate(value) {
  return typeof value === 'string' && ISO_DATE_RE.test(value);
}

function readJsonCatalogSafe(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function mergeSafeRecord(existingMap, templateMap, templateIsNewer) {
  const primary = templateIsNewer ? existingMap : templateMap;
  const override = templateIsNewer ? templateMap : existingMap;
  const result = {};
  for (const source of [primary, override]) {
    if (!isPlainObject(source)) continue;
    for (const [key, val] of Object.entries(source)) {
      if (!FORBIDDEN_KEYS.has(key)) result[key] = val;
    }
  }
  return result;
}

function mergeUniqueStrings(first, second) {
  const seen = new Set();
  for (const list of [first, second]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (typeof item === 'string' && item.trim()) seen.add(item);
    }
  }
  return Array.from(seen);
}

/**
 * Mescla de forma não-destrutiva o catálogo `finops-pricing.json` local com o template do Aegis.
 * Preserva 100% dos modelos/aliases extras do projeto e usa `updatedAt` ISO para chaves compartilhadas.
 * @param {Record<string, any>} existingCatalog
 * @param {Record<string, any>} templateCatalog
 */
export function mergeFinopsPricingCatalog(existingCatalog, templateCatalog) {
  const local = isPlainObject(existingCatalog) ? existingCatalog : {};
  const tpl = isPlainObject(templateCatalog) ? templateCatalog : {};
  const localDate = local.updatedAt;
  const tplDate = tpl.updatedAt;
  const templateIsNewer = isIsoDate(tplDate) && (!isIsoDate(localDate) || tplDate > localDate);
  const updatedAt = templateIsNewer ? tplDate : (localDate ?? tplDate ?? '');
  const merged = mergeSafeRecord(local, tpl, false);
  merged.updatedAt = updatedAt;
  merged.sources = mergeUniqueStrings(local.sources, tpl.sources);
  merged.aliases = mergeSafeRecord(local.aliases, tpl.aliases, templateIsNewer);
  merged.models = mergeSafeRecord(local.models, tpl.models, templateIsNewer);
  return merged;
}

/**
 * Instala ou atualiza `configs/finops-pricing.json` de forma não-destrutiva em `--upgrade` (sobrescreve apenas com `--force`).
 * @param {string} srcFile
 * @param {string} destFile
 * @param {{ force?: boolean; upgrade?: boolean }} [options]
 * @returns {boolean}
 */
export function installFinopsPricingCatalog(srcFile, destFile, { force = false, upgrade = false } = {}) {
  if (!fs.existsSync(srcFile)) return false;
  if (!fs.existsSync(destFile) || force) {
    fs.mkdirSync(path.dirname(destFile), { recursive: true });
    writeTextResilient(destFile, fs.readFileSync(srcFile, 'utf8'));
    return true;
  }
  if (!upgrade) return false;
  const existing = readJsonCatalogSafe(destFile);
  const template = readJsonCatalogSafe(srcFile);
  if (!existing || !template) return false;
  const mergedText = `${JSON.stringify(mergeFinopsPricingCatalog(existing, template), null, 2)}\n`;
  const currentNormalized = fs.readFileSync(destFile, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (currentNormalized === mergedText) return false;
  writeTextResilient(destFile, mergedText);
  return true;
}
