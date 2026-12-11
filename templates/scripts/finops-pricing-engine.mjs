#!/usr/bin/env node
// @ts-check
/**
 * scripts/finops-pricing-engine.mjs — Motor Síncrono de Catálogo e Precificação FinOps
 *
 * 100% síncrono e offline-only (GF-01): lê apenas arquivos locais em camadas
 * (catálogo base -> cache auto-sync -> catálogo externo -> harness.config.json),
 * sem fallback silencioso e com guardrails anti-SSRF / anti-Prototype Pollution (GF-02, GF-03, GF-05).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CONTEXT_TIER_THRESHOLD_TOKENS = 200000;
const MS_PER_DAY = 86400000;
const DEFAULT_STALE_DAYS = 30;
const ISO_DATE_LENGTH = 10;
const BARE_TIER_ALIASES = Object.freeze(['', 'flash', 'flash_lite', 'flash-lite', 'pro', 'fast', 'inherit', 'unknown']);
const FORBIDDEN_KEYS = Object.freeze(['__proto__', 'constructor', 'prototype']);
const BLOCKED_HOSTS = Object.freeze(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]', '169.254.169.254', '169.254.170.2', 'metadata.google.internal']);

/**
 * Cria um objeto sem protótipo copiando apenas chaves seguras (anti-Prototype Pollution, GF-03).
 * @param {unknown} rawObj
 * @returns {Record<string, any>}
 */
export function createSafeRecord(rawObj) {
  const safe = Object.create(null);
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) return safe;
  for (const [key, value] of Object.entries(rawObj)) {
    if (!FORBIDDEN_KEYS.includes(key)) safe[key] = value;
  }
  return safe;
}

/**
 * Valida se um valor numérico de tarifa é finito e não-negativo (GF-03).
 * @param {unknown} value
 * @returns {number | null}
 */
function parseValidRate(value) {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function sanitizeUnitRateMap(rawMap) {
  const unitMap = Object.create(null);
  for (const [k, v] of Object.entries(createSafeRecord(rawMap))) {
    const parsed = parseValidRate(v);
    if (parsed !== null) unitMap[k.toLowerCase()] = parsed;
  }
  return unitMap;
}

/**
 * Sanitiza um bloco de tarifas (`input`, `cacheRead`, `output`, `imageOutput`, `videoOutput`, `unit`, `perSecond`).
 * @param {unknown} rawRates
 */
export function sanitizeRatesBlock(rawRates) {
  const safe = createSafeRecord(rawRates);
  const input = parseValidRate(safe.input) ?? 0;
  const cacheRead = parseValidRate(safe.cacheRead) ?? input;
  const output = parseValidRate(safe.output) ?? 0;
  const result = { input, cacheRead, output };
  const imgOut = parseValidRate(safe.imageOutput);
  if (imgOut !== null) result.imageOutput = imgOut;
  const vidOut = parseValidRate(safe.videoOutput);
  if (vidOut !== null) result.videoOutput = vidOut;
  if (safe.unit && typeof safe.unit === 'object') result.unit = sanitizeUnitRateMap(safe.unit);
  if (safe.perSecond && typeof safe.perSecond === 'object') result.perSecond = sanitizeUnitRateMap(safe.perSecond);
  return result;
}

const PRIVATE_IP_REGEX = /^(?:127\.|169\.254\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|\[?(?:::1|::|::ffff:|fe80:|fc|fd))/i;

/**
 * Valida `customPricingUrl` contra SSRF (CWE-918): apenas `https://` e bloqueio de loopback/link-local/IPv6-mapped/privado (GF-03, GF2-01).
 * @param {string} rawUrl
 * @returns {URL}
 */
export function assertSafePricingUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl));
  } catch {
    throw new RangeError(`customPricingUrl inválida: ${JSON.stringify(rawUrl)}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new RangeError(`customPricingUrl deve usar https:// (recebido ${parsed.protocol})`);
  }
  const host = parsed.hostname.toLowerCase();
  const isBlocked = BLOCKED_HOSTS.includes(host)
    || PRIVATE_IP_REGEX.test(host)
    || host.endsWith('.local')
    || host.endsWith('.internal');
  if (isBlocked) {
    throw new RangeError(`customPricingUrl bloqueada por política anti-SSRF: ${host}`);
  }
  return parsed;
}

/**
 * Indica se o nome informado é vazio ou apenas um apelido genérico de tier do DAG (`flash`, `pro`, etc.).
 * @param {unknown} rawModel
 * @returns {boolean}
 */
export function isBareTierAlias(rawModel) {
  return BARE_TIER_ALIASES.includes(String(rawModel ?? '').trim().toLowerCase());
}

/**
 * Remove prefixos de provedor/roteador/região e sufixos de esforço/versão/preview de forma iterativa (GF-02).
 * Exemplo: `bedrock/us.amazon.nova-pro-v1:0` -> `amazon.nova-pro`; `gemini-3.1-pro-low` -> `gemini-3.1-pro`.
 * @param {unknown} rawModel
 * @returns {string}
 */
export function normalizeCanonicalModelId(rawModel) {
  let id = String(rawModel ?? '').trim().toLowerCase();
  if (!id) return '';
  id = id.replace(/^(?:models|vertex_ai|bedrock|google|anthropic|openai|azure|openrouter)\//, '');
  if (id.includes('/')) {
    id = id.slice(id.lastIndexOf('/') + 1);
  }
  id = id.replace(/^(?:us|eu|ap|global)\./, '');
  id = id.replace(/-v\d+:\d+$/, '').replace(/:\d+$/, '');
  let prev = '';
  while (prev !== id) {
    prev = id;
    id = id
      .replace(/-(?:minimal|low|medium|high)$/, '')
      .replace(/-preview(?:-\d{2}-\d{2}|-\d{4}-\d{2}-\d{2})?$/, '')
      .replace(/-\d{8}$/, '');
  }
  return id;
}

function readJsonFileSafe(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

/**
 * Resolve o caminho do catálogo base (`configs/finops-pricing.json` ou `templates/configs/finops-pricing.json`),
 * suportando scripts instalados em `scripts/`, `templates/scripts/`, `.agents/scripts/` e `.agent/scripts/` (GF-02, GF-11).
 * @param {string} [rootDir]
 * @param {string} [scriptDir]
 * @returns {string | null}
 */
export function resolveDefaultCatalogPath(rootDir, scriptDir = __dirname) {
  const parentDir = path.resolve(scriptDir, '..');
  const grandParentDir = path.resolve(scriptDir, '..', '..');
  const searchRoots = [rootDir, parentDir, grandParentDir].filter(Boolean);
  const candidates = searchRoots.flatMap((dir) => [
    path.join(dir, 'configs', 'finops-pricing.json'),
    path.join(dir, 'templates', 'configs', 'finops-pricing.json'),
  ]);
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

function mergeModelsInto(targetModels, rawModels, { respectLocked = false } = {}) {
  for (const [key, entry] of Object.entries(createSafeRecord(rawModels))) {
    if (!entry || typeof entry !== 'object') continue;
    const lowerKey = key.toLowerCase();
    if (respectLocked && targetModels[lowerKey]?.locked) continue;
    targetModels[lowerKey] = {
      provider: String(entry.provider ? entry.provider : 'custom'),
      modality: String(entry.modality ? entry.modality : 'text'),
      billingMode: String(entry.billingMode ? entry.billingMode : 'token'),
      tierLabel: String(entry.tierLabel ? entry.tierLabel : `🔹 ${key}`),
      locked: Boolean(entry.locked),
      rates: sanitizeRatesBlock(entry.rates),
      over200k: entry.over200k ? sanitizeRatesBlock(entry.over200k) : null,
      schedules: Array.isArray(entry.schedules)
        ? entry.schedules
            .filter((s) => s && typeof s.effectiveFrom === 'string' && s.rates)
            .map((s) => ({ effectiveFrom: s.effectiveFrom, rates: sanitizeRatesBlock(s.rates) }))
        : [],
    };
  }
}

function mergeAliasesInto(targetAliases, rawAliases) {
  for (const [alias, target] of Object.entries(createSafeRecord(rawAliases))) {
    if (typeof target === 'string' && target.trim()) {
      targetAliases[alias.toLowerCase()] = target.trim().toLowerCase();
    }
  }
}

function sanitizeSelfHostedPrefixes(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .filter((item) => item && typeof item.prefix === 'string' && item.prefix.trim())
    .map((item) => ({
      prefix: item.prefix.trim().toLowerCase(),
      provider: 'self-hosted',
      modality: String(item.modality ? item.modality : 'text'),
      billingMode: String(item.billingMode ? item.billingMode : 'token'),
      tierLabel: String(item.tierLabel ? item.tierLabel : `🏠 Self-Hosted (${item.prefix})`),
      rates: sanitizeRatesBlock(item.rates),
    }));
}

function applyCatalogLayer({ models, aliases, layer, respectLocked = false }) {
  if (!layer) return;
  if (layer.models) mergeModelsInto(models, layer.models, { respectLocked });
  if (layer.aliases) mergeAliasesInto(aliases, layer.aliases);
}

/**
 * Carrega e mescla o catálogo FinOps de forma 100% síncrona e pura em camadas locais (GF-01, GF-05).
 * @param {{ rootDir?: string; catalogPath?: string; cachePath?: string; customConfig?: Record<string, any> }} [options]
 */
export function loadPricingCatalog(options = {}) {
  const rootDir = options.rootDir ?? process.cwd();
  const baseJson = readJsonFileSafe(options.catalogPath ?? resolveDefaultCatalogPath(rootDir)) ?? {};
  const cacheJson = readJsonFileSafe(options.cachePath ?? path.join(rootDir, 'scratch', 'finops-pricing-cache.json'));
  const harnessJson = options.customConfig ?? readJsonFileSafe(path.join(rootDir, 'harness.config.json')) ?? {};
  const finopsCfg = createSafeRecord(harnessJson.finops);
  const envCatalogPath = process.env.AEGIS_FINOPS_PRICING_PATH;
  const cfgCatalogPath = typeof finopsCfg.pricingCatalogPath === 'string' ? finopsCfg.pricingCatalogPath : null;
  const externalPath = envCatalogPath && envCatalogPath.trim() ? envCatalogPath.trim() : cfgCatalogPath;
  const externalJson = externalPath ? readJsonFileSafe(path.resolve(rootDir, externalPath)) : null;

  const models = Object.create(null);
  const aliases = Object.create(null);
  applyCatalogLayer({ models, aliases, layer: baseJson });
  applyCatalogLayer({ models, aliases, layer: cacheJson, respectLocked: true });
  applyCatalogLayer({ models, aliases, layer: externalJson });
  applyCatalogLayer({ models, aliases, layer: { models: finopsCfg.modelPricing, aliases: finopsCfg.aliases } });

  return {
    updatedAt: String(cacheJson?.syncedAt ?? baseJson.updatedAt ?? ''),
    staleAfterDays: Number(baseJson.staleAfterDays) > 0 ? Number(baseJson.staleAfterDays) : DEFAULT_STALE_DAYS,
    customPricingUrl: typeof finopsCfg.customPricingUrl === 'string' ? finopsCfg.customPricingUrl : null,
    selfHostedPrefixes: sanitizeSelfHostedPrefixes(finopsCfg.selfHostedPrefixes),
    models,
    aliases,
  };
}

function selectEffectiveRates(entry, { stepDate, promptTokens }) {
  let rates = entry.rates;
  const isoDate = String(stepDate ? stepDate : new Date().toISOString()).slice(0, ISO_DATE_LENGTH);
  if (Array.isArray(entry.schedules) && entry.schedules.length > 0) {
    const sorted = [...entry.schedules].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    for (const sched of sorted) {
      if (isoDate >= sched.effectiveFrom) rates = sched.rates;
    }
  }
  if (entry.over200k && Number(promptTokens ?? 0) > CONTEXT_TIER_THRESHOLD_TOKENS) {
    rates = entry.over200k;
  }
  return rates;
}

function buildResolvedPricing(canonicalModel, entry, context) {
  const rates = selectEffectiveRates(entry, context);
  return {
    matched: true,
    canonicalModel,
    provider: entry.provider,
    modality: entry.modality,
    billingMode: entry.billingMode,
    tierLabel: entry.tierLabel,
    inRate: rates.input,
    cacheRate: rates.cacheRead,
    outRate: rates.output,
    imageOutRate: rates.imageOutput ?? rates.output,
    videoOutRate: rates.videoOutput ?? rates.output,
    unitRates: rates.unit ?? null,
    perSecondRates: rates.perSecond ?? null,
  };
}

function resolveFallbackModelName(canonicalModel, rawModel) {
  if (canonicalModel) return canonicalModel;
  if (rawModel) return rawModel;
  return 'unknown';
}

function buildUnmappedPricing(canonicalModel, rawModel, strict) {
  const label = rawModel ? rawModel : canonicalModel;
  if (strict) {
    throw new RangeError(`Modelo sem precificação mapeada no catálogo FinOps: "${label}"`);
  }
  return {
    matched: false,
    canonicalModel: resolveFallbackModelName(canonicalModel, rawModel),
    provider: 'unmapped',
    modality: 'text',
    billingMode: 'token',
    tierLabel: '⚠️ Unmapped',
    inRate: 0,
    cacheRate: 0,
    outRate: 0,
    imageOutRate: 0,
    videoOutRate: 0,
    unitRates: null,
    perSecondRates: null,
  };
}

/**
 * Resolve a tabela de tarifas exata para `modelName` sem fallback silencioso (GF-02).
 * @param {string} modelName
 * @param {{ catalog?: ReturnType<typeof loadPricingCatalog>; rootDir?: string; stepDate?: string; referenceDate?: string; promptTokens?: number; strict?: boolean }} [options]
 */
export function resolveModelPricing(modelName, options = {}) {
  const catalog = options.catalog ?? loadPricingCatalog({ rootDir: options.rootDir });
  const raw = String(modelName ?? '').trim().toLowerCase();
  const preferredDate = options.stepDate ?? options.referenceDate;
  const resolvedDate = preferredDate ? preferredDate : new Date().toISOString();
  const context = { stepDate: resolvedDate, promptTokens: options.promptTokens ?? 0 };
  if (isBareTierAlias(raw)) {
    return buildUnmappedPricing(raw ? raw : 'unknown', raw, Boolean(options.strict));
  }
  const directKey = catalog.aliases[raw] ?? raw;
  if (catalog.models[directKey]) {
    return buildResolvedPricing(directKey, catalog.models[directKey], context);
  }
  const selfHosted = catalog.selfHostedPrefixes.find((item) => raw.startsWith(item.prefix));
  if (selfHosted) {
    return buildResolvedPricing(raw, selfHosted, context);
  }
  const canonical = normalizeCanonicalModelId(raw);
  const resolvedKey = catalog.aliases[canonical] ?? canonical;
  if (catalog.models[resolvedKey]) {
    return buildResolvedPricing(resolvedKey, catalog.models[resolvedKey], context);
  }
  return buildUnmappedPricing(canonical, raw, Boolean(options.strict));
}

/**
 * Verifica se o catálogo ultrapassou `staleAfterDays` em relação a `referenceDate`.
 * @param {{ updatedAt?: string; staleAfterDays?: number }} catalog
 * @param {Date | string} [referenceDate]
 */
export function isCatalogStale(catalog, referenceDate = new Date()) {
  const refMs = referenceDate instanceof Date ? referenceDate.getTime() : Date.parse(String(referenceDate));
  const updatedMs = Date.parse(String(catalog?.updatedAt ?? ''));
  if (!Number.isFinite(refMs) || !Number.isFinite(updatedMs)) {
    return { stale: true, ageDays: null, updatedAt: catalog?.updatedAt ? catalog.updatedAt : null };
  }
  const ageDays = Math.max(0, Math.floor((refMs - updatedMs) / MS_PER_DAY));
  const threshold = Number(catalog?.staleAfterDays) > 0 ? Number(catalog.staleAfterDays) : DEFAULT_STALE_DAYS;
  return { stale: ageDays > threshold, ageDays, updatedAt: String(catalog.updatedAt).slice(0, ISO_DATE_LENGTH) };
}
