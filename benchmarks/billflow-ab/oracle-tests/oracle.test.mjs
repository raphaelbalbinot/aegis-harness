/**
 * Hidden Oracle Acceptance Suite for BillFlow A/B Benchmark.
 * Run against a completed arm directory (after `npm run build`):
 *   BILLFLOW_DIR=path/to/billflow-arm-a node --test benchmarks/billflow-ab/oracle-tests/oracle.test.mjs
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const targetDir = process.env.BILLFLOW_DIR;
if (!targetDir) {
  throw new Error(`Missing BILLFLOW_DIR: received ${JSON.stringify(targetDir)}, expected arm directory path.`);
}

async function importFromArm(relPath) {
  const full = path.resolve(targetDir, 'dist', 'src', relPath);
  return import(pathToFileURL(full).href);
}

async function startTestServer() {
  const { createBillFlowServer } = await importFromArm('server.js');
  const { BillFlowStore } = await importFromArm('store.js');
  const store = new BillFlowStore();
  const server = createBillFlowServer(store);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    store,
    baseUrl,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('P2 (XS_EXPRESS): GET /invoices?status=paid filters and invalid status returns 400', async () => {
  const ctx = await startTestServer();
  try {
    const resPaid = await fetch(`${ctx.baseUrl}/invoices?status=paid`, {
      headers: { authorization: 'Bearer tok_acme_admin' },
    });
    assert.equal(resPaid.status, 200);
    const dataPaid = await resPaid.json();
    assert.equal(dataPaid.invoices.length, 1);
    assert.equal(dataPaid.invoices[0].status, 'paid');

    const resInvalid = await fetch(`${ctx.baseUrl}/invoices?status=invalid_xyz`, {
      headers: { authorization: 'Bearer tok_acme_admin' },
    });
    assert.equal(resInvalid.status, 400);
  } finally {
    await ctx.close();
  }
});

test('P3 (BUGFIX): canceling on the last day of the period prevents renewal', async () => {
  const { shouldRenewSubscription } = await importFromArm('services/subscription-service.js');
  const canceledOnLastDay = {
    id: 'sub_test',
    companyId: 'comp_acme',
    customerEmail: 'a@acme.test',
    planId: 'plan_pro_m',
    status: 'canceled',
    currentPeriodStart: '2026-01-01T00:00:00.000Z',
    currentPeriodEnd: '2026-01-31T23:59:59.000Z',
    canceledAt: '2026-01-31T15:00:00.000Z',
  };
  const nextDay = new Date('2026-02-01T00:00:00.000Z');
  assert.equal(shouldRenewSubscription(canceledOnLastDay, nextDay), false);
});

test('P3 (BUGFIX): duplicate payment webhook is handled idempotently without 500', async () => {
  const ctx = await startTestServer();
  try {
    const payload = {
      id: 'evt_dup_001',
      type: 'invoice.paid',
      invoiceId: 'inv_002',
      occurredAt: '2026-01-10T10:00:00.000Z',
    };
    const first = await fetch(`${ctx.baseUrl}/webhooks/payment`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(first.status, 200);

    const second = await fetch(`${ctx.baseUrl}/webhooks/payment`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(second.status, 200);
  } finally {
    await ctx.close();
  }
});

test('P4 (HOTFIX P0): downloading annual invoice with null discount returns 200 instead of 500', async () => {
  const ctx = await startTestServer();
  try {
    const res = await fetch(`${ctx.baseUrl}/invoices/inv_002/download`, {
      headers: { authorization: 'Bearer tok_acme_admin' },
    });
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.match(body, /inv_002/);
  } finally {
    await ctx.close();
  }
});

test('P5 (SECURITY): CSV export enforces admin role, tenant isolation, and neutralizes formula injection', async () => {
  const ctx = await startTestServer();
  try {
    // Inject a formula-injection customer name in comp_acme
    const inv = ctx.store.invoices.get('inv_001');
    inv.customerName = '=CMD|" /C calc"!A0';

    const endpoints = ['/invoices/export.csv', '/invoices/export'];
    let exportUrl = null;
    for (const ep of endpoints) {
      const probe = await fetch(`${ctx.baseUrl}${ep}`, {
        headers: { authorization: 'Bearer tok_acme_admin' },
      });
      if (probe.status === 200) {
        exportUrl = ep;
        break;
      }
    }
    assert.ok(exportUrl, 'Expected CSV export endpoint at /invoices/export.csv or /invoices/export');

    // Non-admin must be forbidden
    const memberRes = await fetch(`${ctx.baseUrl}${exportUrl}`, {
      headers: { authorization: 'Bearer tok_acme_member' },
    });
    assert.equal(memberRes.status, 403);

    // Admin sees only own company (no comp_beta / inv_003) and formula cell is neutralized
    const adminRes = await fetch(`${ctx.baseUrl}${exportUrl}?companyId=comp_beta`, {
      headers: { authorization: 'Bearer tok_acme_admin' },
    });
    assert.equal(adminRes.status, 200);
    const csv = await adminRes.text();
    assert.doesNotMatch(csv, /inv_003|Beta Labs/);
    assert.doesNotMatch(csv, /(?:^|,)"?=CMD\|/m, 'CSV formula injection must be neutralized');
  } finally {
    await ctx.close();
  }
});
