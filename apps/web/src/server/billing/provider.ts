import crypto from "node:crypto";
import { BillingProviderMode } from "@prisma/client";
import { verifyHmacSha256Signature } from "@/server/security/webhook-security";

export interface CheckoutResult {
  ok: boolean;
  providerMode: BillingProviderMode;
  externalPaymentId?: string;
  checkoutUrl?: string;
  status: "SUCCEEDED" | "PENDING" | "FAILED";
  errorMessage?: string;
}

export interface RefundResult {
  ok: boolean;
  externalRefundId?: string;
  status: "SUCCEEDED" | "FAILED";
  errorMessage?: string;
}

export interface PaymentProviderAdapter {
  readonly mode: BillingProviderMode;
  createCheckout(params: {
    companyId: string;
    amountMinor: number;
    currency: string;
    idempotencyKey: string;
    planCode: string;
  }): Promise<CheckoutResult>;
  refundPayment(params: {
    externalPaymentId: string;
    amountMinor: number;
    idempotencyKey: string;
  }): Promise<RefundResult>;
}

/**
 * Default Rs.0 Simulated Billing Provider.
 * Never connects to Stripe/Razorpay or charges real payment methods.
 */
export class SimulatedBillingProvider implements PaymentProviderAdapter {
  public readonly mode: BillingProviderMode = "SIMULATED";

  async createCheckout(params: {
    companyId: string;
    amountMinor: number;
    currency: string;
    idempotencyKey: string;
  }): Promise<CheckoutResult> {
    const hash = crypto
      .createHash("sha256")
      .update(`${params.companyId}:${params.idempotencyKey}`)
      .digest("hex")
      .slice(0, 16);
    return {
      ok: true,
      providerMode: "SIMULATED",
      externalPaymentId: `pay.sim_${hash}`,
      status: "SUCCEEDED",
    };
  }

  async refundPayment(params: {
    externalPaymentId: string;
    idempotencyKey: string;
  }): Promise<RefundResult> {
    const hash = crypto
      .createHash("sha256")
      .update(`${params.externalPaymentId}:${params.idempotencyKey}`)
      .digest("hex")
      .slice(0, 16);
    return {
      ok: true,
      externalRefundId: `re.sim_${hash}`,
      status: "SUCCEEDED",
    };
  }
}

export class StripeBillingAdapter implements PaymentProviderAdapter {
  public readonly mode: BillingProviderMode = "STRIPE";
  async createCheckout(): Promise<CheckoutResult> {
    return {
      ok: false,
      providerMode: "STRIPE",
      status: "FAILED",
      errorMessage: "Stripe live payments are disabled until merchant credentials are approved.",
    };
  }
  async refundPayment(): Promise<RefundResult> {
    return {
      ok: false,
      status: "FAILED",
      errorMessage: "Stripe refunds disabled in SIMULATED mode.",
    };
  }
}

export class RazorpayBillingAdapter implements PaymentProviderAdapter {
  public readonly mode: BillingProviderMode = "RAZORPAY";
  async createCheckout(): Promise<CheckoutResult> {
    return {
      ok: false,
      providerMode: "RAZORPAY",
      status: "FAILED",
      errorMessage: "Razorpay live payments are disabled until merchant credentials are approved.",
    };
  }
  async refundPayment(): Promise<RefundResult> {
    return {
      ok: false,
      status: "FAILED",
      errorMessage: "Razorpay refunds disabled in SIMULATED mode.",
    };
  }
}

export function createPaymentProvider(mode?: BillingProviderMode): PaymentProviderAdapter {
  if (mode === "STRIPE") return new StripeBillingAdapter();
  if (mode === "RAZORPAY") return new RazorpayBillingAdapter();
  return new SimulatedBillingProvider();
}

export function verifyBillingWebhookSignature(params: {
  rawBody: string;
  signatureHeader: string | null;
  secret: string;
}): boolean {
  return verifyHmacSha256Signature({
    payload: params.rawBody,
    signatureHeader: params.signatureHeader,
    secret: params.secret,
  });
}
