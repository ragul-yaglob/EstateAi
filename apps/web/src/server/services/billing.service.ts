import { BillingProviderMode, Prisma, SubscriptionStatus } from "@prisma/client";
import { runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { createPaymentProvider, verifyBillingWebhookSignature } from "@/server/billing/provider";
import { assertValidWebhookTimestamp } from "@/server/security/webhook-security";
import { AuthContext, AuthorizationError, requirePermission } from "@/server/security/rbac";
import { writeAuditLog } from "@/server/services/audit.service";
import { resolveSelectedTenant } from "@/server/services/tenant-context.service";

export type ConfiguredLimit = number | null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function extractConfiguredLimit(settingsJson: unknown, keys: string[]): ConfiguredLimit {
  if (!isRecord(settingsJson)) return null;

  const candidates: unknown[] = [
    settingsJson.billingLimits,
    settingsJson.limits,
    settingsJson.planLimits,
  ];

  for (const candidate of candidates) {
    if (!isRecord(candidate)) continue;
    for (const key of keys) {
      const value = candidate[key];
      if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
        return value;
      }
    }
  }

  for (const key of keys) {
    const value = settingsJson[key];
    if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
      return value;
    }
  }

  return null;
}

export async function getBillingOverview(ctx: AuthContext, requestedCompanyId?: string) {
  requirePermission(ctx, "company:billing:manage");
  const selection = await resolveSelectedTenant(ctx, requestedCompanyId);
  if (!selection.selectedCompanyId) {
    throw new ServiceError(
      "TENANT_REQUIRED",
      "Select a tenant before viewing billing.",
      400
    );
  }
  const companyId = selection.selectedCompanyId;

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const company = await tx.company.findUnique({
      where: { id: companyId },
      select: {
        id: true,
        name: true,
        planTier: true,
        status: true,
        currency: true,
        settingsJson: true,
      },
    });
    if (!company) {
      throw new ServiceError("COMPANY_NOT_FOUND", "Tenant was not found.", 404);
    }

    const [
      users,
      leads,
      properties,
      campaigns,
      aiRuns,
      voiceConfig,
      aiConfigs,
    ] = await Promise.all([
      tx.user.count({ where: { companyId } }),
      tx.lead.count({ where: { companyId, archivedAt: null } }),
      tx.property.count({ where: { companyId } }),
      tx.campaign.count({ where: { companyId } }),
      tx.aiAgentRun.count({ where: { companyId } }),
      tx.voiceAgentConfig.findUnique({
        where: { companyId },
        select: { dailyCallLimit: true, recordingRetentionDays: true },
      }),
      tx.aiAgentConfig.findMany({
        where: { companyId },
        select: { dailyRunLimit: true, agentType: true, enabled: true },
      }),
    ]);

    const settings = company.settingsJson as Prisma.JsonValue;
    const applicationUsage = [
      { key: "users", label: "Team members", value: users },
      { key: "activeLeads", label: "Active leads", value: leads },
      { key: "properties", label: "Properties", value: properties },
      { key: "campaigns", label: "Campaigns", value: campaigns },
      { key: "aiAgentRuns", label: "AI agent runs", value: aiRuns },
    ];

    const configuredLimits = applicationUsage.map((item) => ({
      key: item.key,
      label: item.label,
      limit: extractConfiguredLimit(settings, [
        item.key,
        item.key === "users" ? "teamMembers" : item.key,
        item.key === "activeLeads" ? "leads" : item.key,
        item.key === "aiAgentRuns" ? "aiRuns" : item.key,
      ]),
    }));

    return {
      tenant: {
        id: company.id,
        name: company.name,
        planTier: company.planTier,
        status: company.status,
        currency: company.currency,
      },
      applicationUsage,
      configuredLimits,
      operationalLimits: {
        voiceDailyCallLimit:
          voiceConfig?.dailyCallLimit !== undefined
            ? voiceConfig.dailyCallLimit
            : null,
        voiceRecordingRetentionDays:
          voiceConfig?.recordingRetentionDays !== undefined
            ? voiceConfig.recordingRetentionDays
            : null,
        aiAgentDailyRunLimits: aiConfigs.map((config) => ({
          agentType: config.agentType,
          enabled: config.enabled,
          dailyRunLimit: config.dailyRunLimit,
        })),
      },
      externalSubscription: {
        status: "NOT_CONFIGURED",
        invoiceHistory: "NOT_CONFIGURED",
        renewalDate: "NOT_CONFIGURED",
        billingAmount: "NOT_CONFIGURED",
      },
    };
  });
}

export async function getTenantBillingDetails(ctx: AuthContext, requestedCompanyId?: string) {
  requirePermission(ctx, "company:billing:manage");
  const selection = await resolveSelectedTenant(ctx, requestedCompanyId);
  if (!selection.selectedCompanyId) {
    throw new ServiceError("TENANT_REQUIRED", "Select a tenant before viewing billing.", 400);
  }
  const companyId = selection.selectedCompanyId;

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const [plans, subscription, invoices, transactions, refunds] = await Promise.all([
      tx.subscriptionPlan.findMany({ where: { isActive: true }, orderBy: { monthlyPriceMinor: "asc" } }),
      tx.tenantSubscription.findUnique({ where: { companyId }, include: { plan: true } }),
      tx.billingInvoice.findMany({ where: { companyId }, orderBy: { createdAt: "desc" }, take: 20 }),
      tx.paymentTransaction.findMany({ where: { companyId }, orderBy: { createdAt: "desc" }, take: 20 }),
      tx.billingRefund.findMany({ where: { companyId }, orderBy: { createdAt: "desc" }, take: 20 }),
    ]);
    return { plans, subscription, invoices, transactions, refunds };
  });
}

export async function startOrUpdateTenantSubscription(
  ctx: AuthContext,
  params: {
    companyId?: string;
    planId: string;
    action: "START_TRIAL" | "ACTIVATE" | "RENEW" | "CANCEL";
    cancelAtPeriodEnd?: boolean;
  }
) {
  requirePermission(ctx, "company:billing:manage");
  const selection = await resolveSelectedTenant(ctx, params.companyId);
  if (!selection.selectedCompanyId) {
    throw new ServiceError("TENANT_REQUIRED", "Select a tenant first.", 400);
  }
  const companyId = selection.selectedCompanyId;
  const now = new Date();
  const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const plan = await tx.subscriptionPlan.findUnique({ where: { id: params.planId } });
    if (!plan || !plan.isActive) {
      throw new ServiceError("PLAN_NOT_FOUND", "Subscription plan not found.", 404);
    }

    const trialEndsAt = new Date(now.getTime() + plan.trialDays * 24 * 60 * 60 * 1000);
    const nextStatus: SubscriptionStatus =
      params.action === "START_TRIAL"
        ? "TRIALING"
        : params.action === "CANCEL"
        ? params.cancelAtPeriodEnd
          ? "ACTIVE"
          : "CANCELLED"
        : "ACTIVE";

    const subscription = await tx.tenantSubscription.upsert({
      where: { companyId },
      create: {
        companyId,
        planId: plan.id,
        providerMode: "SIMULATED",
        status: nextStatus,
        trialEndsAt: params.action === "START_TRIAL" ? trialEndsAt : null,
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: Boolean(params.cancelAtPeriodEnd),
        cancelledAt: params.action === "CANCEL" && !params.cancelAtPeriodEnd ? now : null,
      },
      update: {
        planId: plan.id,
        status: nextStatus,
        currentPeriodStart: params.action === "RENEW" ? now : undefined,
        currentPeriodEnd: params.action === "RENEW" ? periodEnd : undefined,
        cancelAtPeriodEnd: params.action === "CANCEL" ? Boolean(params.cancelAtPeriodEnd) : false,
        cancelledAt: params.action === "CANCEL" && !params.cancelAtPeriodEnd ? now : null,
      },
      include: { plan: true },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: `billing.subscription_${params.action.toLowerCase()}`,
        resourceType: "tenant_subscription",
        resourceId: subscription.id,
        metadata: { planCode: plan.code, status: nextStatus, providerMode: "SIMULATED" },
      },
      tx
    );

    return subscription;
  });
}

export async function createSimulatedBillingCheckout(
  ctx: AuthContext,
  params: {
    companyId?: string;
    planId: string;
    idempotencyKey: string;
    providerMode?: BillingProviderMode;
  }
) {
  requirePermission(ctx, "company:billing:manage");
  const selection = await resolveSelectedTenant(ctx, params.companyId);
  if (!selection.selectedCompanyId) {
    throw new ServiceError("TENANT_REQUIRED", "Select a tenant first.", 400);
  }
  const companyId = selection.selectedCompanyId;
  const provider = createPaymentProvider(params.providerMode ?? "SIMULATED");

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existingTx = await tx.paymentTransaction.findUnique({
      where: { companyId_idempotencyKey: { companyId, idempotencyKey: params.idempotencyKey } },
    });
    if (existingTx) {
      return { deduplicated: true, transaction: existingTx };
    }

    const plan = await tx.subscriptionPlan.findUnique({ where: { id: params.planId } });
    if (!plan || !plan.isActive) {
      throw new ServiceError("PLAN_NOT_FOUND", "Subscription plan not found.", 404);
    }

    const checkout = await provider.createCheckout({
      companyId,
      amountMinor: plan.monthlyPriceMinor,
      currency: plan.currency,
      idempotencyKey: params.idempotencyKey,
      planCode: plan.code,
    });
    if (!checkout.ok) {
      throw new ServiceError("PAYMENT_PROVIDER_DISABLED", checkout.errorMessage ?? "Payment failed.", 400);
    }

    const now = new Date();
    const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const subscription = await tx.tenantSubscription.upsert({
      where: { companyId },
      create: {
        companyId,
        planId: plan.id,
        providerMode: provider.mode,
        status: "ACTIVE",
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
      },
      update: {
        planId: plan.id,
        providerMode: provider.mode,
        status: "ACTIVE",
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: false,
        cancelledAt: null,
      },
    });

    const invoice = await tx.billingInvoice.create({
      data: {
        companyId,
        subscriptionId: subscription.id,
        invoiceNumber: `INV-${now.getUTCFullYear()}-${params.idempotencyKey.slice(0, 12).toUpperCase()}`,
        status: "PAID",
        amountDueMinor: plan.monthlyPriceMinor,
        amountPaidMinor: plan.monthlyPriceMinor,
        currency: plan.currency,
        providerMode: provider.mode,
        periodStart: now,
        periodEnd,
        paidAt: now,
      },
    });

    const transaction = await tx.paymentTransaction.create({
      data: {
        companyId,
        invoiceId: invoice.id,
        subscriptionId: subscription.id,
        providerMode: provider.mode,
        idempotencyKey: params.idempotencyKey,
        externalPaymentId: checkout.externalPaymentId,
        amountMinor: plan.monthlyPriceMinor,
        currency: plan.currency,
        status: "SUCCEEDED",
        paidAt: now,
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "billing.checkout_completed",
        resourceType: "payment_transaction",
        resourceId: transaction.id,
        metadata: { planCode: plan.code, amountMinor: plan.monthlyPriceMinor, providerMode: provider.mode },
      },
      tx
    );

    return { deduplicated: false, transaction, invoice, subscription };
  });
}

export async function createBillingRefund(
  ctx: AuthContext,
  params: {
    companyId?: string;
    paymentTransactionId: string;
    amountMinor: number;
    reason?: string;
    idempotencyKey: string;
  }
) {
  requirePermission(ctx, "company:billing:manage");
  const selection = await resolveSelectedTenant(ctx, params.companyId);
  if (!selection.selectedCompanyId) {
    throw new ServiceError("TENANT_REQUIRED", "Select a tenant first.", 400);
  }
  const companyId = selection.selectedCompanyId;

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const existing = await tx.billingRefund.findUnique({
      where: { companyId_idempotencyKey: { companyId, idempotencyKey: params.idempotencyKey } },
    });
    if (existing) {
      return { deduplicated: true, refund: existing };
    }

    const paymentTx = await tx.paymentTransaction.findFirst({
      where: { id: params.paymentTransactionId, companyId },
    });
    if (!paymentTx) {
      throw new ServiceError("PAYMENT_NOT_FOUND", "Payment transaction not found.", 404);
    }
    if (params.amountMinor <= 0 || params.amountMinor > paymentTx.amountMinor) {
      throw new ServiceError("INVALID_REFUND_AMOUNT", "Refund amount exceeds original payment.", 400);
    }

    const provider = createPaymentProvider(paymentTx.providerMode);
    const refundRes = await provider.refundPayment({
      externalPaymentId: paymentTx.externalPaymentId ?? paymentTx.id,
      amountMinor: params.amountMinor,
      idempotencyKey: params.idempotencyKey,
    });
    if (!refundRes.ok) {
      throw new ServiceError("REFUND_FAILED", refundRes.errorMessage ?? "Refund failed.", 400);
    }

    const refund = await tx.billingRefund.create({
      data: {
        companyId,
        paymentTransactionId: paymentTx.id,
        amountMinor: params.amountMinor,
        currency: paymentTx.currency,
        status: "SUCCEEDED",
        reason: params.reason ?? null,
        idempotencyKey: params.idempotencyKey,
        externalRefundId: refundRes.externalRefundId,
      },
    });

    await tx.paymentTransaction.update({
      where: { id: paymentTx.id },
      data: { status: "REFUNDED" },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "billing.refund_issued",
        resourceType: "billing_refund",
        resourceId: refund.id,
        metadata: { amountMinor: params.amountMinor, providerMode: paymentTx.providerMode },
      },
      tx
    );

    return { deduplicated: false, refund };
  });
}

export async function ingestSignedBillingWebhook(params: {
  rawBody: string;
  signatureHeader: string | null;
  timestampHeader: string | null;
  webhookSecret?: string;
}) {
  assertValidWebhookTimestamp(params.timestampHeader);
  const secret = params.webhookSecret ?? process.env.BILLING_WEBHOOK_SECRET ?? "";
  if (
    !verifyBillingWebhookSignature({
      rawBody: params.rawBody,
      signatureHeader: params.signatureHeader,
      secret,
    })
  ) {
    throw new AuthorizationError("Invalid billing webhook signature.", "INVALID_WEBHOOK_SIGNATURE", 401);
  }

  let event: {
    companyId?: string;
    externalEventId?: string;
    eventType?: string;
    paymentTransactionId?: string;
    status?: "SUCCEEDED" | "FAILED";
  };
  try {
    event = JSON.parse(params.rawBody);
  } catch {
    throw new ServiceError("INVALID_JSON", "Malformed billing webhook JSON.", 400);
  }

  if (!event.companyId || !event.externalEventId || !event.eventType) {
    throw new ServiceError("INVALID_BILLING_EVENT", "Missing companyId, externalEventId, or eventType.", 400);
  }

  return runInTenantTransaction(event.companyId, false, async (tx) => {
    const existing = await tx.webhookEvent.findUnique({
      where: {
        companyId_channel_externalEventId: {
          companyId: event.companyId!,
          channel: "EMAIL", // Billing uses EMAIL channel placeholder or dedicated dedup until BILLING enum added
          externalEventId: `billing:${event.externalEventId!}`,
        },
      },
    });
    if (existing) {
      return { duplicate: true, processed: false };
    }

    await tx.webhookEvent.create({
      data: {
        companyId: event.companyId!,
        channel: "EMAIL",
        externalEventId: `billing:${event.externalEventId!}`,
        eventType: event.eventType!,
        payloadHash: "verified",
        status: "PROCESSED",
      },
    });

    if (event.paymentTransactionId && event.status) {
      await tx.paymentTransaction.updateMany({
        where: { id: event.paymentTransactionId, companyId: event.companyId! },
        data: { status: event.status, paidAt: event.status === "SUCCEEDED" ? new Date() : null },
      });
    }

    return { duplicate: false, processed: true };
  });
}
