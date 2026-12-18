import { z } from "zod";
import { getServerEnv } from "@/lib/env";
import { signInternalServiceRequest } from "@/server/security/crypto";
import {
  LEAD_INTENT_VALUES,
  LEAD_STATUS_VALUES,
  PROPERTY_TYPE_VALUES,
} from "@/lib/crm-constants";

const aiAgentResponseSchema = z.object({
  ok: z.boolean(),
  reply_text: z.string().min(1).max(2000),
  extracted_updates: z
    .object({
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

export type AiWhatsAppAgentResult = z.infer<typeof aiAgentResponseSchema>;

export async function runAiWhatsAppAgent(params: {
  companyId: string;
  companyName: string;
  conversationId: string;
  messageText: string;
  lead: {
    id: string;
    fullName: string;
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
}): Promise<AiWhatsAppAgentResult> {
  const { AI_SERVICE_URL } = getServerEnv();
  const payload = {
    company_id: params.companyId,
    company_name: params.companyName,
    conversation_id: params.conversationId,
    message_text: params.messageText,
    lead: {
      id: params.lead.id,
      full_name: params.lead.fullName,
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
    const res = await fetch(`${AI_SERVICE_URL}/api/v1/whatsapp/agent/respond`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Company-Id": params.companyId,
        "X-Actor-User-Id": "whatsapp-agent-bridge",
        "X-Service-Timestamp": timestamp,
        "X-Service-Signature": signature,
      },
      body: bodyStr,
      signal: AbortSignal.timeout(5000),
    });

    if (res.ok) {
      const json = await res.json();
      const parsed = aiAgentResponseSchema.safeParse(json);
      if (parsed.success) {
        return parsed.data;
      }
    }
  } catch {
    // Graceful fallback if Python AI service is temporarily unreachable
  }

  return {
    ok: true,
    reply_text: `Thank you for messaging ${params.companyName}, ${params.lead.fullName}. Could you share your preferred location, budget, and property type / BHK so our team can assist you?`,
    extracted_updates: {},
    recommended_property_ids: [],
    schedule_follow_up: null,
    escalate_to_human: false,
    handover_reason: null,
    used_ollama: false,
  };
}
