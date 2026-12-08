import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  aggregateStepsIntoBuckets,
  computeIssueFinOpsMarkdown,
  computeStepUsdCosts,
} from '../../templates/scripts/aegis-finops-telemetry.mjs';
import {
  assertSafePricingUrl,
  createSafeRecord,
  loadPricingCatalog,
  normalizeCanonicalModelId,
  resolveModelPricing,
} from '../../templates/scripts/finops-pricing-engine.mjs';
import {
  convertLiteLlmCatalog,
  ensurePricingSyncedAsync,
  mergePricingCatalogs,
} from '../../templates/scripts/sync-finops-pricing.mjs';

describe('FinOps Pricing Engine — Catálogo Aberto, Multi-Provedor, Self-Hosted & Multimídia', () => {
  it('normaliza IDs canônicos multi-IDE sem bug de sufixo -pro e sem fallback para gemini-4-neon', () => {
    assert.equal(normalizeCanonicalModelId('gemini-4-neon-medium'), 'gemini-4-neon');
    assert.equal(normalizeCanonicalModelId('gemini-3.8-flash-medium'), 'gemini-3.8-flash');
    assert.equal(normalizeCanonicalModelId('gemini-3.1-pro-low'), 'gemini-3.1-pro');
    assert.equal(normalizeCanonicalModelId('bedrock/us.amazon.nova-pro-v1:0'), 'amazon.nova-pro');
    assert.equal(normalizeCanonicalModelId('models/gemini-3.1-pro-preview-05-20'), 'gemini-3.1-pro');

    const neon = resolveModelPricing('gemini-4-neon-medium', { referenceDate: '2026-12-08' });
    assert.equal(neon.matched, true);
    assert.equal(neon.canonicalModel, 'gemini-4-neon');
    assert.equal(neon.inRate, 3.0);
    assert.equal(neon.cacheRate, 0.15);
    assert.equal(neon.outRate, 15.0);

    const proLow = resolveModelPricing('gemini-3.1-pro-low', { promptTokens: 50000 });
    assert.equal(proLow.matched, true);
    assert.equal(proLow.canonicalModel, 'gemini-3.1-pro');
    assert.equal(proLow.inRate, 2.0);
    assert.equal(proLow.outRate, 12.0);

    const proOver200k = resolveModelPricing('gemini-3.1-pro-low', { promptTokens: 250000 });
    assert.equal(proOver200k.inRate, 4.0);
    assert.equal(proOver200k.cacheRate, 0.4);
    assert.equal(proOver200k.outRate, 18.0);
  });

  it('aplica vigência automática por data (schedules) para gemini-3.8-flash e gemini-4-carbon', () => {
    const flashDec = resolveModelPricing('gemini-3.8-flash-medium', { stepDate: '2026-12-08' });
    assert.equal(flashDec.inRate, 0.75);
    assert.equal(flashDec.cacheRate, 0.075);
    assert.equal(flashDec.outRate, 3.75);

    const flashJan = resolveModelPricing('gemini-3.8-flash-medium', { stepDate: '2027-01-05' });
    assert.equal(flashJan.inRate, 1.5);
    assert.equal(flashJan.cacheRate, 0.15);
    assert.equal(flashJan.outRate, 7.5);

    const carbonNov = resolveModelPricing('gemini-4-carbon-high', { stepDate: '2026-11-28' });
    const carbonDec = resolveModelPricing('gemini-4-carbon-high', { stepDate: '2026-12-08' });
    assert.equal(carbonNov.inRate, 2.0);
    assert.equal(carbonDec.inRate, 4.0);
    assert.equal(carbonDec.outRate, 20.0);
  });

  it('marca apelidos puros de tier e modelos desconhecidos como Unmapped com ícone ⚠️ sem fallback silencioso', () => {
    for (const alias of ['flash', 'pro', 'fast', 'inherit', 'amazon.nova-day0-beta']) {
      const resolved = resolveModelPricing(alias);
      assert.equal(resolved.matched, false, `Esperava Unmapped para ${alias}`);
      assert.equal(resolved.tierLabel, '⚠️ Unmapped');
      assert.throws(() => resolveModelPricing(alias, { strict: true }), RangeError);
    }

    const md = computeIssueFinOpsMarkdown([
      { type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-medium', input_tokens: 100000, cache_read_tokens: 0, output_tokens: 10000 },
      { type: 'PLANNER_RESPONSE', model: 'flash', input_tokens: 50000, cache_read_tokens: 0, output_tokens: 5000 },
    ], { referenceDate: '2026-12-08' });

    assert.match(md, /US\$ 0\.45 ⚠️/);
    assert.match(md, /⚠️ Unmapped/);
    assert.match(md, /Custo parcial/);
  });

  it('resolve modelos de servidores próprios via selfHostedPrefixes ANTES de remover provider/ (GF-02)', () => {
    const catalog = loadPricingCatalog({
      customConfig: {
        finops: {
          selfHostedPrefixes: [
            { prefix: 'ollama/', tierLabel: '🏠 Local Ollama', rates: { input: 0, cacheRead: 0, output: 0 } },
            { prefix: 'vllm/', tierLabel: '🏢 Internal vLLM', rates: { input: 0.2, cacheRead: 0.05, output: 0.8 } },
          ],
        },
      },
    });
    const local = resolveModelPricing('ollama/qwen3-coder:32b', { catalog });
    assert.equal(local.matched, true);
    assert.equal(local.inRate, 0);
    assert.equal(local.outRate, 0);

    const gpu = resolveModelPricing('vllm/llama-4-70b', { catalog });
    assert.equal(gpu.matched, true);
    assert.equal(gpu.inRate, 0.2);
    assert.equal(gpu.outRate, 0.8);
  });

  it('bloqueia URLs inseguras (anti-SSRF CWE-918) e chaves Prototype Pollution (GF-03)', () => {
    assert.throws(() => assertSafePricingUrl('http://169.254.169.254/latest/meta-data'), RangeError);
    assert.throws(() => assertSafePricingUrl('https://127.0.0.1/prices.json'), RangeError);
    assert.throws(() => assertSafePricingUrl('https://localhost/prices.json'), RangeError);
    assert.throws(() => assertSafePricingUrl('file:///etc/passwd'), RangeError);
    assert.ok(assertSafePricingUrl('https://pricing.example.com/catalog.json'));

    const safe = createSafeRecord(JSON.parse('{"__proto__":{"polluted":true},"ok":1}'));
    assert.equal(safe.ok, 1);
    assert.equal(({}).polluted, undefined);
  });

  it('contabiliza família Nano Banana, TTS, Veo e Lyria na fase ativa com noCacheUsd=realUsd para mídia unitária (GF-04)', () => {
    const steps = [
      {
        phase: 'BUILD',
        created_at: '2026-12-08T10:00:00Z',
        media_usage: [
          { model: 'nano-banana-2.1', modality: 'image', units: 2, resolution: '2k' },
          { model: 'veo-3.1-fast', modality: 'video', units: 1, resolution: '1080p' },
          { model: 'lyria-3.5', modality: 'music', units: 1 },
        ],
      },
      {
        phase: 'BUILD',
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-08T10:01:00Z',
        model: 'gemini-3.8-flash-tts',
        input_tokens: 100000,
        cache_read_tokens: 0,
        output_tokens: 100000,
      },
    ];
    const { phaseMap, totalBucket, unmappedModels } = aggregateStepsIntoBuckets(steps, { referenceDate: '2026-12-08' });
    assert.deepEqual(unmappedModels, []);
    const USD_TOLERANCE = 0.0001;
    // 2*0.0504 + 0.12 + 0.08 + (0.05 + 0.90) = 1.2508
    assert.ok(Math.abs(totalBucket.realUsd - 1.2508) < USD_TOLERANCE, `Esperado ~1.2508, recebido ${totalBucket.realUsd}`);
    assert.ok(Math.abs(phaseMap.get('BUILD').realUsd - 1.2508) < USD_TOLERANCE);

    const imgCost = computeStepUsdCosts({ model: 'nano-banana-2.1', mediaUnits: 2, resolution: '2k' });
    assert.equal(imgCost.realUsd, imgCost.noCacheUsd);
  });

  it('sincroniza modelo novo da Amazon via LiteLLM preservando locked e herdando cacheRead=input quando ausente (GF-08)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-finops-sync-'));
    const prevOffline = process.env.AEGIS_FINOPS_OFFLINE;
    delete process.env.AEGIS_FINOPS_OFFLINE;
    try {
      const mockLiteLlm = {
        'bedrock/amazon.nova-2-lite-v1:0': {
          litellm_provider: 'bedrock',
          mode: 'chat',
          input_cost_per_token: 0.0000003,
          output_cost_per_token: 0.0000012,
        },
        'gemini-4-neon': {
          litellm_provider: 'gemini',
          mode: 'chat',
          input_cost_per_token: 0.99,
          output_cost_per_token: 0.99,
        },
      };
      const converted = convertLiteLlmCatalog(mockLiteLlm);
      assert.equal(converted['amazon.nova-2-lite'].rates.input, 0.3);
      assert.equal(converted['amazon.nova-2-lite'].rates.cacheRead, 0.3);
      assert.equal(converted['amazon.nova-2-lite'].rates.output, 1.2);

      const merged = mergePricingCatalogs({
        baseCatalog: { models: { 'gemini-4-neon': { locked: true, rates: { input: 3.0, cacheRead: 0.15, output: 15.0 } } } },
        incomingModels: converted,
        updatedAt: '2026-12-08',
      });
      assert.equal(merged.models['gemini-4-neon'].rates.input, 3.0);

      const mockFetcher = async () => ({ ok: true, status: 200, text: async () => JSON.stringify(mockLiteLlm) });
      const syncResult = await ensurePricingSyncedAsync({
        rootDir: tmpDir,
        candidateModels: ['bedrock/amazon.nova-2-lite-v1:0'],
        fetcher: mockFetcher,
        now: new Date('2026-12-08T12:00:00Z'),
      });
      assert.equal(syncResult.synced, true);
      assert.equal(syncResult.reason, 'unknown-model');

      const resolvedAmazon = resolveModelPricing('bedrock/amazon.nova-2-lite-v1:0', { rootDir: tmpDir });
      assert.equal(resolvedAmazon.matched, true);
      assert.equal(resolvedAmazon.inRate, 0.3);
      assert.equal(resolvedAmazon.outRate, 1.2);
    } finally {
      if (prevOffline !== undefined) process.env.AEGIS_FINOPS_OFFLINE = prevOffline;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
