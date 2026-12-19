import { z } from "zod";
import { getServerEnv } from "@/lib/env";
import { signInternalServiceRequest } from "@/server/security/crypto";

const voiceAiResponseSchema = z.object({
  ok: z.boolean(),
  active_language: z.enum(["en", "ta"]).default("en"),
  reply_text: z.string().min(1).max(2000),
  customer_claimed: z.record(z.unknown()).default({}),
  new_claimed_signals: z.record(z.unknown()).default({}),
  recommended_property_ids: z.array(z.string().uuid()).max(5).default([]),
  qualified_from_call: z.boolean().default(false),
  escalate_to_human: z.boolean().default(false),
  handover_reason: z.string().max(240).nullable().optional(),
  schedule_follow_up: z
    .object({
      title: z.string().min(2).max(200),
      follow_up_type: z.enum(["CALL", "WHATSAPP", "EMAIL", "SITE_VISIT", "MEETING", "OTHER"]),
      priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]),
      due_hours_from_now: z.number().min(1).max(720),
    })
    .nullable()
    .optional(),
  should_end_call: z.boolean().default(false),
  silence_count: z.number().int().min(0).default(0),
  voice_opt_out_detected: z.boolean().default(false),
  call_summary: z.string().min(1).max(2000),
  used_ollama: z.boolean().default(false),
});

export type AiVoiceTurnResult = z.infer<typeof voiceAiResponseSchema>;

export async function runAiVoiceTurn(params: {
  companyId: string;
  companyName: string;
  callId: string;
  agentName: string;
  personality: string;
  businessInfo: string;
  instructions: string;
  configuredLanguage: "EN" | "TA" | "BILINGUAL";
  activeLanguage: "en" | "ta";
  turnEvent: "SPEECH" | "INTERRUPTION" | "SILENCE";
  silenceCount: number;
  silenceMaxRetries: number;
  utteranceText: string;
  verifiedCrm: Record<string, unknown>;
  customerClaimed: Record<string, unknown>;
  recentTurns: Array<{ speaker: string; utteranceText: string }>;
  availableProperties: Array<{
    id: string;
    title: string;
    location: string;
    propertyType: string;
    bhk: number | null;
    price: number | null;
    status: string;
  }>;
}): Promise<AiVoiceTurnResult> {
  const { AI_SERVICE_URL } = getServerEnv();
  const payload = {
    company_id: params.companyId,
    company_name: params.companyName,
    call_id: params.callId,
    agent_name: params.agentName,
    personality: params.personality,
    business_info: params.businessInfo,
    instructions: params.instructions,
    configured_language: params.configuredLanguage,
    active_language: params.activeLanguage,
    turn_event: params.turnEvent,
    silence_count: params.silenceCount,
    silence_max_retries: params.silenceMaxRetries,
    utterance_text: params.utteranceText,
    verified_crm: params.verifiedCrm,
    customer_claimed: params.customerClaimed,
    recent_turns: params.recentTurns.map((t) => ({
      speaker: t.speaker,
      utterance_text: t.utteranceText,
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
    const res = await fetch(`${AI_SERVICE_URL}/api/v1/voice/agent/respond`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Company-Id": params.companyId,
        "X-Actor-User-Id": "voice-agent-bridge",
        "X-Service-Timestamp": timestamp,
        "X-Service-Signature": signature,
      },
      body: bodyStr,
      signal: AbortSignal.timeout(5000),
    });

    if (res.ok) {
      const json = await res.json();
      const parsed = voiceAiResponseSchema.safeParse(json);
      if (parsed.success) {
        return parsed.data;
      }
    }
  } catch {
    // Deterministic EN/TA fallback below when Python AI service is offline
  }

  const lang = params.activeLanguage;
  const fallbackReply =
    lang === "ta"
      ? `நன்றி. ${params.companyName} சொத்து ஆலோசகர் உங்கள் தேவைகளை குறித்து கொண்டு விரைவில் மீண்டும் அழைப்பார்.`
      : `Thank you. A property advisor from ${params.companyName} has noted your enquiry and will follow up shortly.`;

  return {
    ok: true,
    active_language: lang,
    reply_text: fallbackReply,
    customer_claimed: params.customerClaimed,
    new_claimed_signals: {},
    recommended_property_ids: [],
    qualified_from_call: false,
    escalate_to_human: params.turnEvent === "SILENCE" && params.silenceCount + 1 >= params.silenceMaxRetries,
    handover_reason: "Voice AI fallback callback",
    schedule_follow_up: null,
    should_end_call: false,
    silence_count: params.turnEvent === "SILENCE" ? params.silenceCount + 1 : 0,
    voice_opt_out_detected: false,
    call_summary: `[Verified CRM] Voice session active (${lang.toUpperCase()} fallback).`,
    used_ollama: false,
  };
}
