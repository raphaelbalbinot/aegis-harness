#!/usr/bin/env node
// @ts-check
/**
 * templates/scripts/lockfile-manifest-deps.mjs — Detectores Zero-Deps Políglotas Fail-Closed (GF-02..GF-06)
 *
 * Inspeciona manifestos `composer.json`, `pyproject.toml`, `Cargo.toml` e `pubspec.yaml` com parsing
 * linear linha-a-linha (sem dependências externas e sem risco de ReDoS), retornando `true` (exigir
 * lockfile) sempre que houver dependência declarada ou manifesto malformado/ilegível.
 */
import fs from 'node:fs';

const PHP_DEP_FIELDS = ['require', 'require-dev'];
const PHP_PLATFORM_PKG_RE = /^(?:php|php-64bit|php-ipv6|php-zts|php-debug|hhvm|composer(?:-plugin-api|-runtime-api)?|ext-[a-z0-9._-]+|lib-[a-z0-9._-]+)$/i;
const POETRY_DEP_PREFIX_RE = /^tool\.poetry\.(?:(?:dev-)?dependencies|group\.[^.\s]+\.dependencies)$/i;
const POETRY_DEP_LEAF_RE = /^tool\.poetry\.(?:(?:dev-)?dependencies|group\.[^.\s]+\.dependencies)\.(.+)$/i;
const CARGO_DEP_EXACT_RE = /^(?:(?:dev-|build-)?dependencies|workspace\.dependencies|target\.[^.]+\.(?:dev-|build-)?dependencies)$/i;
const CARGO_DEP_LEAF_RE = /^(?:(?:dev-|build-)?dependencies|workspace\.dependencies|target\.[^.]+\.(?:dev-|build-)?dependencies)\..+$/i;
const YAML_DEP_KEYS = new Set(['dependencies', 'dev_dependencies', 'dependency_overrides']);
const YAML_EMPTY_VALUES = new Set(['', 'null', '~', '{}']);
const YAML_DOC_MARKERS = new Set(['---', '...']);
const YAML_TOP_KEY_RE = /^(['"]?)([A-Za-z0-9_-]+)\1\s*:(.*)$/;

function stripInlineComment(line) {
  let quote = '';
  for (let idx = 0; idx < line.length; idx += 1) {
    const ch = line[idx];
    if (quote) {
      if (ch === '\\' && quote === '"') { idx += 1; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '#') return line.slice(0, idx).trim();
  }
  return line.trim();
}

function countBracketDelta(text) {
  let delta = 0;
  let quote = '';
  for (let idx = 0; idx < text.length; idx += 1) {
    const ch = text[idx];
    if (quote) {
      if (ch === '\\' && quote === '"') { idx += 1; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[') delta += 1;
    else if (ch === ']') delta -= 1;
  }
  return delta;
}

function unquoteKey(rawKey) {
  const trimmed = rawKey.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseTomlHeader(trimmed) {
  const isArrayTable = trimmed.startsWith('[[');
  const closeToken = isArrayTable ? ']]' : ']';
  if (!trimmed.endsWith(closeToken)) return null;
  const inner = trimmed.slice(isArrayTable ? 2 : 1, -closeToken.length).trim();
  return inner.length > 0 ? inner : null;
}

function advancePendingTomlLine(state, clean) {
  const nextValue = `${state.pending.value} ${clean}`.trim();
  const nextDepth = state.bracketDepth + countBracketDelta(clean);
  if (nextDepth < 0) return { ok: false, state };
  const updatedPending = { ...state.pending, value: nextValue };
  if (nextDepth === 0) {
    return { ok: true, state: { ...state, entries: [...state.entries, updatedPending], pending: null, bracketDepth: 0 } };
  }
  return { ok: true, state: { ...state, pending: updatedPending, bracketDepth: nextDepth } };
}

function appendTomlAssignment(state, clean) {
  const eqIdx = clean.indexOf('=');
  if (eqIdx <= 0) return { ok: false, state };
  const key = unquoteKey(clean.slice(0, eqIdx));
  const value = clean.slice(eqIdx + 1).trim();
  const depth = countBracketDelta(value);
  if (depth < 0) return { ok: false, state };
  const entry = { section: state.section, key, value };
  if (depth > 0) return { ok: true, state: { ...state, pending: entry, bracketDepth: depth } };
  return { ok: true, state: { ...state, entries: [...state.entries, entry] } };
}

function appendTomlLine(state, rawLine) {
  const clean = stripInlineComment(rawLine);
  if (!clean) return { ok: true, state };
  if (state.pending) return advancePendingTomlLine(state, clean);
  if (clean.startsWith('[')) {
    const header = parseTomlHeader(clean);
    if (!header) return { ok: false, state };
    return { ok: true, state: { ...state, section: header, sections: [...state.sections, header] } };
  }
  return appendTomlAssignment(state, clean);
}

function scanTomlDocument(filePath) {
  let raw = '';
  try { raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''); } catch { return { malformed: true, sections: [], entries: [] }; }
  let state = { section: '', sections: [], entries: [], pending: null, bracketDepth: 0 };
  for (const line of raw.split(/\r?\n/)) {
    const step = appendTomlLine(state, line);
    if (!step.ok) return { malformed: true, sections: [], entries: [] };
    state = step.state;
  }
  if (state.pending || state.bracketDepth !== 0) return { malformed: true, sections: [], entries: [] };
  return { malformed: false, sections: state.sections, entries: state.entries };
}

function hasNonEmptyTomlArray(rawValue) {
  const trimmed = rawValue.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return true;
  const inner = trimmed.slice(1, -1).trim();
  return inner.length > 0;
}

/**
 * Verifica se `composer.json` declara alguma dependência externa (ignorando `php`, `ext-*`, `lib-*`, `composer-*`).
 * Fail-closed em JSON corrompido ou campos `require`/`require-dev` não-objeto.
 * @param {string} manifestPath
 */
export function hasDeclaredComposerDependencies(manifestPath) {
  try {
    const pkg = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
    if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) return true;
    return PHP_DEP_FIELDS.some((field) => {
      const deps = pkg[field];
      if (deps === undefined) return false;
      if (deps === null || typeof deps !== 'object' || Array.isArray(deps)) return true;
      return Object.keys(deps).some((name) => !PHP_PLATFORM_PKG_RE.test(name));
    });
  } catch {
    return true;
  }
}

function normalizeTomlPath(rawPath) {
  const parts = [];
  let buf = '';
  let quote = '';
  for (let idx = 0; idx < rawPath.length; idx += 1) {
    const ch = rawPath[idx];
    if (quote) {
      if (ch === '\\' && quote === '"') { buf += ch + (rawPath[idx + 1] ?? ''); idx += 1; continue; }
      if (ch === quote) quote = '';
      buf += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; buf += ch; continue; }
    if (ch === '.') { parts.push(unquoteKey(buf)); buf = ''; continue; }
    buf += ch;
  }
  if (buf.trim()) parts.push(unquoteKey(buf));
  return parts.filter(Boolean).join('.');
}

function hasNonEmptyTomlInlineTable(rawValue) {
  const trimmed = rawValue.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return true;
  return trimmed.slice(1, -1).trim().length > 0;
}

function buildEntryFullPath(entry) {
  const normSec = entry.section ? normalizeTomlPath(entry.section) : '';
  const normKey = normalizeTomlPath(entry.key);
  return normSec ? `${normSec}.${normKey}` : normKey;
}

function isPythonEntryDependency(entry) {
  const fullPath = buildEntryFullPath(entry).toLowerCase();
  if (fullPath === 'project.dependencies') return hasNonEmptyTomlArray(entry.value);
  if (fullPath === 'project.optional-dependencies' || fullPath === 'dependency-groups') {
    return hasNonEmptyTomlInlineTable(entry.value);
  }
  if (fullPath.startsWith('project.optional-dependencies.') || fullPath.startsWith('dependency-groups.')) {
    return hasNonEmptyTomlArray(entry.value);
  }
  if (POETRY_DEP_PREFIX_RE.test(fullPath)) return hasNonEmptyTomlInlineTable(entry.value);
  const poetryLeaf = POETRY_DEP_LEAF_RE.exec(fullPath);
  if (poetryLeaf) return poetryLeaf[1].split('.')[0] !== 'python';
  return false;
}

/**
 * Verifica se `pyproject.toml` declara dependências (PEP 621, `dependency-groups` ou Poetry, ignorando `[build-system]`).
 * Fail-closed em TOML malformado ou ilegível.
 * @param {string} manifestPath
 */
export function hasDeclaredPythonDependencies(manifestPath) {
  const doc = scanTomlDocument(manifestPath);
  if (doc.malformed) return true;
  const hasPoetrySubtable = doc.sections.some((sec) => {
    const match = POETRY_DEP_LEAF_RE.exec(normalizeTomlPath(sec).toLowerCase());
    return Boolean(match && match[1].split('.')[0] !== 'python');
  });
  if (hasPoetrySubtable) return true;
  return doc.entries.some(isPythonEntryDependency);
}

/**
 * Verifica se `Cargo.toml` declara crates em `[dependencies]`/`dev`/`build`/`workspace`/`target` ou `[workspace].members`.
 * Fail-closed em TOML malformado ou ilegível.
 * @param {string} manifestPath
 */
export function hasDeclaredCargoDependencies(manifestPath) {
  const doc = scanTomlDocument(manifestPath);
  if (doc.malformed) return true;
  if (doc.sections.some((sec) => CARGO_DEP_LEAF_RE.test(normalizeTomlPath(sec)))) return true;
  return doc.entries.some((entry) => {
    const fullPath = buildEntryFullPath(entry);
    if (CARGO_DEP_LEAF_RE.test(fullPath)) return true;
    if (CARGO_DEP_EXACT_RE.test(fullPath)) return hasNonEmptyTomlInlineTable(entry.value);
    return fullPath.toLowerCase() === 'workspace.members' && hasNonEmptyTomlArray(entry.value);
  });
}

function evaluateYamlDepInlineValue(rawRest) {
  const clean = stripInlineComment(rawRest);
  if (YAML_EMPTY_VALUES.has(clean.toLowerCase())) return { hasDeps: false, activeBlock: clean === '' };
  if (clean.startsWith('{') && clean.endsWith('}')) {
    return { hasDeps: clean.slice(1, -1).trim().length > 0, activeBlock: false };
  }
  return { hasDeps: true, activeBlock: false };
}

/**
 * Verifica se `pubspec.yaml` declara entradas em `dependencies`, `dev_dependencies` ou `dependency_overrides`.
 * Fail-closed em escalar inválido, YAML corrompido ou arquivo ilegível.
 * @param {string} manifestPath
 */
export function hasDeclaredPubspecDependencies(manifestPath) {
  let raw = '';
  try { raw = fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''); } catch { return true; }
  let inDepBlock = false;
  for (const line of raw.split(/\r?\n/)) {
    const stripped = stripInlineComment(line);
    if (!stripped) continue;
    const indent = line.length - line.trimStart().length;
    if (indent === 0) {
      inDepBlock = false;
      if (YAML_DOC_MARKERS.has(stripped)) continue;
      const match = YAML_TOP_KEY_RE.exec(line);
      if (!match) return true;
      if (!YAML_DEP_KEYS.has(match[2])) continue;
      const evalRes = evaluateYamlDepInlineValue(match[3]);
      if (evalRes.hasDeps) return true;
      inDepBlock = evalRes.activeBlock;
      continue;
    }
    if (inDepBlock) return true;
  }
  return false;
}
