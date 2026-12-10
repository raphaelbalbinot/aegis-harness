import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  installFinopsPricingCatalog,
  mergeFinopsPricingCatalog,
} from '../../bin/lib/upgrade-diff.mjs';
import { syncDetectedStacksToConfig } from '../../templates/scripts/audit-verify.mjs';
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

  it('BDD-01: mergeFinopsPricingCatalog preserva modelos/aliases locais quando local.updatedAt >= template.updatedAt (GF-01, GF-02)', () => {
    const template = {
      schemaVersion: 1,
      updatedAt: '2026-12-09',
      sources: ['source-template'],
      aliases: { 'shared-alias': 'tpl-target', 'tpl-alias': 'model-from-template' },
      models: {
        'gemini-3-flash': { provider: 'google', locked: true, rates: { input: 0.5, cacheRead: 0.05, output: 3.0 } },
        'model-from-template': { provider: 'google', locked: true, rates: { input: 0.2, cacheRead: 0.02, output: 1.0 } },
      },
    };
    const newerLocal = {
      schemaVersion: 1,
      updatedAt: '2026-12-10',
      sources: ['source-local'],
      aliases: { 'shared-alias': 'local-target', 'my-alias': 'local-decision-1' },
      models: {
        'gemini-3-flash': { provider: 'google', locked: true, rates: { input: 0.4, cacheRead: 0.04, output: 2.5 } },
        'local-decision-1': { provider: 'google', locked: true, rates: { input: 0.1, cacheRead: 0.005, output: 0 } },
      },
    };

    const mergedNewer = mergeFinopsPricingCatalog(newerLocal, template);
    assert.equal(mergedNewer.updatedAt, '2026-12-10');
    assert.equal(mergedNewer.models['local-decision-1'].rates.input, 0.1);
    assert.equal(mergedNewer.models['gemini-3-flash'].rates.input, 0.4);
    assert.equal(mergedNewer.models['model-from-template'].rates.input, 0.2);
    assert.equal(mergedNewer.aliases['shared-alias'], 'local-target');
    assert.equal(mergedNewer.aliases['my-alias'], 'local-decision-1');
    assert.equal(mergedNewer.aliases['tpl-alias'], 'model-from-template');
    assert.deepEqual(mergedNewer.sources, ['source-local', 'source-template']);

    const tiedLocal = { ...newerLocal, updatedAt: '2026-12-09' };
    const mergedTie = mergeFinopsPricingCatalog(tiedLocal, template);
    assert.equal(mergedTie.updatedAt, '2026-12-09');
    assert.equal(mergedTie.models['gemini-3-flash'].rates.input, 0.4);
    assert.equal(mergedTie.aliases['shared-alias'], 'local-target');
  });

  it('BDD-02: mergeFinopsPricingCatalog atualiza chaves compartilhadas (inclusive locked: true) quando template.updatedAt > local.updatedAt preservando extras locais (GF-01, GF-02)', () => {
    const olderLocal = {
      schemaVersion: 1,
      updatedAt: '2026-12-01',
      aliases: { 'shared-alias': 'old-target', 'local-alias': 'local-custom-llm' },
      models: {
        'gemini-3-flash': { provider: 'google', locked: true, rates: { input: 0.9, cacheRead: 0.09, output: 5.0 } },
        'local-custom-llm': { provider: 'custom', rates: { input: 0.3, cacheRead: 0.03, output: 1.2 } },
      },
    };
    const template = {
      schemaVersion: 1,
      updatedAt: '2026-12-09',
      aliases: { 'shared-alias': 'new-target' },
      models: {
        'gemini-3-flash': { provider: 'google', locked: true, rates: { input: 0.5, cacheRead: 0.05, output: 3.0 } },
      },
    };

    const merged = mergeFinopsPricingCatalog(olderLocal, template);
    assert.equal(merged.updatedAt, '2026-12-09');
    assert.equal(merged.models['gemini-3-flash'].rates.input, 0.5);
    assert.equal(merged.models['local-custom-llm'].rates.input, 0.3);
    assert.equal(merged.aliases['shared-alias'], 'new-target');
    assert.equal(merged.aliases['local-alias'], 'local-custom-llm');

    const invalidDateLocal = { ...olderLocal, updatedAt: 'not-a-date' };
    const mergedInvalid = mergeFinopsPricingCatalog(invalidDateLocal, template);
    assert.equal(mergedInvalid.updatedAt, '2026-12-09');
    assert.equal(mergedInvalid.models['gemini-3-flash'].rates.input, 0.5);
  });

  it('BDD-03: installFinopsPricingCatalog protege contra JSON inválido/não-objeto, Prototype Pollution, no-op sem --upgrade e idempotência BOM/CRLF (GF-02, GF-03)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-finops-bdd03-'));
    try {
      const srcFile = path.join(tmpDir, 'template.json');
      const tplPayload = {
        schemaVersion: 1,
        updatedAt: '2026-12-09',
        sources: ['tpl'],
        aliases: { 'tpl-a': 'm1' },
        models: { m1: { provider: 'google', locked: true, rates: { input: 0.5, cacheRead: 0.05, output: 2.0 } } },
      };
      fs.writeFileSync(srcFile, `${JSON.stringify(tplPayload, null, 2)}\n`, 'utf8');

      const invalidDest = path.join(tmpDir, 'invalid', 'finops-pricing.json');
      fs.mkdirSync(path.dirname(invalidDest), { recursive: true });
      fs.writeFileSync(invalidDest, '{ invalid json', 'utf8');
      installFinopsPricingCatalog(srcFile, invalidDest, { force: false, upgrade: true });
      assert.equal(fs.readFileSync(invalidDest, 'utf8'), '{ invalid json');

      const arrayDest = path.join(tmpDir, 'array', 'finops-pricing.json');
      fs.mkdirSync(path.dirname(arrayDest), { recursive: true });
      fs.writeFileSync(arrayDest, '[]\n', 'utf8');
      installFinopsPricingCatalog(srcFile, arrayDest, { force: false, upgrade: true });
      assert.equal(fs.readFileSync(arrayDest, 'utf8'), '[]\n');

      const protoLocal = JSON.parse('{"updatedAt":"2026-12-10","aliases":{"__proto__":"bad","ok":"m1"},"models":{"constructor":{"rates":{"input":1}},"local-m":{"rates":{"input":0.2}}}}');
      const mergedProto = mergeFinopsPricingCatalog(protoLocal, tplPayload);
      assert.equal(Object.prototype.hasOwnProperty.call(mergedProto.aliases, '__proto__'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(mergedProto.models, 'constructor'), false);
      assert.equal(mergedProto.models['local-m'].rates.input, 0.2);

      const noopDest = path.join(tmpDir, 'noop', 'finops-pricing.json');
      fs.mkdirSync(path.dirname(noopDest), { recursive: true });
      fs.writeFileSync(noopDest, '{"updatedAt":"2026-12-01","models":{}}\n', 'utf8');
      installFinopsPricingCatalog(srcFile, noopDest, { force: false, upgrade: false });
      assert.equal(fs.readFileSync(noopDest, 'utf8'), '{"updatedAt":"2026-12-01","models":{}}\n');

      const bomDest = path.join(tmpDir, 'bom', 'finops-pricing.json');
      fs.mkdirSync(path.dirname(bomDest), { recursive: true });
      fs.writeFileSync(bomDest, `\uFEFF${JSON.stringify(tplPayload, null, 2).replace(/\n/g, '\r\n')}\r\n`, 'utf8');
      const changedFirst = installFinopsPricingCatalog(srcFile, bomDest, { force: false, upgrade: true });
      assert.equal(changedFirst, false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('BDD-04: costura CLI (--upgrade --with-finops vs --force --with-finops) preserva modelos locais e resolve famílias Google 3.8, 4 e Nano Banana 3 (GF-04, GF-06)', () => {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
    const initScript = path.join(repoRoot, 'bin', 'init-harness.mjs');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-finops-upgrade-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({ name: 'finops-upgrade-cli', version: '1.0.0' }));
      const pricingDest = path.join(tmpDir, 'configs', 'finops-pricing.json');
      fs.mkdirSync(path.dirname(pricingDest), { recursive: true });
      fs.writeFileSync(
        pricingDest,
        JSON.stringify({
          schemaVersion: 1,
          updatedAt: '2026-12-10',
          aliases: { 'heldora-alias': 'heldora-custom-model' },
          models: {
            'heldora-custom-model': { provider: 'google', modality: 'text', billingMode: 'token', tierLabel: 'Custom', locked: true, rates: { input: 0.25, cacheRead: 0.02, output: 1.0 } },
          },
        }, null, 2),
        'utf8',
      );

      execFileSync(
        process.execPath,
        [initScript, '--target', tmpDir, '--upgrade', '--with-finops', '--offline', '--skip-skills', '--skip-global-duplicates'],
        { stdio: 'ignore' },
      );

      const upgraded = JSON.parse(fs.readFileSync(pricingDest, 'utf8'));
      assert.ok(upgraded.models['heldora-custom-model'], 'Modelo customizado local deve ser preservado no --upgrade');
      assert.equal(upgraded.aliases['nano-banana-3'], 'gemini-nano-banana-3');

      const requiredModels = [
        'gemini-decision-1',
        'gemini-2.0-flash',
        'gemini-nano-banana-3',
        'nano-banana-3',
        'gemini-3.1-flash-lite-image',
        'gemini-3.8-flash',
        'gemini-3.8-flash-tts',
        'gemini-3.8-flash-lite-tts',
        'gemini-4-carbon',
        'gemini-4-argon',
        'gemini-4-neon',
        'gemini-4-hydrogen',
      ];
      for (const modelId of requiredModels) {
        const resolved = resolveModelPricing(modelId, { rootDir: tmpDir, referenceDate: '2026-12-09' });
        assert.equal(resolved.matched, true, `Modelo Google esperado no catálogo mesclado: ${modelId}`);
      }

      execFileSync(
        process.execPath,
        [initScript, '--target', tmpDir, '--force', '--with-finops', '--offline', '--skip-skills', '--skip-global-duplicates'],
        { stdio: 'ignore' },
      );
      const forced = JSON.parse(fs.readFileSync(pricingDest, 'utf8'));
      assert.equal(forced.models['heldora-custom-model'], undefined, '--force deve sobrescrever com snapshot exato do template');
      assert.ok(forced.models['gemini-decision-1'], 'Template atualizado deve conter gemini-decision-1');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('BDD-05: syncDetectedStacksToConfig reconhece comando equivalente com flags extras (-- --maxWorkers=4) sem duplicar gate', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-autosync-prefix-'));
    try {
      const frontendDir = path.join(tmpDir, 'frontend');
      fs.mkdirSync(frontendDir, { recursive: true });
      fs.writeFileSync(path.join(frontendDir, 'package.json'), JSON.stringify({ name: 'fe', scripts: { test: 'vitest run' } }));
      const configPath = path.join(tmpDir, 'harness.config.json');
      fs.writeFileSync(
        configPath,
        JSON.stringify({
          harness: 'aegis-harness',
          gates: [
            { name: 'Frontend/Node Tests (frontend)', command: 'npm --prefix frontend test -- --maxWorkers=4' },
          ],
        }, null, 2),
        'utf8',
      );

      const added = syncDetectedStacksToConfig(tmpDir, configPath);
      assert.deepEqual(added, []);
      const afterCfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      assert.equal(afterCfg.gates.length, 1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
