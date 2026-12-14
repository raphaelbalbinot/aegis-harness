import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { authenticateRequest } from './auth.js';
import { readJsonBody, sendJson, sendText } from './http-utils.js';
import { getInvoiceDownloadText, listInvoices } from './services/invoice-service.js';
import { cancelSubscription, createSubscription } from './services/subscription-service.js';
import { processPaymentWebhook } from './services/webhook-service.js';
import { BillFlowStore } from './store.js';
import type { PaymentWebhookEvent } from './types.js';

/** Creates the BillFlow HTTP server backed by the given store. */
export function createBillFlowServer(store = new BillFlowStore()): Server {
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    void handleRequest(store, req, res).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : 'INTERNAL_ERROR';
      sendJson(res, 500, { error: message });
    });
  });
}

async function handleRequest(
  store: BillFlowStore,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const method = req.method ?? 'GET';
  const url = new URL(req.url ?? '/', 'http://localhost');
  const pathname = url.pathname;

  if (method === 'GET' && pathname === '/health') {
    sendJson(res, 200, { status: 'ok', service: 'billflow-api' });
    return;
  }

  if (method === 'POST' && pathname === '/webhooks/payment') {
    const body = (await readJsonBody(req)) as Partial<PaymentWebhookEvent>;
    if (!body.id || !body.type || !body.invoiceId || !body.occurredAt) {
      sendJson(res, 400, { error: 'INVALID_WEBHOOK_PAYLOAD' });
      return;
    }
    const result = processPaymentWebhook(store, body as PaymentWebhookEvent);
    sendJson(res, 200, result);
    return;
  }

  const auth = authenticateRequest(req);
  if (!auth) {
    sendJson(res, 401, { error: 'UNAUTHORIZED' });
    return;
  }

  if (method === 'GET' && pathname === '/invoices') {
    sendJson(res, 200, { invoices: listInvoices(store, auth) });
    return;
  }

  const downloadMatch = /^\/invoices\/([^/]+)\/download$/.exec(pathname);
  if (method === 'GET' && downloadMatch) {
    try {
      const text = getInvoiceDownloadText(store, auth, downloadMatch[1]);
      sendText(res, 200, text);
    } catch (err: unknown) {
      if (err instanceof Error && err.message.startsWith('INVOICE_NOT_FOUND')) {
        sendJson(res, 404, { error: 'INVOICE_NOT_FOUND' });
        return;
      }
      throw err;
    }
    return;
  }

  if (method === 'POST' && pathname === '/subscriptions') {
    const body = (await readJsonBody(req)) as Record<string, unknown>;
    if (
      typeof body.customerName !== 'string' ||
      typeof body.customerEmail !== 'string' ||
      typeof body.planId !== 'string'
    ) {
      sendJson(res, 400, { error: 'INVALID_SUBSCRIPTION_PAYLOAD' });
      return;
    }
    try {
      const created = createSubscription(store, auth, {
        customerName: body.customerName,
        customerEmail: body.customerEmail,
        planId: body.planId,
      });
      sendJson(res, 201, created);
    } catch (err: unknown) {
      if (err instanceof Error && err.message.startsWith('PLAN_NOT_FOUND')) {
        sendJson(res, 404, { error: 'PLAN_NOT_FOUND' });
        return;
      }
      throw err;
    }
    return;
  }

  const cancelMatch = /^\/subscriptions\/([^/]+)\/cancel$/.exec(pathname);
  if (method === 'POST' && cancelMatch) {
    try {
      const updated = cancelSubscription(store, auth, cancelMatch[1]);
      sendJson(res, 200, { subscription: updated });
    } catch (err: unknown) {
      if (err instanceof Error && err.message.startsWith('SUBSCRIPTION_NOT_FOUND')) {
        sendJson(res, 404, { error: 'SUBSCRIPTION_NOT_FOUND' });
        return;
      }
      throw err;
    }
    return;
  }

  sendJson(res, 404, { error: 'NOT_FOUND' });
}
