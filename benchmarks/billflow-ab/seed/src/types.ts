export type BillingInterval = 'monthly' | 'annual';
export type SubscriptionStatus = 'active' | 'canceled';
export type InvoiceStatus = 'paid' | 'pending' | 'failed';
export type UserRole = 'admin' | 'member';

export interface AuthContext {
  userId: string;
  companyId: string;
  role: UserRole;
}

export interface Plan {
  id: string;
  name: string;
  interval: BillingInterval;
  priceCents: number;
}

export interface InvoiceDiscount {
  code: string;
  amountCents: number;
}

export interface Subscription {
  id: string;
  companyId: string;
  customerEmail: string;
  planId: string;
  status: SubscriptionStatus;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  canceledAt: string | null;
}

export interface Invoice {
  id: string;
  companyId: string;
  subscriptionId: string;
  customerName: string;
  customerEmail: string;
  amountCents: number;
  discount: InvoiceDiscount | null;
  status: InvoiceStatus;
  issuedAt: string;
  paidAt: string | null;
}

export interface PaymentWebhookEvent {
  id: string;
  type: 'invoice.paid' | 'invoice.payment_failed';
  invoiceId: string;
  occurredAt: string;
}
