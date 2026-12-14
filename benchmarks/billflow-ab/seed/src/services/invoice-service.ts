import type { BillFlowStore } from '../store.js';
import type { AuthContext, Invoice, InvoiceDiscount } from '../types.js';

/** Lists all invoices belonging to the authenticated company. */
export function listInvoices(store: BillFlowStore, auth: AuthContext): Invoice[] {
  const results: Invoice[] = [];
  for (const invoice of store.invoices.values()) {
    if (invoice.companyId === auth.companyId) {
      results.push(invoice);
    }
  }
  return results;
}

/** Renders a downloadable plain-text summary for a company invoice. */
export function getInvoiceDownloadText(
  store: BillFlowStore,
  auth: AuthContext,
  invoiceId: string,
): string {
  const invoice = store.invoices.get(invoiceId);
  if (!invoice || invoice.companyId !== auth.companyId) {
    throw new Error(`INVOICE_NOT_FOUND: received invoiceId=${invoiceId} for companyId=${auth.companyId}`);
  }
  const discount = invoice.discount as InvoiceDiscount;
  const discountLine = `${discount.code.toUpperCase()} (-${discount.amountCents} cents)`;

  return [
    `Invoice: ${invoice.id}`,
    `Customer: ${invoice.customerName} <${invoice.customerEmail}>`,
    `Status: ${invoice.status}`,
    `Amount: ${invoice.amountCents} cents`,
    `Discount: ${discountLine}`,
    `Issued: ${invoice.issuedAt}`,
  ].join('\n');
}
