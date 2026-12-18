import { z } from "zod";
import { getServerEnv } from "@/lib/env";
import { signInternalServiceRequest } from "@/server/security/crypto";
import {
  LEAD_INTENT_VALUES,
  LEAD_STATUS_VALUES,
  PROPERTY_TYPE_VALUES,
} from "@/lib/crm-constants";

const emailAiResponseSchema = z.object({
  ok: z.boolean(),
  draft_subject: z.string().min(1).max(240),
  draft_body: z.string().min(1).max(8000),
  thread_summary: z.string().min(1).max(2000),
  requires_human_approval: z.boolean().default(true),
  extracted_updates: z
    .object({
      full_name: z.string().max(140).optional(),
      phone: z.string().max(32).optional(),
      intent: z.enum(LEAD_INTENT_VALUES).optional(),
      budget_min: z.number().min(0).optional(),
      budget_max: z.number().min(0).optional(),
      preferred_location: z.string().max(160).optional(),
      preferred_property_type: z.enum(PROPERTY_TYPE_VALUES).optional(),
      preferred_bhk: z.number().int().min(1).max(20).optional(),
      purchase_timeline: z.string().max(80).optional(),
      next_status: z.enum(LEAD_STATUS_VALUES).optional(),
      next_action: z.string().max(240).optional(),
    })
    .default({}),
  recommended_property_ids: z.array(z.string().uuid()).max(5).default([]),
  schedule_follow_up: z
    .object({
      title: z.string().min(2).max(200),
      follow_up_type: z.enum(["CALL", "WHATSAPP", "EMAIL", "SITE_VISIT", "MEETING", "OTHER"]),
      priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]),
      due_hours_from_now: z.number().min(1).max(720),
    })
    .nullable()
    .optional(),
  escalate_to_human: z.boolean().default(false),
  handover_reason: z.string().max(240).nullable().optional(),
  used_ollama: z.boolean().default(false),
});

export type AiEmailAgentResult = z.infer<typeof emailAiResponseSchema>;

export async function runAiEmailAgent(params: {
  companyId: string;
  companyName: string;
  conversationId: string;
  subject: string;
  bodyText: string;
  senderName?: string | null;
  lead: {
    id: string;
    fullName: string;
    email: string | null;
    phone: string | null;
    status: string;
    intent: string;
    budgetMin: number | null;
    budgetMax: number | null;
    preferredLocation: string | null;
    preferredPropertyType: string | null;
    preferredBhk: number | null;
    purchaseTimeline: string | null;
  };
  recentMessages: Array<{ direction: string; bodyText: string | null }>;
  availableProperties: Array<{
    id: string;
    title: string;
    location: string;
    propertyType: string;
    bhk: number | null;
    price: number | null;
    status: string;
  }>;
}): Promise<AiEmailAgentResult> {
  const { AI_SERVICE_URL } = getServerEnv();
  const payload = {
    company_id: params.companyId,
    company_name: params.companyName,
    conversation_id: params.conversationId,
    subject: params.subject,
    body_text: params.bodyText,
    sender_name: params.senderName ?? null,
    lead: {
      id: params.lead.id,
      full_name: params.lead.fullName,
      email: params.lead.email,
      phone: params.lead.phone,
      status: params.lead.status,
      intent: params.lead.intent,
      budget_min: params.lead.budgetMin,
      budget_max: params.lead.budgetMax,
      preferred_location: params.lead.preferredLocation,
      preferred_property_type: params.lead.preferredPropertyType,
      preferred_bhk: params.lead.preferredBhk,
      purchase_timeline: params.lead.purchaseTimeline,
    },
    recent_messages: params.recentMessages.map((m) => ({
      direction: m.direction,
      body_text: m.bodyText ?? "",
    })),
    available_properties: params.availableProperties.map((p) => ({
      id: p.id,
      title: p.title,
      location: p.location,
      property_type: p.propertyType,
      bhk: p.bhk,
      price: p.price,
      status: p.status,
    })),
  };

  const bodyStr = JSON.stringify(payload);
  const { timestamp, signature } = signInternalServiceRequest(params.companyId, bodyStr);

  try {
    const res = await fetch(`${AI_SERVICE_URL}/api/v1/email/agent/respond`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Company-Id": params.companyId,
        "X-Actor-User-Id": "email-agent-bridge",
        "X-Service-Timestamp": timestamp,
        "X-Service-Signature": signature,
      },
      body: bodyStr,
      signal: AbortSignal.timeout(5000),
    });

    if (res.ok) {
      const json = await res.json();
      const parsed = emailAiResponseSchema.safeParse(json);
      if (parsed.success) {
        return parsed.data;
      }
    }
  } catch {
    // Fallback below keeps draft generation safe and requires human approval when AI service is temporarily unreachable.
  }

  const draftSubject = params.subject.toLowerCase().startsWith("re:")
    ? params.subject
    : `Re: ${params.subject}`;
  return {
    ok: true,
    draft_subject: draftSubject.slice(0, 220),
    draft_body:
      `Dear ${params.lead.fullName},\n\n` +
      `Thank you for reaching out to ${params.companyName} regarding "${params.subject}".\n\n` +
      `Our property advisory team is reviewing your enquiry and will respond shortly with tailored available options.\n\n` +
      `Warm regards,\n${params.companyName}`,
    thread_summary: `Inbound email enquiry from ${params.lead.fullName}: "${params.subject}". Pending human review.`,
    requires_human_approval: true,
    extracted_updates: {},
    recommended_property_ids: [],
    schedule_follow_up: null,
    escalate_to_human: false,
    handover_reason: null,
    used_ollama: false,
  };
}
