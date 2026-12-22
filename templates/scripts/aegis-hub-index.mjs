// @ts-check
/**
 * templates/scripts/aegis-hub-index.mjs — Índice Determinístico Vivo de Hubs, Skills Customizadas & Rules do Projeto
 *
 * Extrai frontmatter (`name`, `description`, `globs`, `trigger`) de `.agents/skills/<skill>/SKILL.md` e
 * `.agents/rules/*.md` em `< 5ms` ($0), separando os 15 Hubs nativos do Aegis das skills específicas do
 * repositório (`projectCustomSkills`) e as rules gerenciadas (`<!-- aegis:managed -->`) das rules
 * específicas obrigatórias (`requiredProjectRules`) com proteção anti-symlink e anti-ReDoS (Issue #20).
 */
import fs from 'node:fs';
import path from 'node:path';

const BYTES_PER_KB = 1024;
const MAX_FRONTMATTER_FILE_BYTES = 128 * BYTES_PER_KB;
const MANAGED_SCAN_BYTES = 2 * BYTES_PER_KB;
const MAX_DESCRIPTION_CHARS = 320;
const MAX_GLOB_PATTERNS = 32;
const MAX_GLOB_LENGTH = 256;
const AGENT_ROOT_CANDIDATES = ['.agents', '.agent'];
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MANAGED_MARKER_RE = /(?:<!--\s*aegis:managed\b|#\s*aegis:managed\b)/i;
const FRONTMATTER_KEY_RE = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/;
const BLOCK_SCALAR_MARKERS = new Set(['|', '|-', '|+', '>', '>-', '>+']);

export const NATIVE_AEGIS_HUB_NAMES = new Set([
  'architecture-diagrams',
  'clean-code-audit',
  'dag-slice-orchestrator',
  'database-hub',
  'deep-research',
  'egm-goldfish-review',
  'engineering-craft',
  'gemini-frontend-design',
  'mantis-meta-agent',
  'modern-web-guidance',
  'safe-anything',
  'skill-studio',
  'using-agent-skills',
  'ux-engineering',
  'web-quality-audit',
]);

const NATIVE_AEGIS_ISOLATED_SKILLS = new Set(['mantis-advise']);

function normalizePosixPath(rawPath) {
  return String(rawPath ?? '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
}

function lstatSafe(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch {
    return null;
  }
}

function readRegularUtf8(absFile) {
  const stat = lstatSafe(absFile);
  if (!stat || stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_FRONTMATTER_FILE_BYTES) return null;
  try {
    return fs.readFileSync(absFile, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    return null;
  }
}

function stripWrappingQuotes(rawVal) {
  const trimmed = rawVal.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function compactText(rawText) {
  const clean = String(rawText ?? '').replace(/\s+/g, ' ').trim();
  return clean.length > MAX_DESCRIPTION_CHARS ? `${clean.slice(0, MAX_DESCRIPTION_CHARS - 1)}…` : clean;
}

function collectIndentedLines(lines, startIdx) {
  /** @type {string[]} */
  const collected = [];
  let cursor = startIdx;
  while (cursor < lines.length) {
    const line = lines[cursor];
    if (line.trim() !== '' && !/^\s+/.test(line)) break;
    const cleaned = line.trim().replace(/^-\s+/, '');
    if (cleaned) collected.push(stripWrappingQuotes(cleaned));
    cursor += 1;
  }
  return { values: collected, nextIdx: cursor - 1 };
}

function extractFrontmatterLines(content) {
  const lines = content.split(/\r?\n/);
  if ((lines[0] ?? '').trim() !== '---') return [];
  const endIdx = lines.findIndex((line, idx) => idx > 0 && (line.trim() === '---' || line.trim() === '...'));
  return endIdx > 0 ? lines.slice(1, endIdx) : [];
}

function parseYamlFrontmatter(content) {
  const fmLines = extractFrontmatterLines(content);
  /** @type {Record<string, string>} */
  const fields = Object.create(null);
  for (let idx = 0; idx < fmLines.length; idx += 1) {
    const match = FRONTMATTER_KEY_RE.exec(fmLines[idx]);
    if (!match || RESERVED_KEYS.has(match[1])) continue;
    const key = match[1].toLowerCase();
    const rawVal = match[2].trim();
    if (!rawVal || BLOCK_SCALAR_MARKERS.has(rawVal)) {
      const block = collectIndentedLines(fmLines, idx + 1);
      fields[key] = block.values.join(key === 'globs' ? ', ' : ' ');
      idx = block.nextIdx;
    } else {
      fields[key] = stripWrappingQuotes(rawVal.replace(/^\[|\]$/g, ''));
    }
  }
  return fields;
}

function extractFirstHeadingOrParagraph(content) {
  const withoutFm = content.replace(/^---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)\r?\n?/, '');
  for (const rawLine of withoutFm.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('<!--')) continue;
    return compactText(line.replace(/^#+\s*/, ''));
  }
  return '';
}

function expandSimpleBraces(pattern) {
  const braceMatch = /^([^{}]*)\{([^{}]+)\}([^{}]*)$/.exec(pattern);
  if (!braceMatch) return [pattern];
  const [, prefix, inner, suffix] = braceMatch;
  return inner.split(',').map((part) => `${prefix}${part.trim()}${suffix}`).filter(Boolean);
}

function splitGlobPatterns(rawGlobs) {
  if (!rawGlobs) return [];
  /** @type {string[]} */
  const expanded = [];
  for (const chunk of rawGlobs.split(',')) {
    const trimmed = normalizePosixPath(stripWrappingQuotes(chunk));
    if (!trimmed || trimmed.length > MAX_GLOB_LENGTH) continue;
    for (const item of expandSimpleBraces(trimmed)) {
      if (expanded.length < MAX_GLOB_PATTERNS) expanded.push(item);
    }
  }
  return expanded;
}

function translateGlobToken(collapsed, idx) {
  const ch = collapsed[idx];
  if (ch === '*' && collapsed[idx + 1] === '*') {
    if (collapsed[idx + 2] === '/') return { token: '(?:.+/)?', step: 3 };
    return { token: '.*', step: 2 };
  }
  if (ch === '*') return { token: '[^/]*', step: 1 };
  if (ch === '?') return { token: '[^/]', step: 1 };
  if ('\\^$.|+()[]{}'.includes(ch)) return { token: `\\${ch}`, step: 1 };
  return { token: ch, step: 1 };
}

function compileSafeGlobRegex(globPattern) {
  const collapsed = globPattern.replace(/\/(?:\*\*\/)+/g, '/**/').replace(/\*{3,}/g, '**');
  let regexSrc = '^';
  let cursor = 0;
  while (cursor < collapsed.length) {
    const { token, step } = translateGlobToken(collapsed, cursor);
    regexSrc += token;
    cursor += step;
  }
  const flags = process.platform === 'win32' ? 'i' : '';
  return new RegExp(`${regexSrc}$`, flags);
}

function nonEmptyOrUndefined(rawText) {
  const trimmed = String(rawText ?? '').trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function matchesAnyRuleGlob(rawGlobs, normTargets) {
  const patterns = splitGlobPatterns(rawGlobs);
  if (patterns.length === 0 || normTargets.length === 0) return false;
  const compiled = patterns.map(compileSafeGlobRegex);
  return normTargets.some((target) => compiled.some((re) => re.test(target)));
}

function classifyNativeSkillFlags(entryName, parsedName) {
  const isNativeHub = NATIVE_AEGIS_HUB_NAMES.has(entryName) || NATIVE_AEGIS_HUB_NAMES.has(parsedName);
  const isIsolatedNative = NATIVE_AEGIS_ISOLATED_SKILLS.has(entryName) || NATIVE_AEGIS_ISOLATED_SKILLS.has(parsedName);
  return { isNativeHub, isNativeSkill: isNativeHub || isIsolatedNative };
}

function parseSingleSkillDir({ agentDir, skillsDir, entryName }) {
  const entryAbs = path.join(skillsDir, entryName);
  const entryStat = lstatSafe(entryAbs);
  if (!entryStat || entryStat.isSymbolicLink() || !entryStat.isDirectory()) return null;
  const content = readRegularUtf8(path.join(entryAbs, 'SKILL.md'));
  if (content === null) return null;
  const fm = parseYamlFrontmatter(content);
  const name = nonEmptyOrUndefined(fm.name) ?? entryName;
  const description = compactText(nonEmptyOrUndefined(fm.description) ?? extractFirstHeadingOrParagraph(content));
  return {
    name,
    path: `${agentDir}/skills/${entryName}/SKILL.md`,
    description,
    ...classifyNativeSkillFlags(entryName, name),
  };
}

function isRegularDirectory(dirPath) {
  const stat = lstatSafe(dirPath);
  return Boolean(stat && !stat.isSymbolicLink() && stat.isDirectory());
}

function scanInstalledSkills(absRoot) {
  /** @type {Record<string, { name: string; path: string; description: string; isNativeHub: boolean; isNativeSkill: boolean }>} */
  const seen = Object.create(null);
  for (const agentDir of AGENT_ROOT_CANDIDATES) {
    const skillsDir = path.join(absRoot, agentDir, 'skills');
    if (!isRegularDirectory(skillsDir)) continue;
    for (const entryName of fs.readdirSync(skillsDir).sort()) {
      if (RESERVED_KEYS.has(entryName) || seen[entryName]) continue;
      const parsed = parseSingleSkillDir({ agentDir, skillsDir, entryName });
      if (parsed) seen[entryName] = parsed;
    }
  }
  return Object.values(seen);
}

function parseSingleRuleEntry(agentDir, fileName, content) {
  const fm = parseYamlFrontmatter(content);
  const name = nonEmptyOrUndefined(fm.name) ?? fileName.replace(/\.md$/i, '');
  const isManaged = MANAGED_MARKER_RE.test(content.slice(0, MANAGED_SCAN_BYTES));
  const globs = fm.globs ?? '';
  const defaultTrigger = globs ? 'glob' : 'always_on';
  const trigger = nonEmptyOrUndefined(fm.trigger) ?? defaultTrigger;
  const description = compactText(nonEmptyOrUndefined(fm.description) ?? extractFirstHeadingOrParagraph(content));
  return { name, path: `${agentDir}/rules/${fileName}`, description, trigger, globs, isManaged };
}

function scanInstalledRules(absRoot) {
  /** @type {Record<string, { name: string; path: string; description: string; trigger: string; globs: string; isManaged: boolean }>} */
  const seen = Object.create(null);
  for (const agentDir of AGENT_ROOT_CANDIDATES) {
    const rulesDir = path.join(absRoot, agentDir, 'rules');
    const dirStat = lstatSafe(rulesDir);
    if (!dirStat || dirStat.isSymbolicLink() || !dirStat.isDirectory()) continue;
    for (const fileName of fs.readdirSync(rulesDir).filter((f) => f.endsWith('.md')).sort()) {
      const dedupeKey = fileName.toLowerCase();
      if (RESERVED_KEYS.has(dedupeKey) || seen[dedupeKey]) continue;
      const content = readRegularUtf8(path.join(rulesDir, fileName));
      if (content === null) continue;
      seen[dedupeKey] = parseSingleRuleEntry(agentDir, fileName, content);
    }
  }
  return Object.values(seen);
}

/**
 * Inspeciona deterministicamente Hubs nativos, skills customizadas (`projectCustomSkills`) e rules (`requiredProjectRules`) do repositório.
 * Exemplo: const info = inspectProjectSkillsAndRules(process.cwd(), ['src/ui/App.tsx']);
 * @param {string} rootDir
 * @param {string[]} [targetFiles]
 */
export function inspectProjectSkillsAndRules(rootDir, targetFiles = []) {
  const absRoot = path.resolve(rootDir);
  const normTargets = (targetFiles ?? []).map(normalizePosixPath).filter(Boolean);
  const allSkills = scanInstalledSkills(absRoot);
  const allRules = scanInstalledRules(absRoot);

  const nativeHubs = allSkills.filter((s) => s.isNativeSkill).map(({ name, path: relPath, description }) => ({ name, path: relPath, description }));
  const projectCustomSkills = allSkills.filter((s) => !s.isNativeSkill).map(({ name, path: relPath, description }) => ({ name, path: relPath, description }));
  const managedRules = allRules.filter((r) => r.isManaged).map(({ name, path: relPath, description, trigger, globs }) => ({ name, path: relPath, description, trigger, ...(globs ? { globs } : {}) }));
  const rawProjectRules = allRules.filter((r) => !r.isManaged);
  const projectRules = rawProjectRules.map(({ name, path: relPath, description, trigger, globs }) => ({
    name,
    path: relPath,
    description,
    trigger,
    ...(globs ? { globs } : {}),
  }));
  const requiredProjectRules = rawProjectRules
    .filter((r) => !r.globs || matchesAnyRuleGlob(r.globs, normTargets))
    .map(({ name, path: relPath, description, trigger }) => ({ name, path: relPath, description, trigger }));

  return { nativeHubs, projectCustomSkills, managedRules, projectRules, requiredProjectRules };
}

function formatIndexBulletList(items, emptyFallback) {
  if (items.length === 0) return [emptyFallback];
  return items.map((item) => {
    const triggerNote = 'trigger' in item && item.trigger ? ` [trigger: ${item.trigger}]` : '';
    const globNote = 'globs' in item && item.globs ? ` (globs: \`${item.globs}\`)` : '';
    const desc = item.description ? ` — ${item.description}` : '';
    return `- **${item.name}** (\`${item.path}\`)${triggerNote}${globNote}${desc}`;
  });
}

/**
 * Constrói o Índice Vivo em Markdown compacto (~2,1k tokens) preservando o Progressive Disclosure dos Hubs + Rules do projeto.
 * Exemplo: const md = buildProjectHubIndex(process.cwd(), ['src/api/orders.ts']);
 * @param {string} rootDir
 * @param {string[]} [targetFiles]
 * @returns {string}
 */
export function buildProjectHubIndex(rootDir, targetFiles = []) {
  const { nativeHubs, projectCustomSkills, managedRules, projectRules, requiredProjectRules } = inspectProjectSkillsAndRules(rootDir, targetFiles);
  const requiredSet = new Set(requiredProjectRules.map((r) => r.path));
  const optionalProjectRules = projectRules.filter((r) => !requiredSet.has(r.path));
  const optionalSection = optionalProjectRules.length > 0
    ? [
      '',
      `## 🗂️ Outras Rules Customizadas Sob Demanda (${optionalProjectRules.length})`,
      ...formatIndexBulletList(optionalProjectRules, ''),
    ]
    : [];
  const lines = [
    '# 🧭 Índice Vivo de Hubs, Skills & Rules do Projeto (`--hub-index`)',
    '',
    '> Leia apenas o `SKILL.md` / `references/*.md` ou `.agents/rules/*.md` aplicável à fatia ativa (Progressive Disclosure).',
    '',
    `## 📌 Rules Específicas Obrigatórias do Projeto (\`requiredProjectRules\`: ${requiredProjectRules.length})`,
    ...formatIndexBulletList(requiredProjectRules, '- _Nenhuma rule customizada obrigatória para este escopo._'),
    ...optionalSection,
    '',
    `## 🧩 Skills Específicas do Projeto (\`projectCustomSkills\`: ${projectCustomSkills.length})`,
    ...formatIndexBulletList(projectCustomSkills, '- _Nenhuma skill customizada fora dos Hubs nativos._'),
    '',
    `## 🏛️ Hubs & Skills Nativos Instalados (${nativeHubs.length})`,
    ...formatIndexBulletList(nativeHubs, '- _Nenhum Hub instalado em `.agents/skills/`._'),
    '',
    `## 📜 Rules Modulares Gerenciadas (${managedRules.length})`,
    ...formatIndexBulletList(managedRules, '- _Nenhuma rule gerenciada em `.agents/rules/`._'),
  ];
  return `${lines.join('\n')}\n`;
}
