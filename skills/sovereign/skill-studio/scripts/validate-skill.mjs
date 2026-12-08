#!/usr/bin/env node
// @ts-check
/**
 * skills/sovereign/skill-studio/scripts/validate-skill.mjs
 * Linha 0 — Linter Estrutural Determinístico de Agent Skills (0 tokens, 0 deps, Multi-OS).
 *
 * Uso: node validate-skill.mjs <skill-dir> [--json] [--max-desc-chars <N>] [--warn-desc-chars <N>]
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_WARN_DESC_CHARS = 500;
const DEFAULT_MAX_DESC_CHARS = 1024;
const DEFAULT_WARN_BODY_LINES = 300;
const DEFAULT_MAX_BODY_LINES = 500;
const SUBFILE_ROOTS = ['references', 'templates', 'scripts', 'assets'];
const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TRIGGER_CUE_RE = /\b(?:use\s+when|when|use\s+para|use\s+ao|quando|acionar\s+quando|ao\s+(?:criar|editar|auditar|finalizar|executar))\b|"[^"]+"|'[^']+'|`[^`]+`/i;
const PLACEHOLDER_RE = /\b(?:TODO|FIXME|XXX):|<(?:TODO|FIXME|XXX|TBD|PLACEHOLDER|REPLACE[_ ]?ME|INSERT[_ ]?HERE|FILL[_ ]?IN)>/;
const ABS_PATH_RE = /(?:^|[\s([{"'])(?:(?:\/Users\/|\/home\/|\/root\/)[^\s`)\]"']+|[A-Za-z]:\\[^\s`)\]"']+)/;
const URL_RE = /https?:\/\/\S+/g;
const EXEMPT_ORPHAN_RE = /(?:^|\/)(?:.*license.*|evidence-[^/]+)$/i;
const SUBFILE_POINTER_RE = /(?:^|[\s`(["'])(\.?\/?(?:references|templates|scripts|assets)\/[A-Za-z0-9._/*<>-]+)(?=[\s`)\]"',;:]|$)/g;
const GLOBAL_SCRIPT_CMD_RE = /\b(?:node|python|python3|powershell|pwsh|bash|sh)\s+(?:[^\s`)\]"']*\s+)*\.?[/\\]?scripts[/\\]/i;
const EXTERNAL_SKILL_REF_RE = /\.agents\/skills\/[^/\s]+\//i;
const BLOCK_SCALAR_RE = /^[|>][+-]?\d*$/;

function stripUtf8Bom(rawText) {
  return rawText.startsWith('\uFEFF') ? rawText.slice(1) : rawText;
}

function unquoteScalar(rawValue) {
  const trimmed = rawValue.trim();
  const isDoubleQuoted = trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"');
  const isSingleQuoted = trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'");
  if (isDoubleQuoted || isSingleQuoted) return trimmed.slice(1, -1);
  return trimmed;
}

function consumeBlockScalar(lines, startIdx, styleChar) {
  const collected = [];
  let idx = startIdx;
  while (idx < lines.length) {
    const line = lines[idx];
    const isIndented = line.startsWith(' ') || line.startsWith('\t');
    if (line.trim() !== '' && !isIndented) break;
    collected.push(line.trim());
    idx += 1;
  }
  const joiner = styleChar === '>' ? ' ' : '\n';
  return { value: collected.filter(Boolean).join(joiner).trim(), nextIdx: idx };
}

function parseFrontmatterLines(fmText) {
  const fields = Object.create(null);
  const lines = fmText.split('\n');
  let idx = 0;
  while (idx < lines.length) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[idx]);
    if (!match) {
      idx += 1;
      continue;
    }
    const key = match[1];
    const rest = match[2].trim();
    if (BLOCK_SCALAR_RE.test(rest)) {
      const block = consumeBlockScalar(lines, idx + 1, rest[0]);
      fields[key] = block.value;
      idx = block.nextIdx;
    } else {
      fields[key] = unquoteScalar(rest);
      idx += 1;
    }
  }
  return fields;
}

function extractFrontmatter(rawText) {
  const normalized = stripUtf8Bom(rawText).replace(/\r\n/g, '\n');
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(normalized);
  if (!match) return { found: false, fields: Object.create(null), body: normalized };
  return {
    found: true,
    fields: parseFrontmatterLines(match[1]),
    body: normalized.slice(match[0].length),
  };
}

function checkFrontmatterFields(parsed, opts) {
  const violations = [];
  const warnings = [];
  if (!parsed.found) {
    violations.push({ code: 'FRONTMATTER_MISSING', file: 'SKILL.md', message: 'SKILL.md deve iniciar com frontmatter YAML delimitado por ---.' });
    return { violations, warnings };
  }
  const skillName = String(parsed.fields.name ?? '').trim();
  if (!skillName || !SKILL_NAME_RE.test(skillName)) {
    violations.push({ code: 'FRONTMATTER_INVALID', file: 'SKILL.md', message: `Campo frontmatter "name" inválido ou ausente (recebido: "${skillName}"). Use kebab-case.` });
  }
  const desc = String(parsed.fields.description ?? '').trim();
  if (!desc) {
    violations.push({ code: 'FRONTMATTER_INVALID', file: 'SKILL.md', message: 'Campo frontmatter "description" ausente ou vazio.' });
    return { violations, warnings };
  }
  if (!TRIGGER_CUE_RE.test(desc)) {
    violations.push({ code: 'DESC_MISSING_TRIGGER', file: 'SKILL.md', message: 'A "description" deve incluir um gatilho explícito (ex.: "Use when..." / "Use ao...").' });
  }
  if (desc.length > opts.maxDescChars) {
    violations.push({ code: 'DESC_OVER_BUDGET', file: 'SKILL.md', message: `A "description" tem ${desc.length} chars (limite: ${opts.maxDescChars}).` });
  } else if (desc.length > opts.warnDescChars) {
    warnings.push({ code: 'DESC_WARN_BUDGET', file: 'SKILL.md', message: `A "description" tem ${desc.length} chars (recomendado <= ${opts.warnDescChars}).` });
  }
  return { violations, warnings };
}

function checkBodyLength(body, opts) {
  const violations = [];
  const warnings = [];
  const lineCount = body.split('\n').length;
  if (lineCount > opts.maxBodyLines) {
    violations.push({ code: 'BODY_TOO_LONG', file: 'SKILL.md', message: `Corpo de SKILL.md tem ${lineCount} linhas (limite: ${opts.maxBodyLines}). Mova detalhes para references/.` });
  } else if (lineCount > opts.warnBodyLines) {
    warnings.push({ code: 'BODY_WARN_LENGTH', file: 'SKILL.md', message: `Corpo de SKILL.md tem ${lineCount} linhas (ideal <= ${opts.warnBodyLines}).` });
  }
  return { violations, warnings };
}

function stripCodeBlocksAndInlineCode(markdownText) {
  const withoutFences = markdownText.replace(/```[\s\S]*?```/g, '').replace(/~~~[\s\S]*?~~~/g, '');
  return withoutFences.replace(/`[^`\n]+`/g, '');
}

function checkTextPatternsInFile(relFile, rawText) {
  const violations = [];
  const cleanText = stripCodeBlocksAndInlineCode(stripUtf8Bom(rawText).replace(/\r\n/g, '\n'));
  const lines = cleanText.split('\n');
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx].replace(URL_RE, '');
    if (PLACEHOLDER_RE.test(line)) {
      violations.push({ code: 'PLACEHOLDER_FOUND', file: relFile, line: idx + 1, message: `Placeholder não resolvido encontrado em ${relFile}:${idx + 1}.` });
    }
    const hasExampleToken = /<[^>]+>/.test(line);
    if (!hasExampleToken && ABS_PATH_RE.test(line)) {
      violations.push({ code: 'ABSOLUTE_PATH_LEAK', file: relFile, line: idx + 1, message: `Caminho absoluto local vazado em ${relFile}:${idx + 1}.` });
    }
  }
  return violations;
}

function isInsideRealRoot(realRoot, candidatePath) {
  try {
    fs.lstatSync(candidatePath);
    const realTarget = fs.realpathSync(candidatePath);
    const rel = path.relative(realRoot, realTarget);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return false;
    if (process.platform === 'win32') {
      const rootLower = realRoot.toLowerCase();
      const targetLower = realTarget.toLowerCase();
      return targetLower === rootLower || targetLower.startsWith(`${rootLower}${path.sep}`);
    }
    return true;
  } catch {
    return false;
  }
}

function collectSubfiles(realRoot, baseDir, relPrefix) {
  if (!fs.existsSync(baseDir)) return [];
  const collected = [];
  for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
    const absEntry = path.join(baseDir, entry.name);
    const relEntry = `${relPrefix}/${entry.name}`;
    if (!isInsideRealRoot(realRoot, absEntry)) continue;
    if (entry.isDirectory()) {
      collected.push(...collectSubfiles(realRoot, absEntry, relEntry));
    } else if (entry.isFile()) {
      collected.push(relEntry);
    }
  }
  return collected;
}

function isSubfileReferenced(skillText, relSubfile) {
  const normalizedText = skillText.replace(/\\/g, '/');
  if (normalizedText.includes(relSubfile)) return true;
  const segments = relSubfile.split('/');
  for (let len = segments.length - 1; len >= 2; len -= 1) {
    const parentPrefix = `${segments.slice(0, len).join('/')}/`;
    const parentMd = `${segments.slice(0, len).join('/')}.md`;
    if (normalizedText.includes(parentPrefix) || normalizedText.includes(parentMd)) return true;
  }
  return false;
}

function shouldSkipPointerMatch(line, rawPtr, hasLocalScriptsDir) {
  if (rawPtr.includes('<') || rawPtr.includes('>') || rawPtr.includes('*')) return true;
  if (EXTERNAL_SKILL_REF_RE.test(line)) return true;
  const isExplicitRelative = rawPtr.startsWith('./');
  const cleanPtr = rawPtr.replace(/^\.\//, '');
  if (cleanPtr.startsWith('scripts/') && !isExplicitRelative && !hasLocalScriptsDir) return true;
  if (cleanPtr.startsWith('scripts/') && GLOBAL_SCRIPT_CMD_RE.test(line)) return true;
  return false;
}

function checkSubfilePointers(skillText, realRoot) {
  const violations = [];
  const hasLocalScriptsDir = fs.existsSync(path.join(realRoot, 'scripts'));
  const normalized = skillText.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    SUBFILE_POINTER_RE.lastIndex = 0;
    let match = SUBFILE_POINTER_RE.exec(line);
    while (match) {
      const rawPtr = match[1].replace(/[.,;:]+$/, '');
      if (!shouldSkipPointerMatch(line, rawPtr, hasLocalScriptsDir)) {
        const cleanPtr = rawPtr.replace(/^\.\//, '');
        const absTarget = path.resolve(realRoot, cleanPtr);
        if (!isInsideRealRoot(realRoot, absTarget)) {
          violations.push({ code: 'BROKEN_SUBFILE_POINTER', file: 'SKILL.md', line: idx + 1, message: `Ponteiro inválido ou inexistente "${rawPtr}" em SKILL.md:${idx + 1}.` });
        }
      }
      match = SUBFILE_POINTER_RE.exec(line);
    }
  }
  return violations;
}

function isBlockingOrphanSubfile(relSubfile) {
  return relSubfile.startsWith('references/') && relSubfile.endsWith('.md');
}

function collectAllSubfiles(realRoot) {
  return SUBFILE_ROOTS.flatMap((rootName) =>
    collectSubfiles(realRoot, path.join(realRoot, rootName), rootName)
  );
}

function checkSubfilesIntegrity(skillDir, skillText) {
  const realRoot = fs.realpathSync(skillDir);
  const violations = [];
  const warnings = [];
  const markdownSubfiles = [];
  for (const relSubfile of collectAllSubfiles(realRoot)) {
    if (relSubfile.endsWith('.md')) markdownSubfiles.push(relSubfile);
    if (EXEMPT_ORPHAN_RE.test(relSubfile) || isSubfileReferenced(skillText, relSubfile)) continue;
    const finding = { code: 'ORPHAN_SUBFILE', file: relSubfile, message: `Subarquivo órfão "${relSubfile}" não é referenciado em SKILL.md.` };
    const bucket = isBlockingOrphanSubfile(relSubfile) ? violations : warnings;
    bucket.push(finding);
  }
  violations.push(...checkSubfilePointers(skillText, realRoot));
  return { violations, warnings, markdownSubfiles };
}

export function validateSkillDir(skillDir, options = {}) {
  const opts = {
    warnDescChars: options.warnDescChars ?? DEFAULT_WARN_DESC_CHARS,
    maxDescChars: options.maxDescChars ?? DEFAULT_MAX_DESC_CHARS,
    warnBodyLines: options.warnBodyLines ?? DEFAULT_WARN_BODY_LINES,
    maxBodyLines: options.maxBodyLines ?? DEFAULT_MAX_BODY_LINES,
  };
  const resolvedDir = path.resolve(skillDir);
  const skillMdPath = path.join(resolvedDir, 'SKILL.md');
  if (!fs.existsSync(skillMdPath)) {
    return {
      ok: false,
      skillDir: resolvedDir,
      violations: [{ code: 'SKILL_MD_MISSING', file: 'SKILL.md', message: `SKILL.md não encontrado em ${resolvedDir}.` }],
      warnings: [],
    };
  }
  const rawSkillMd = fs.readFileSync(skillMdPath, 'utf8');
  const parsed = extractFrontmatter(rawSkillMd);
  const fmCheck = checkFrontmatterFields(parsed, opts);
  const bodyCheck = checkBodyLength(parsed.body, opts);
  const textViolations = checkTextPatternsInFile('SKILL.md', parsed.body);
  const subCheck = checkSubfilesIntegrity(resolvedDir, rawSkillMd);
  for (const mdRel of subCheck.markdownSubfiles) {
    const mdText = fs.readFileSync(path.join(resolvedDir, mdRel), 'utf8');
    textViolations.push(...checkTextPatternsInFile(mdRel, mdText));
  }
  const violations = [...fmCheck.violations, ...bodyCheck.violations, ...textViolations, ...subCheck.violations];
  const warnings = [...fmCheck.warnings, ...bodyCheck.warnings, ...subCheck.warnings];
  return { ok: violations.length === 0, skillDir: resolvedDir, violations, warnings };
}

function parseCliArgs(argv) {
  const parsed = { target: '', json: false, maxDescChars: DEFAULT_MAX_DESC_CHARS, warnDescChars: DEFAULT_WARN_DESC_CHARS };
  for (let idx = 0; idx < argv.length; idx += 1) {
    const arg = argv[idx];
    if (arg === '--json') parsed.json = true;
    else if (arg === '--max-desc-chars' && argv[idx + 1]) { parsed.maxDescChars = Number.parseInt(argv[idx + 1], 10); idx += 1; }
    else if (arg === '--warn-desc-chars' && argv[idx + 1]) { parsed.warnDescChars = Number.parseInt(argv[idx + 1], 10); idx += 1; }
    else if (!arg.startsWith('--') && !parsed.target) parsed.target = arg;
  }
  return parsed;
}

function formatTextReport(result) {
  const status = result.ok ? 'PASS' : 'FAIL';
  const lines = [`[validate-skill] ${status} — ${result.skillDir}`];
  for (const item of result.violations) lines.push(`  ERROR [${item.code}] ${item.file}: ${item.message}`);
  for (const item of result.warnings) lines.push(`  WARN  [${item.code}] ${item.file}: ${item.message}`);
  return `${lines.join('\n')}\n`;
}

function runCli() {
  const args = parseCliArgs(process.argv.slice(2));
  if (!args.target) {
    process.stderr.write('Uso: node validate-skill.mjs <skill-dir> [--json] [--max-desc-chars <N>] [--warn-desc-chars <N>]\n');
    process.exit(1);
  }
  const result = validateSkillDir(args.target, { maxDescChars: args.maxDescChars, warnDescChars: args.warnDescChars });
  const output = args.json ? `${JSON.stringify(result, null, 2)}\n` : formatTextReport(result);
  process.stdout.write(output);
  process.exit(result.ok ? 0 : 1);
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) runCli();
