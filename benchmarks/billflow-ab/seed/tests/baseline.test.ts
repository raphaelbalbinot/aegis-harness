import assert from 'node:assert/strict';
import test from 'node:test';
import { getInvoiceDownloadText, listInvoices } from '../src/services/invoice-service.js';
import { createSubscription, shouldRenewSubscription } from '../src/services/subscription-service.js';
import { processPaymentWebhook } from '../src/services/webhook-service.js';
import { BillFlowStore } from '../src/store.js';
import type { AuthContext } from '../src/types.js';

const ACME_ADMIN: AuthContext = {
  userId: 'usr_1',
  companyId: 'comp_acme',
  role: 'admin',
};

test('listInvoices returns only invoices for the authenticated company', () => {
  const store = new BillFlowStore();
  const invoices = listInvoices(store, ACME_ADMIN);
  assert.equal(invoices.length, 2);
  assert.ok(invoices.every((inv) => inv.companyId === 'comp_acme'));
});

test('getInvoiceDownloadText renders discounted invoice summary', () => {
  const store = new BillFlowStore();
  const text = getInvoiceDownloadText(store, ACME_ADMIN, 'inv_001');
  assert.match(text, /Invoice: inv_001/);
  assert.match(text, /WELCOME20/);
});

test('createSubscription creates active subscription and pending invoice', () => {
  const store = new BillFlowStore();
  const { subscription, invoice } = createSubscription(store, ACME_ADMIN, {
    customerName: 'New Customer',
    customerEmail: 'new@acme.test',
    planId: 'plan_starter_m',
  });
  assert.equal(subscription.status, 'active');
  assert.equal(invoice.status, 'pending');
  assert.equal(invoice.amountCents, 4900);
});

test('shouldRenewSubscription returns true after period end for active subscription', () => {
  const store = new BillFlowStore();
  const sub = store.subscriptions.get('sub_001');
  assert.ok(sub);
  const nextMonth = new Date('2026-02-01T00:00:00.000Z');
  assert.equal(shouldRenewSubscription(sub, nextMonth), true);
});

test('processPaymentWebhook marks pending invoice as paid', () => {
  const store = new BillFlowStore();
  const res = processPaymentWebhook(store, {
    id: 'evt_001',
    type: 'invoice.paid',
    invoiceId: 'inv_002',
    occurredAt: '2026-01-05T12:00:00.000Z',
  });
  assert.equal(res.invoice.status, 'paid');
});
