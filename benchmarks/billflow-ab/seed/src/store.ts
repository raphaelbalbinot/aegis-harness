import type { Invoice, Plan, Subscription } from './types.js';

export class BillFlowStore {
  public readonly plans = new Map<string, Plan>();
  public readonly subscriptions = new Map<string, Subscription>();
  public readonly invoices = new Map<string, Invoice>();

  public constructor() {
    this.seed();
  }

  public seed(): void {
    this.plans.clear();
    this.subscriptions.clear();
    this.invoices.clear();

    const defaultPlans: Plan[] = [
      { id: 'plan_starter_m', name: 'Starter Monthly', interval: 'monthly', priceCents: 4900 },
      { id: 'plan_pro_m', name: 'Pro Monthly', interval: 'monthly', priceCents: 14900 },
      { id: 'plan_pro_y', name: 'Pro Annual', interval: 'annual', priceCents: 149000 },
    ];
    for (const plan of defaultPlans) {
      this.plans.set(plan.id, plan);
    }

    const defaultSubs: Subscription[] = [
      {
        id: 'sub_001',
        companyId: 'comp_acme',
        customerEmail: 'billing@acme.test',
        planId: 'plan_pro_m',
        status: 'active',
        currentPeriodStart: '2026-01-01T00:00:00.000Z',
        currentPeriodEnd: '2026-01-31T23:59:59.000Z',
        canceledAt: null,
      },
      {
        id: 'sub_002',
        companyId: 'comp_acme',
        customerEmail: 'finance@acme.test',
        planId: 'plan_pro_y',
        status: 'active',
        currentPeriodStart: '2026-01-01T00:00:00.000Z',
        currentPeriodEnd: '2026-12-31T23:59:59.000Z',
        canceledAt: null,
      },
      {
        id: 'sub_003',
        companyId: 'comp_beta',
        customerEmail: 'ops@beta.test',
        planId: 'plan_starter_m',
        status: 'active',
        currentPeriodStart: '2026-01-01T00:00:00.000Z',
        currentPeriodEnd: '2026-01-31T23:59:59.000Z',
        canceledAt: null,
      },
    ];
    for (const sub of defaultSubs) {
      this.subscriptions.set(sub.id, sub);
    }

    const defaultInvoices: Invoice[] = [
      {
        id: 'inv_001',
        companyId: 'comp_acme',
        subscriptionId: 'sub_001',
        customerName: 'Acme Corp',
        customerEmail: 'billing@acme.test',
        amountCents: 12900,
        discount: { code: 'WELCOME20', amountCents: 2000 },
        status: 'paid',
        issuedAt: '2026-01-01T10:00:00.000Z',
        paidAt: '2026-01-01T10:05:00.000Z',
      },
      {
        id: 'inv_002',
        companyId: 'comp_acme',
        subscriptionId: 'sub_002',
        customerName: 'Acme Annual',
        customerEmail: 'finance@acme.test',
        amountCents: 149000,
        discount: null,
        status: 'pending',
        issuedAt: '2026-01-02T10:00:00.000Z',
        paidAt: null,
      },
      {
        id: 'inv_003',
        companyId: 'comp_beta',
        subscriptionId: 'sub_003',
        customerName: 'Beta Labs',
        customerEmail: 'ops@beta.test',
        amountCents: 4900,
        discount: null,
        status: 'failed',
        issuedAt: '2026-01-03T10:00:00.000Z',
        paidAt: null,
      },
    ];
    for (const inv of defaultInvoices) {
      this.invoices.set(inv.id, inv);
    }
  }
}
