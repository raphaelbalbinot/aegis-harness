// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { writeTextResilient } from './skill-sync.mjs';

const HEADING_RE = /^(#{2,3})\s+(.+)$/;
const TOPIC_RE = /^(?:(?:#{2,3})\s+(.+)|(?:\s*(?:\d+\.|[-*])\s+\*\*([^*]+)\*\*))/;
const STOP_WORDS = new Set(['para', 'como', 'pelo', 'pela', 'entre', 'sobre', 'regra', 'regras', 'projeto', 'modulo', 'arquivo', 'arquivos', 'sempre', 'nunca', 'antes', 'depois']);

function extractRuleTopics(content) {
  const topics = [];
  for (const line of String(content ?? '').split(/\r?\n/)) {
    const match = TOPIC_RE.exec(line);
    const raw = (match?.[1] ?? match?.[2] ?? '').trim();
    if (!raw) continue;
    const words = normalizeHeading(raw).split(' ').filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
    if (words.length >= 2) topics.push({ label: raw.replace(/:$/, ''), words: new Set(words) });
  }
  return topics;
}

function hasTopicOverlap(wordsA, wordsB) {
  let shared = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) shared++;
    if (shared >= 2) return true;
  }
  return false;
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
  if (!fs.existsSync(rulesDir)) return [];
  const managed = [];
  const custom = [];
  for (const name of fs.readdirSync(rulesDir).filter((f) => f.endsWith('.md'))) {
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
  return raw.toLowerCase().replace(/[^a-z0-9\u00c0-\u00ff]+/gi, ' ').trim();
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
