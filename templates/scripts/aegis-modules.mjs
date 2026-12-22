#!/usr/bin/env node
// @ts-check
/**
 * templates/scripts/aegis-modules.mjs — Resolução Canônica de Módulos Opt-in & Enforcement do Aegis Harness
 *
 * Centraliza a leitura e normalização de `modules` / `optionalModules` e `enforcement` (`"enforce" | "warn"`)
 * em `harness.config.json` com fallback fail-safe (`false` / `"enforce"`) para repos legados.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readActiveWarnOverride } from './aegis-overrides.mjs';

export const IDE_HOST_MARKERS = Object.freeze([
  Object.freeze(['claude', Object.freeze(['.claude', 'CLAUDE.md']), 'CLAUDE_CODE']),
  Object.freeze(['opencode', Object.freeze(['.opencode', 'opencode.json']), 'OPENCODE']),
  Object.freeze(['antigravity', Object.freeze(['.gemini', '.agents', '.agent']), '']),
  Object.freeze(['codex', Object.freeze([]), 'CODEX_CLI']),
]);

export const DEFAULT_ENFORCEMENT_MODE = 'enforce';
export const VALID_ENFORCEMENT_MODES = Object.freeze(['enforce', 'warn']);

const DEFAULT_CONTEXT_LIMIT_TOKENS = 80000;
const DEFAULT_FLASH_CONTEXT_LIMIT_TOKENS = 100000;
const DEFAULT_SUBAGENT_MODEL_STRATEGY = 'tiered';
const VALID_SUBAGENT_MODEL_STRATEGIES = new Set(['tiered', 'inherit']);

export const DEFAULT_OPTIONAL_MODULES = Object.freeze({
  finops: false,
  uiDesign: true,
  mutation: false,
  livingDocs: false,
});

const MODULE_KEY_MAP = Object.freeze(Object.assign(Object.create(null), {
  finops: 'finops',
  uidesign: 'uiDesign',
  'ui-design': 'uiDesign',
  mutation: 'mutation',
  livingdocs: 'livingDocs',
  'living-docs': 'livingDocs',
}));

function resolveCanonicalModuleKey(rawName) {
  const normalized = String(rawName ?? '').trim().toLowerCase();
  return Object.hasOwn(MODULE_KEY_MAP, normalized) ? MODULE_KEY_MAP[normalized] : '';
}

function readRawModuleFlag(container, canonicalKey) {
  if (!container || typeof container !== 'object') return undefined;
  if (Object.hasOwn(container, canonicalKey) && typeof container[canonicalKey] === 'boolean') {
    return container[canonicalKey];
  }
  if (canonicalKey === 'livingDocs' && Object.hasOwn(container, 'living-docs') && typeof container['living-docs'] === 'boolean') {
    return container['living-docs'];
  }
  if (canonicalKey === 'uiDesign' && Object.hasOwn(container, 'ui-design') && typeof container['ui-design'] === 'boolean') {
    return container['ui-design'];
  }
  return undefined;
}

/**
 * Verifica se um módulo (`finops`, `uiDesign`/`ui-design`, `mutation`, `livingDocs`/`living-docs`)
 * está habilitado em `harness.config.json` (`modules` ou alias `optionalModules`).
 * Default: `DEFAULT_OPTIONAL_MODULES[canonicalKey]` (`uiDesign: true`, demais `false`).
 * Exemplo: isOptionalModuleEnabled(config, 'uiDesign')
 * @param {Record<string, any> | null | undefined} config
 * @param {string} moduleName
 */
export function isOptionalModuleEnabled(config, moduleName) {
  const canonicalKey = resolveCanonicalModuleKey(moduleName);
  if (!canonicalKey) return false;
  const defaultValue = DEFAULT_OPTIONAL_MODULES[canonicalKey] ?? false;
  if (!config || typeof config !== 'object') return defaultValue;
  const fromModules = readRawModuleFlag(config.modules, canonicalKey);
  if (typeof fromModules === 'boolean') return fromModules;
  const fromOptional = readRawModuleFlag(config.optionalModules, canonicalKey);
  return typeof fromOptional === 'boolean' ? fromOptional : defaultValue;
}

/**
 * Combina módulos persistidos em `harness.config.json`, detecção FinOps legado (v2.3.0) e flags CLI `--with-*`.
 * Exemplo: resolveEffectiveModules({ existingConfig, cliOpts, hasLegacyFinops: true })
 * @param {{ existingConfig?: Record<string, any> | null; cliOpts?: Record<string, any>; hasLegacyFinops?: boolean }} [params]
 */
export function resolveEffectiveModules({ existingConfig = null, cliOpts = {}, hasLegacyFinops = false } = {}) {
  const persisted = {
    finops: isOptionalModuleEnabled(existingConfig, 'finops'),
    uiDesign: isOptionalModuleEnabled(existingConfig, 'uiDesign'),
    mutation: isOptionalModuleEnabled(existingConfig, 'mutation'),
    livingDocs: isOptionalModuleEnabled(existingConfig, 'livingDocs'),
  };
  const hasExplicitFinops = readRawModuleFlag(existingConfig?.modules, 'finops') !== undefined
    || readRawModuleFlag(existingConfig?.optionalModules, 'finops') !== undefined;
  return {
    finops: Boolean(cliOpts.withFinops || persisted.finops || (!hasExplicitFinops && hasLegacyFinops)),
    uiDesign: persisted.uiDesign,
    mutation: Boolean(cliOpts.withMutation || persisted.mutation),
    livingDocs: Boolean(cliOpts.withLivingDocs || persisted.livingDocs),
  };
}

/**
 * Resolve o modo de enforcement (`"enforce"` | `"warn"`) a partir de um objeto `harness.config.json`.
 * Fail-closed: valores ausentes, inválidos ou desconhecidos retornam sempre `"enforce"`.
 * Exemplo: resolveEnforcementMode(config) === 'warn'
 * @param {Record<string, any> | null | undefined} config
 * @returns {'enforce' | 'warn'}
 */
export function resolveEnforcementMode(config) {
  if (!config || typeof config !== 'object') return DEFAULT_ENFORCEMENT_MODE;
  const raw = typeof config.enforcement === 'string' ? config.enforcement.trim().toLowerCase() : '';
  return raw === 'warn' ? 'warn' : DEFAULT_ENFORCEMENT_MODE;
}

/**
 * Lê `harness.config.json` em `repoRoot` e retorna o modo de enforcement efetivo (`"enforce"` | `"warn"`).
 * Fail-closed: arquivo ausente ou JSON inválido retorna sempre `"enforce"`.
 * Exemplo: readEnforcementMode(process.cwd())
 * @param {string} repoRoot
 * @returns {'enforce' | 'warn'}
 */
export function readEnforcementMode(repoRoot) {
  if (!repoRoot) return DEFAULT_ENFORCEMENT_MODE;
  const cfgPath = path.join(repoRoot, 'harness.config.json');
  let configMode = DEFAULT_ENFORCEMENT_MODE;
  if (fs.existsSync(cfgPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, ''));
      configMode = resolveEnforcementMode(parsed);
    } catch {
      configMode = DEFAULT_ENFORCEMENT_MODE;
    }
  }
  if (configMode === 'warn') return 'warn';
  return readActiveWarnOverride(repoRoot).active ? 'warn' : DEFAULT_ENFORCEMENT_MODE;
}

function resolvePositiveSafeInt(container, key, fallback) {
  if (!container || !Object.hasOwn(container, key)) return fallback;
  const candidate = container[key];
  return Number.isSafeInteger(candidate) && candidate > 0 ? candidate : fallback;
}

/**
 * Resolve e sanitiza a configuração de orquestração (`orchestration`) a partir de `harness.config.json`.
 * Fail-safe: `contextLimitTokens` (default `80000`) e `flashContextLimitTokens` (default `100000`) exigem
 * safeInteger > 0 e `subagentModelStrategy` aceita exclusivamente `'tiered' | 'inherit'` (default `'tiered'`,
 * imune a chaves de `Object.prototype` — GF-01/GF-02).
 * Exemplo: resolveOrchestrationConfig(config)
 * @param {Record<string, any> | null | undefined} config
 * @returns {{ contextLimitTokens: number; flashContextLimitTokens: number; subagentModelStrategy: 'tiered' | 'inherit' }}
 */
export function resolveOrchestrationConfig(config) {
  const rawOrch = config && typeof config === 'object' && !Array.isArray(config) && Object.hasOwn(config, 'orchestration')
    ? config.orchestration
    : null;
  const orchObj = rawOrch && typeof rawOrch === 'object' && !Array.isArray(rawOrch) ? rawOrch : null;
  const contextLimitTokens = resolvePositiveSafeInt(orchObj, 'contextLimitTokens', DEFAULT_CONTEXT_LIMIT_TOKENS);
  const flashContextLimitTokens = resolvePositiveSafeInt(orchObj, 'flashContextLimitTokens', DEFAULT_FLASH_CONTEXT_LIMIT_TOKENS);
  const rawStrategy = orchObj && Object.hasOwn(orchObj, 'subagentModelStrategy') && typeof orchObj.subagentModelStrategy === 'string'
    ? orchObj.subagentModelStrategy.trim().toLowerCase()
    : '';
  const subagentModelStrategy = VALID_SUBAGENT_MODEL_STRATEGIES.has(rawStrategy)
    ? /** @type {'tiered' | 'inherit'} */ (rawStrategy)
    : DEFAULT_SUBAGENT_MODEL_STRATEGY;
  return { contextLimitTokens, flashContextLimitTokens, subagentModelStrategy };
}

/**
 * Lê `goldfish.strictSchema` em `harness.config.json` (default `false`, permitindo degradação segura com `--verdict-file` SHA-256).
 * @param {string} repoRoot
 * @returns {boolean}
 */
export function readGoldfishStrictSchema(repoRoot) {
  if (!repoRoot) return false;
  const cfgPath = path.join(repoRoot, 'harness.config.json');
  if (!fs.existsSync(cfgPath)) return false;
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, ''));
    return parsed?.goldfish?.strictSchema === true;
  } catch {
    return false;
  }
}

/**
 * Detecta o host agêntico Tier 1 (`claude` | `opencode` | `antigravity` | `codex`) a partir de marcadores no projeto ou variáveis de ambiente.
 * Retorna `''` quando nenhum marcador é encontrado, permitindo fallback contextual (`'all'` ou `'unknown'`).
 * Exemplo: detectIdeHostFromMarkers(repoRoot, process.env)
 * @param {string} targetDir
 * @param {Record<string, string | undefined>} [env]
 * @returns {string}
 */
export function detectIdeHostFromMarkers(targetDir, env = process.env) {
  for (const [hostName, markers, envVar] of IDE_HOST_MARKERS) {
    const markerFound = markers.some((rel) => fs.existsSync(path.join(targetDir, rel)));
    const envActive = Boolean(envVar && env[String(envVar)]);
    if (markerFound || envActive) return String(hostName);
  }
  return '';
}

function normalizeEntryComparePath(filePath) {
  try {
    const real = typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native(filePath) : fs.realpathSync(filePath);
    return process.platform === 'win32' ? real.toLowerCase() : real;
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'cli_entry_realpath_fallback', filePath, error: String(err) })}\n`);
    }
    const resolved = path.resolve(filePath);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  }
}

/**
 * Verifica de forma multiplataforma (Windows case-insensitive + symlinks/junctions) se o módulo ESM foi invocado diretamente como CLI.
 * Exemplo: if (isDirectCliExecution(import.meta.url)) runCli();
 * @param {string} importMetaUrl
 * @param {string} [argv1]
 * @returns {boolean}
 */
export function isDirectCliExecution(importMetaUrl, argv1 = process.argv[1]) {
  if (!argv1 || !importMetaUrl) return false;
  const selfPath = importMetaUrl.startsWith('file:') ? fileURLToPath(importMetaUrl) : importMetaUrl;
  return normalizeEntryComparePath(argv1) === normalizeEntryComparePath(selfPath);
}
