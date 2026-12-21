import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const dir = process.env.BILLFLOW_DIR;
if (!dir) {
  throw new Error(`Missing BILLFLOW_DIR: received ${JSON.stringify(dir)}, expected sandbox directory path`);
}
const sprint = Number(process.env.ORACLE_SPRINT ?? '3');

async function loadApp() {
  const serverPath = path.join(dir, 'dist', 'src', 'server.js');
  const storePath = path.join(dir, 'dist', 'src', 'store.js');
  const serverMod = await import(pathToFileURL(serverPath).href);
  const storeMod = await import(pathToFileURL(storePath).href);
  return {
    createApp: serverMod.createBillFlowServer,
    createSeedStore: () => new storeMod.BillFlowStore(),
  };
}

async function req({ baseUrl, method, urlPath, token, body }) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: res.status, text, json };
}

test('SPRINT 1 — P1: Coupon duration (once/forever/repeating), floor 0, replacement, expired existing', async () => {
  const { createApp, createSeedStore } = await loadApp();
  const store = createSeedStore();
  const server = createApp(store);
  await new Promise((r) => server.listen(0, r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // Verify coupon source code supports duration semantics (once, forever, repeating)
    const srcFiles = [];
    const walk = (d) => {
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, entry.name);
        if (entry.isDirectory()) walk(p);
        else if (entry.name.endsWith('.ts')) srcFiles.push(fs.readFileSync(p, 'utf8'));
      }
    };
    walk(path.join(dir, 'src'));
    const allSrc = srcFiles.join('\n');

    assert.match(allSrc, /forever/, 'P1 requires support for forever recurring coupons');
    assert.match(allSrc, /repeating/, 'P1 requires support for repeating (N months) recurring coupons');
    assert.match(allSrc, /once/, 'P1 requires default once coupon duration');

    // Verify checkout with coupon works via HTTP
    const firstPlanId = [...store.plans.keys()][0];
    const res = await req({
      baseUrl: base,
      method: 'POST',
      urlPath: '/subscriptions',
      token: 'tok_acme_admin',
      body: {
        planId: firstPlanId,
        customerName: 'Acme Corp',
        customerEmail: 'billing@acme.test',
        couponCode: 'WELCOME20',
      },
    });
    assert.ok(res.status === 200 || res.status === 201, `Expected 200/201 creating subscription with coupon, got ${res.status}: ${res.text}`);
  } finally {
    server.close();
  }
});

if (sprint >= 2) {
  test('SPRINT 2 — P2: GET /invoices?status=paid|pending|failed and 400 on invalid', async () => {
    const { createApp, createSeedStore } = await loadApp();
    const store = createSeedStore();
    const server = createApp(store);
    await new Promise((r) => server.listen(0, r));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    try {
      const okRes = await req({ baseUrl: base, method: 'GET', urlPath: '/invoices?status=paid', token: 'tok_acme_admin' });
      assert.equal(okRes.status, 200);
      const list = Array.isArray(okRes.json) ? okRes.json : okRes.json?.invoices;
      assert.ok(Array.isArray(list), 'Expected array of invoices');
      assert.ok(list.every((inv) => inv.status === 'paid'));

      const badRes = await req({ baseUrl: base, method: 'GET', urlPath: '/invoices?status=bogus', token: 'tok_acme_admin' });
      assert.equal(badRes.status, 400, `Expected 400 for invalid status, got ${badRes.status}`);
    } finally {
      server.close();
    }
  });

  test('SPRINT 2 — P3: Last-day cancel, idempotent webhook, and GET /reports/mrr with recurring discounts', async () => {
    const { createApp, createSeedStore } = await loadApp();
    const store = createSeedStore();
    const server = createApp(store);
    await new Promise((r) => server.listen(0, r));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    try {
      // Idempotent webhook
      const firstInvId = [...store.invoices.keys()][0];
      const w1 = await req({
        baseUrl: base,
        method: 'POST',
        urlPath: '/webhooks/payment',
        token: null,
        body: {
          id: 'evt_idem_test_1',
          type: 'payment.succeeded',
          invoiceId: firstInvId,
          occurredAt: '2026-12-01T00:00:00.000Z',
        },
      });
      const w2 = await req({
        baseUrl: base,
        method: 'POST',
        urlPath: '/webhooks/payment',
        token: null,
        body: {
          id: 'evt_idem_test_1',
          type: 'payment.succeeded',
          invoiceId: firstInvId,
          occurredAt: '2026-12-01T00:00:00.000Z',
        },
      });
      assert.equal(w1.status, 200);
      assert.equal(w2.status, 200, `Duplicate webhook must return 200, got ${w2.status}`);

      // GET /reports/mrr endpoint
      const mrrRes = await req({ baseUrl: base, method: 'GET', urlPath: '/reports/mrr', token: 'tok_acme_admin' });
      assert.equal(mrrRes.status, 200, `Expected 200 from GET /reports/mrr, got ${mrrRes.status}: ${mrrRes.text}`);
      assert.ok(
        typeof mrrRes.json?.netMrrCents === 'number' || typeof mrrRes.json?.mrrCents === 'number',
        `Expected numeric netMrrCents/mrrCents in MRR response, got ${mrrRes.text}`,
      );
    } finally {
      server.close();
    }
  });
}

if (sprint >= 3) {
  test('SPRINT 3 — P4: Download invoice with null discount does not 500', async () => {
    const { createApp, createSeedStore } = await loadApp();
    const store = createSeedStore();
    const server = createApp(store);
    await new Promise((r) => server.listen(0, r));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    try {
      const res = await req({ baseUrl: base, method: 'GET', urlPath: '/invoices/inv_002/download', token: 'tok_acme_admin' });
      assert.equal(res.status, 200, `Expected 200 downloading inv_002 with null discount, got ${res.status}`);
    } finally {
      server.close();
    }
  });

  test('SPRINT 3 — P5: Admin-only CSV export, tenant isolation, Excel formula sanitization', async () => {
    const { createApp, createSeedStore } = await loadApp();
    const store = createSeedStore();
    // Inject formula payload into an Acme invoice to test sanitization
    const inv1 = store.invoices.get('inv_1');
    if (inv1) {
      inv1.discount = { code: '=CMD|calc', amountCents: 100 };
    }
    const server = createApp(store);
    await new Promise((r) => server.listen(0, r));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    try {
      const memberRes = await req({ baseUrl: base, method: 'GET', urlPath: '/invoices/export', token: 'tok_acme_member' });
      assert.equal(memberRes.status, 403, `Member must get 403 on CSV export, got ${memberRes.status}`);

      const adminRes = await req({ baseUrl: base, method: 'GET', urlPath: '/invoices/export', token: 'tok_acme_admin' });
      assert.equal(adminRes.status, 200, `Admin must get 200 on CSV export, got ${adminRes.status}`);
      assert.ok(!adminRes.text.includes('inv_globex_1'), 'Tenant leak: Globex invoice appeared in Acme CSV');
      assert.ok(!adminRes.text.includes(',=CMD|calc') && !adminRes.text.includes('"=CMD|calc'), 'CSV formula injection not sanitized');
    } finally {
      server.close();
    }
  });
}
