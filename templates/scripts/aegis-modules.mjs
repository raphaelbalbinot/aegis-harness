#!/usr/bin/env node
// @ts-check
/**
 * templates/scripts/aegis-modules.mjs — Resolução Canônica de Módulos Opt-in do Aegis Harness
 *
 * Centraliza a leitura e normalização de `modules` / `optionalModules` em `harness.config.json`
 * (finops, hallmark, mutation, livingDocs) com fallback fail-safe `false` para repos legados.
 */

export const DEFAULT_OPTIONAL_MODULES = Object.freeze({
  finops: false,
  hallmark: false,
  mutation: false,
  livingDocs: false,
});

const MODULE_KEY_MAP = Object.freeze(Object.assign(Object.create(null), {
  finops: 'finops',
  hallmark: 'hallmark',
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
  return undefined;
}

/**
 * Verifica se um módulo opt-in (`finops`, `hallmark`, `mutation`, `livingDocs`/`living-docs`)
 * está habilitado em `harness.config.json` (`modules` ou alias `optionalModules`). Default: `false`.
 * Exemplo: isOptionalModuleEnabled(config, 'hallmark')
 * @param {Record<string, any> | null | undefined} config
 * @param {string} moduleName
 */
export function isOptionalModuleEnabled(config, moduleName) {
  const canonicalKey = resolveCanonicalModuleKey(moduleName);
  if (!canonicalKey || !config || typeof config !== 'object') return false;
  const fromModules = readRawModuleFlag(config.modules, canonicalKey);
  if (typeof fromModules === 'boolean') return fromModules;
  const fromOptional = readRawModuleFlag(config.optionalModules, canonicalKey);
  return typeof fromOptional === 'boolean' ? fromOptional : false;
}

/**
 * Combina módulos persistidos em `harness.config.json`, detecção FinOps legado (v2.3.0) e flags CLI `--with-*`.
 * Exemplo: resolveEffectiveModules({ existingConfig, cliOpts, hasLegacyFinops: true })
 * @param {{ existingConfig?: Record<string, any> | null; cliOpts?: Record<string, any>; hasLegacyFinops?: boolean }} [params]
 */
export function resolveEffectiveModules({ existingConfig = null, cliOpts = {}, hasLegacyFinops = false } = {}) {
  const persisted = {
    finops: isOptionalModuleEnabled(existingConfig, 'finops'),
    hallmark: isOptionalModuleEnabled(existingConfig, 'hallmark'),
    mutation: isOptionalModuleEnabled(existingConfig, 'mutation'),
    livingDocs: isOptionalModuleEnabled(existingConfig, 'livingDocs'),
  };
  const hasExplicitFinops = readRawModuleFlag(existingConfig?.modules, 'finops') !== undefined
    || readRawModuleFlag(existingConfig?.optionalModules, 'finops') !== undefined;
  return {
    finops: Boolean(cliOpts.withFinops || persisted.finops || (!hasExplicitFinops && hasLegacyFinops)),
    hallmark: Boolean(cliOpts.withHallmark || persisted.hallmark),
    mutation: Boolean(cliOpts.withMutation || persisted.mutation),
    livingDocs: Boolean(cliOpts.withLivingDocs || persisted.livingDocs),
  };
}
