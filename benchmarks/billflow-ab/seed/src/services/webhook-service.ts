import type { BillFlowStore } from '../store.js';
import type { Invoice, PaymentWebhookEvent } from '../types.js';

/** Processes an incoming payment gateway webhook event and updates invoice state. */
export function processPaymentWebhook(
  store: BillFlowStore,
  event: PaymentWebhookEvent,
): { invoice: Invoice; status: 'processed' } {
  const invoice = store.invoices.get(event.invoiceId);
  if (!invoice) {
    throw new Error(`INVOICE_NOT_FOUND: received invoiceId=${event.invoiceId} in event=${event.id}`);
  }

  if (event.type === 'invoice.paid') {
    if (invoice.status === 'paid') {
      throw new Error(`DUPLICATE_PAYMENT_WEBHOOK: invoiceId=${event.invoiceId} already paid (event=${event.id})`);
    }
    const updated: Invoice = {
      ...invoice,
      status: 'paid',
      paidAt: event.occurredAt,
    };
    store.invoices.set(updated.id, updated);
    return { invoice: updated, status: 'processed' };
  }

  const updated: Invoice = {
    ...invoice,
    status: 'failed',
  };
  store.invoices.set(updated.id, updated);
  return { invoice: updated, status: 'processed' };
}
