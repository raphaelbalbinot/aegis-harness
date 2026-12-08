#!/usr/bin/env node
// @ts-check
/**
 * scripts/sync-finops-pricing.mjs — Sincronização Multi-Provedor via LiteLLM (Preços Diretos de Fornecedores)
 *
 * - Consulta o catálogo open-source da LiteLLM (`model_prices_and_context_window.json`) e opcionalmente
 *   `finops.customPricingUrl` (validado contra SSRF, GF-03).
 * - Faz merge não-destrutivo preservando entradas `locked: true` (oficiais Google).
 * - Usado tanto no Lazy Auto-Sync via código (cache local) quanto no GitHub Actions mensal (`--write-base`).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  assertSafePricingUrl,
  createSafeRecord,
  isBareTierAlias,
  loadPricingCatalog,
  normalizeCanonicalModelId,
  resolveDefaultCatalogPath,
  resolveModelPricing,
  sanitizeRatesBlock,
} from './finops-pricing-engine.mjs';

const __filename = fileURLToPath(import.meta.url);
const LITELLM_PRICING_URL = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';
const TOKENS_PER_MILLION = 1000000;
const FETCH_TIMEOUT_MS = 4000;
const MAX_PAYLOAD_BYTES = 10 * 1024 * 1024;
const COOLDOWN_MS = 24 * 60 * 60 * 1000;
const ROUND_PRECISION = 1000000;

function roundRate(rateUsd) {
  return Math.round(rateUsd * ROUND_PRECISION) / ROUND_PRECISION;
}

function inferModalityFromLiteLlm(entry) {
  const mode = String(entry?.mode || '').toLowerCase();
  if (mode.includes('image')) return 'image';
  if (mode.includes('audio') || mode.includes('speech')) return 'audio';
  if (mode.includes('video')) return 'video';
  return 'text';
}

function buildTierLabel(provider, canonicalId, modality) {
  if (modality === 'image') return `🎨 Image (${canonicalId})`;
  if (modality === 'audio') return `🔊 Audio (${canonicalId})`;
  if (modality === 'video') return `🎬 Video (${canonicalId})`;
  const labelProvider = provider ? provider.charAt(0).toUpperCase() + provider.slice(1) : 'Model';
  return `🔹 ${labelProvider} (${canonicalId})`;
}

function toRatePerMillion(rawPerToken) {
  const num = Number(rawPerToken);
  return Number.isFinite(num) && num >= 0 ? roundRate(num * TOKENS_PER_MILLION) : null;
}

function buildOver200kRates(rawEntry) {
  const input = toRatePerMillion(rawEntry.input_cost_per_token_above_200k_tokens);
  const output = toRatePerMillion(rawEntry.output_cost_per_token_above_200k_tokens);
  if (input === null || output === null) return undefined;
  const cacheRead = toRatePerMillion(rawEntry.cache_read_input_token_cost_above_200k_tokens) ?? input;
  return { input, cacheRead, output };
}

function convertSingleLiteLlmEntry(rawKey, rawEntry) {
  if (!rawEntry || typeof rawEntry !== 'object' || rawKey === 'sample_spec') return null;
  const canonicalId = normalizeCanonicalModelId(rawKey);
  const input = toRatePerMillion(rawEntry.input_cost_per_token);
  const output = toRatePerMillion(rawEntry.output_cost_per_token);
  if (!canonicalId || canonicalId.includes(' ') || input === null || output === null) return null;
  const cacheRead = toRatePerMillion(rawEntry.cache_read_input_token_cost) ?? input;
  const provider = String(rawEntry.litellm_provider ?? 'external').split('_')[0].toLowerCase();
  const modality = inferModalityFromLiteLlm(rawEntry);
  const over200k = buildOver200kRates(rawEntry);
  return {
    canonicalId,
    entry: {
      provider,
      modality,
      billingMode: 'token',
      tierLabel: buildTierLabel(provider, canonicalId, modality),
      rates: { input, cacheRead, output },
      ...(over200k ? { over200k } : {}),
    },
  };
}

/**
 * Converte o JSON bruto da LiteLLM em entradas canônicas `US$/1M tokens` (GF-03, GF-08).
 * @param {Record<string, any>} rawLiteLlm
 */
export function convertLiteLlmCatalog(rawLiteLlm) {
  const models = Object.create(null);
  for (const [key, value] of Object.entries(createSafeRecord(rawLiteLlm))) {
    const converted = convertSingleLiteLlmEntry(key, value);
    if (!converted) continue;
    const existing = models[converted.canonicalId];
    if (!existing || key.toLowerCase() === converted.canonicalId) {
      models[converted.canonicalId] = converted.entry;
    }
  }
  return models;
}

/**
 * Faz merge não-destrutivo de novos modelos sobre um catálogo base preservando `locked: true`.
 * @param {{ baseCatalog: Record<string, any>; incomingModels: Record<string, any>; updatedAt: string; curatedOnly?: boolean }} options
 */
export function mergePricingCatalogs({ baseCatalog, incomingModels, updatedAt, curatedOnly = false }) {
  const baseModels = createSafeRecord(baseCatalog?.models);
  const merged = Object.create(null);
  for (const [key, val] of Object.entries(baseModels)) {
    merged[key] = val;
  }
  for (const [key, incoming] of Object.entries(createSafeRecord(incomingModels))) {
    if (merged[key]?.locked) continue;
    if (curatedOnly && !merged[key]) continue;
    merged[key] = merged[key]
      ? { ...merged[key], rates: incoming.rates, ...(incoming.over200k ? { over200k: incoming.over200k } : {}) }
      : incoming;
  }
  return { ...baseCatalog, updatedAt, models: merged };
}

async function fetchJsonWithGuardrails(url, fetcher = fetch) {
  assertSafePricingUrl(url);
  const response = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response?.ok) {
    throw new Error(`HTTP ${response?.status ?? 'ERR'} ao consultar ${url}`);
  }
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_PAYLOAD_BYTES) {
    throw new RangeError(`Payload excede o limite de ${MAX_PAYLOAD_BYTES} bytes em ${url}`);
  }
  return JSON.parse(text);
}

function readCacheSafe(cachePath) {
  if (!fs.existsSync(cachePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(cachePath, 'utf8'));
  } catch {
    return null;
  }
}

function writeCacheSafe(cachePath, payload) {
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  fs.writeFileSync(cachePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

function mergeCustomCatalogInto(incomingModels, customRaw) {
  const customModels = customRaw?.models ? createSafeRecord(customRaw.models) : convertLiteLlmCatalog(customRaw);
  for (const [k, v] of Object.entries(customModels)) {
    if (v && typeof v === 'object') {
      incomingModels[k] = { ...createSafeRecord(v), rates: sanitizeRatesBlock(v.rates) };
    }
  }
}

/**
 * Executa a sincronização de preços a partir do feed LiteLLM (e `customPricingUrl` se configurado).
 * @param {{ rootDir?: string; writeBase?: boolean; dryRun?: boolean; fetcher?: typeof fetch; now?: Date }} [options]
 */
export async function syncFinOpsPricingAsync(options = {}) {
  const rootDir = options.rootDir ?? process.cwd();
  const now = options.now ?? new Date();
  const dateStr = now.toISOString().slice(0, 10);
  const monthStr = dateStr.slice(0, 7);
  const basePath = resolveDefaultCatalogPath(rootDir);
  const baseCatalog = basePath ? JSON.parse(fs.readFileSync(basePath, 'utf8')) : { schemaVersion: 1, models: {}, aliases: {} };
  const activeCatalog = loadPricingCatalog({ rootDir });
  const rawLiteLlm = await fetchJsonWithGuardrails(LITELLM_PRICING_URL, options.fetcher);
  const incomingModels = convertLiteLlmCatalog(rawLiteLlm);

  if (activeCatalog.customPricingUrl) {
    const customRaw = await fetchJsonWithGuardrails(activeCatalog.customPricingUrl, options.fetcher);
    mergeCustomCatalogInto(incomingModels, customRaw);
  }

  if (options.writeBase && basePath) {
    const updatedBase = mergePricingCatalogs({ baseCatalog, incomingModels, updatedAt: dateStr, curatedOnly: true });
    if (!options.dryRun) fs.writeFileSync(basePath, `${JSON.stringify(updatedBase, null, 2)}\n`, 'utf8');
    return { target: basePath, modelCount: Object.keys(updatedBase.models).length, updatedAt: dateStr, dryRun: Boolean(options.dryRun) };
  }

  const cachePath = path.join(rootDir, 'scratch', 'finops-pricing-cache.json');
  const cachePayload = { syncedAt: dateStr, syncedMonth: monthStr, lastAttemptAt: now.toISOString(), source: LITELLM_PRICING_URL, models: incomingModels };
  if (!options.dryRun) writeCacheSafe(cachePath, cachePayload);
  return { target: cachePath, modelCount: Object.keys(incomingModels).length, updatedAt: dateStr, dryRun: Boolean(options.dryRun) };
}

/**
 * Lazy Auto-Sync via código (GF-01): roda apenas em entrypoints CLI assíncronos quando vira o mês
 * ou aparece um modelo desconhecido, respeitando cooldown de 24h e `AEGIS_FINOPS_OFFLINE=1`.
 * @param {{ rootDir?: string; candidateModels?: string[]; noAutoSync?: boolean; fetcher?: typeof fetch; now?: Date }} [options]
 */
export async function ensurePricingSyncedAsync(options = {}) {
  if (options.noAutoSync || process.env.AEGIS_FINOPS_OFFLINE === '1') {
    return { synced: false, reason: 'offline' };
  }
  const rootDir = options.rootDir ?? process.cwd();
  const now = options.now ?? new Date();
  const currentMonth = now.toISOString().slice(0, 7);
  const cachePath = path.join(rootDir, 'scratch', 'finops-pricing-cache.json');
  const existingCache = readCacheSafe(cachePath);
  const lastAttemptMs = Date.parse(String(existingCache?.lastAttemptAt || ''));
  if (Number.isFinite(lastAttemptMs) && now.getTime() - lastAttemptMs < COOLDOWN_MS) {
    return { synced: false, reason: 'cooldown' };
  }
  const catalog = loadPricingCatalog({ rootDir });
  const hasUnknown = (options.candidateModels ?? [])
    .filter((m) => !isBareTierAlias(m))
    .some((m) => !resolveModelPricing(m, { catalog }).matched);
  const needsMonthly = existingCache?.syncedMonth !== currentMonth;
  if (!needsMonthly && !hasUnknown) {
    return { synced: false, reason: 'up-to-date' };
  }
  try {
    const result = await syncFinOpsPricingAsync({ rootDir, fetcher: options.fetcher, now });
    return { synced: true, reason: hasUnknown ? 'unknown-model' : 'monthly', ...result };
  } catch (err) {
    writeCacheSafe(cachePath, { ...(existingCache ?? {}), lastAttemptAt: now.toISOString(), lastError: String(err instanceof Error ? err.message : err) });
    return { synced: false, reason: 'error' };
  }
}

async function runCli() {
  const argv = process.argv.slice(2);
  const result = await syncFinOpsPricingAsync({
    writeBase: argv.includes('--write-base'),
    dryRun: argv.includes('--dry-run'),
  });
  process.stdout.write(`FinOps pricing sync (${result.dryRun ? 'dry-run' : 'ok'}): ${result.modelCount} modelos -> ${result.target}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli().catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
