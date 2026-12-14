import { randomUUID } from 'node:crypto';
import type { BillFlowStore } from '../store.js';
import type { AuthContext, Invoice, Subscription } from '../types.js';

export interface CreateSubscriptionInput {
  customerName: string;
  customerEmail: string;
  planId: string;
}

/** Creates a new subscription and its initial pending invoice. */
export function createSubscription(
  store: BillFlowStore,
  auth: AuthContext,
  input: CreateSubscriptionInput,
  now = new Date(),
): { subscription: Subscription; invoice: Invoice } {
  const plan = store.plans.get(input.planId);
  if (!plan) {
    throw new Error(`PLAN_NOT_FOUND: received planId=${input.planId}`);
  }

  const start = new Date(now);
  const end = new Date(now);
  if (plan.interval === 'annual') {
    end.setUTCFullYear(end.getUTCFullYear() + 1);
  } else {
    end.setUTCMonth(end.getUTCMonth() + 1);
  }

  const subscription: Subscription = {
    id: `sub_${randomUUID().slice(0, 8)}`,
    companyId: auth.companyId,
    customerEmail: input.customerEmail,
    planId: plan.id,
    status: 'active',
    currentPeriodStart: start.toISOString(),
    currentPeriodEnd: end.toISOString(),
    canceledAt: null,
  };

  const invoice: Invoice = {
    id: `inv_${randomUUID().slice(0, 8)}`,
    companyId: auth.companyId,
    subscriptionId: subscription.id,
    customerName: input.customerName,
    customerEmail: input.customerEmail,
    amountCents: plan.priceCents,
    discount: null,
    status: 'pending',
    issuedAt: start.toISOString(),
    paidAt: null,
  };

  store.subscriptions.set(subscription.id, subscription);
  store.invoices.set(invoice.id, invoice);
  return { subscription, invoice };
}

/** Cancels an existing subscription owned by the authenticated company. */
export function cancelSubscription(
  store: BillFlowStore,
  auth: AuthContext,
  subscriptionId: string,
  canceledAt = new Date(),
): Subscription {
  const sub = store.subscriptions.get(subscriptionId);
  if (!sub || sub.companyId !== auth.companyId) {
    throw new Error(`SUBSCRIPTION_NOT_FOUND: received subscriptionId=${subscriptionId} for companyId=${auth.companyId}`);
  }
  const updated: Subscription = {
    ...sub,
    status: 'canceled',
    canceledAt: canceledAt.toISOString(),
  };
  store.subscriptions.set(updated.id, updated);
  return updated;
}

/** Determines whether a subscription should renew on the given reference date. */
export function shouldRenewSubscription(sub: Subscription, referenceDate: Date): boolean {
  const periodEnd = new Date(sub.currentPeriodEnd);
  if (referenceDate.getTime() < periodEnd.getTime()) {
    return false;
  }
  if (sub.canceledAt !== null) {
    const canceledDay = sub.canceledAt.slice(0, 10);
    const periodEndDay = sub.currentPeriodEnd.slice(0, 10);
    if (canceledDay < periodEndDay) {
      return false;
    }
  }
  return true;
}
