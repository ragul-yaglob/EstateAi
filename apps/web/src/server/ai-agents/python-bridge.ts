import { z } from "zod";
import { getServerEnv } from "@/lib/env";
import { signInternalServiceRequest } from "@/server/security/crypto";
import { redactPii } from "@/server/ai-agents/pii";

const AI_SERVICE_URL = getServerEnv().AI_SERVICE_URL ?? "http://127.0.0.1:8000";

export const capabilitiesResponseSchema = z.object({
  ok: z.boolean().default(true),
  serviceReachable: z.boolean().default(true),
  company_id: z.string(),
  ollama: z.object({
    reachable: z.boolean(),
    status: z.string(),
    models: z.array(z.string()).default([]),
  }),
  embeddings: z.object({
    available: z.boolean(),
    reason: z.string(),
  }),
  agents: z.array(z.string()).default([]),
});

export const supervisorTurnResponseSchema = z.object({
  company_id: z.string(),
  idempotency_key: z.string(),
  active_language: z.enum(["en", "ta"]),
  routed_agents: z.array(z.string()).default([]),
  reply_text: z.string(),
  requires_human_approval: z.boolean().default(true),
  escalate_to_human: z.boolean().default(false),
  handover_reason: z.string().nullable().optional(),
  prompt_injection_detected: z.boolean().default(false),
  execution_mode: z.enum(["OLLAMA", "DETERMINISTIC_FALLBACK"]).default("DETERMINISTIC_FALLBACK"),
  model_used: z.string().nullable().optional(),
  qualification: z.object({
    verified_crm: z.record(z.unknown()).default({}),
    customer_claimed: z.record(z.unknown()).default({}),
    extracted_updates: z.record(z.unknown()).default({}),
    field_confidences: z.record(z.number()).default({}),
    overall_confidence: z.number().default(0),
    missing_fields: z.array(z.string()).default([]),
    active_language: z.enum(["en", "ta"]).default("en"),
    follow_up_question: z.string().default(""),
  }),
  recommendations: z.object({
    recommendations: z
      .array(
        z.object({
          property_id: z.string(),
          title: z.string(),
          location: z.string(),
          property_type: z.string(),
          bhk: z.number().nullable().optional(),
          price: z.number().nullable().optional(),
          status: z.literal("AVAILABLE"),
          match_score: z.number().default(0),
          match_reasons: z.array(z.string()).default([]),
        })
      )
      .default([]),
    no_exact_match_reason: z.string().nullable().optional(),
  }),
  follow_up_plan: z.object({
    recommended_channel: z.enum(["WHATSAPP", "EMAIL", "CALL", "TASK_ONLY"]),
    recommended_delay_hours: z.number().default(24),
    priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).default("MEDIUM"),
    reason: z.string(),
    blocked_by_opt_out: z.boolean().default(false),
    requires_approval: z.boolean().default(true),
  }),
  appointment_plan: z.object({
    site_visit_requested: z.boolean().default(false),
    recommended_property_id: z.string().nullable().optional(),
    suggested_slots: z.array(z.string()).default([]),
    visit_notes: z.string().default(""),
    creates_actual_booking: z.literal(false).default(false),
    requires_approval: z.literal(true).default(true),
  }),
  tool_proposals: z
    .array(
      z.object({
        tool_name: z.string(),
        arguments: z.record(z.unknown()).default({}),
        requires_approval: z.boolean().default(true),
        reason: z.string().default(""),
      })
    )
    .default([]),
});

export const leadScoreResponseSchema = z.object({
  company_id: z.string(),
  lead_id: z.string(),
  idempotency_key: z.string(),
  scoring_engine: z.literal("DETERMINISTIC_V1").default("DETERMINISTIC_V1"),
  total_score: z.number().int().min(0).max(100),
  fit_score: z.number().int().min(0).max(100),
  engagement_score: z.number().int().min(0).max(100),
  intent_score: z.number().int().min(0).max(100),
  temperature: z.enum(["HOT", "WARM", "COLD"]),
  factors: z
    .array(
      z.object({
        category: z.enum(["FIT", "INTENT", "ENGAGEMENT"]),
        code: z.string(),
        points: z.number(),
        explanation: z.string(),
      })
    )
    .default([]),
  explanations: z.array(z.string()).default([]),
});

export const salesIntelligenceResponseSchema = z.object({
  company_id: z.string(),
  lead_id: z.string(),
  idempotency_key: z.string(),
  execution_mode: z.enum(["OLLAMA", "DETERMINISTIC_FALLBACK"]).default("DETERMINISTIC_FALLBACK"),
  model_used: z.string().nullable().optional(),
  summary: z.string(),
  qualification_gaps: z.array(z.string()).default([]),
  objections_detected: z.array(z.string()).default([]),
  recommended_properties: z
    .array(
      z.object({
        property_id: z.string(),
        title: z.string(),
        location: z.string(),
        property_type: z.string(),
        bhk: z.number().nullable().optional(),
        price: z.number().nullable().optional(),
        status: z.literal("AVAILABLE"),
        match_score: z.number().default(0),
        match_reasons: z.array(z.string()).default([]),
      })
    )
    .default([]),
  next_best_actions: z.array(z.string()).default([]),
  citations: z.array(z.string()).default([]),
});

export const managerAssistantResponseSchema = z.object({
  company_id: z.string(),
  idempotency_key: z.string(),
  execution_mode: z.enum(["OLLAMA", "DETERMINISTIC_FALLBACK"]).default("DETERMINISTIC_FALLBACK"),
  model_used: z.string().nullable().optional(),
  prompt_injection_detected: z.boolean().default(false),
  answer: z.string(),
  cited_metric_keys: z.array(z.string()).default([]),
  recommended_management_actions: z.array(z.string()).default([]),
});

async function signedAiRequest<T>(params: {
  method: "GET" | "POST";
  path: string;
  companyId: string;
  actorUserId: string;
  payload?: Record<string, unknown>;
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  timeoutMs?: number;
  maxAttempts?: number;
}): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const env = getServerEnv();
  if (env.AI_FALLBACK_MODE === "deterministic" || env.AI_SERVICE_URL === "disabled") {
    return { ok: false, error: "AI_CLOUD_DETERMINISTIC_FALLBACK" };
  }

  const rawBody = params.method === "GET" ? "" : JSON.stringify(params.payload ?? {});
  const maxAttempts = params.maxAttempts ?? 2;
  const timeoutMs = params.timeoutMs ?? 12_000;

  let lastError = "Python AI service unreachable";
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const { timestamp, signature } = signInternalServiceRequest(params.companyId, rawBody);
    try {
      const res = await fetch(`${AI_SERVICE_URL}${params.path}`, {
        method: params.method,
        headers: {
          ...(params.method === "POST" ? { "Content-Type": "application/json" } : {}),
          "X-Company-Id": params.companyId,
          "X-Actor-User-Id": params.actorUserId,
          "X-Service-Timestamp": timestamp,
          "X-Service-Signature": signature,
        },
        ...(params.method === "POST" ? { body: rawBody } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!res.ok) {
        lastError = `AI service returned HTTP ${res.status}`;
        if (res.status >= 500 && attempt < maxAttempts) continue;
        return { ok: false, error: lastError };
      }

      const json = await res.json();
      const parsed = params.schema.safeParse(json);
      if (!parsed.success) {
        return { ok: false, error: "AI service response failed strict schema validation." };
      }
      return { ok: true, data: parsed.data };
    } catch (err) {
      lastError = redactPii(err instanceof Error ? err.message : "Network timeout", 240);
      if (attempt < maxAttempts) continue;
    }
  }
  return { ok: false, error: lastError };
}

export async function fetchPythonAiCapabilities(companyId: string, actorUserId: string) {
  const res = await signedAiRequest({
    method: "GET",
    path: "/api/v1/agents/capabilities",
    companyId,
    actorUserId,
    schema: capabilitiesResponseSchema,
    timeoutMs: 4000,
    maxAttempts: 1,
  });

  if (res.ok) {
    return { ...res.data, serviceReachable: true };
  }

  return {
    ok: false,
    serviceReachable: false,
    company_id: companyId,
    ollama: {
      reachable: false,
      status: "AI_SERVICE_UNREACHABLE",
      models: [] as string[],
    },
    embeddings: {
      available: false,
      reason: "Deferred to Stage 9 ML; PostgreSQL FTS RAG active in Stage 8.",
    },
    agents: [
      "CUSTOMER_CONVERSATION",
      "LEAD_QUALIFICATION",
      "PROPERTY_RECOMMENDATION",
      "FOLLOW_UP",
      "APPOINTMENT",
      "LEAD_SCORING",
      "SALES_INTELLIGENCE",
      "MANAGER_ASSISTANT",
    ],
    error: res.error,
  };
}

export async function callPythonSupervisorTurn(
  payload: Record<string, unknown>,
  companyId: string,
  actorUserId: string,
  timeoutMs = 12_000
): Promise<z.output<typeof supervisorTurnResponseSchema> & { pythonOfflineFallback?: boolean }> {
  const res = await signedAiRequest({
    method: "POST",
    path: "/api/v1/agents/supervisor/turn",
    companyId,
    actorUserId,
    payload,
    schema: supervisorTurnResponseSchema,
    timeoutMs,
    maxAttempts: 2,
  });

  if (res.ok) {
    return res.data;
  }

  const lead = (payload.lead ?? {}) as Record<string, unknown>;
  const lang = payload.active_language === "ta" ? "ta" : "en";
  const channel =
    payload.channel === "EMAIL" || payload.channel === "VOICE" ? payload.channel : "WHATSAPP";
  const leadId = String(lead.id ?? "");
  const availableProps = Array.isArray(payload.available_properties)
    ? (payload.available_properties as Array<Record<string, unknown>>).filter(
        (p) => p.status === "AVAILABLE"
      )
    : [];

  const reply =
    lang === "ta"
      ? `நன்றி. ${String(payload.company_name ?? "EstateAI")} ஆலோசகர் உங்கள் தேவைகளை ஆய்வு செய்து விரைவில் தொடர்பு கொள்வார்.`
      : `Thank you for reaching out to ${String(payload.company_name ?? "EstateAI")}. An advisor has noted your enquiry and will assist with matching available properties shortly.`;

  return {
    company_id: companyId,
    idempotency_key: String(payload.idempotency_key ?? ""),
    active_language: lang,
    routed_agents: ["CUSTOMER_CONVERSATION", "FOLLOW_UP"],
    reply_text: reply,
    requires_human_approval: true,
    escalate_to_human: false,
    handover_reason: null,
    prompt_injection_detected: false,
    execution_mode: "DETERMINISTIC_FALLBACK",
    model_used: null,
    qualification: {
      verified_crm: lead,
      customer_claimed: {},
      extracted_updates: {},
      field_confidences: {},
      overall_confidence: 0,
      missing_fields: ["budgetMax", "preferredLocation", "preferredBhk"],
      active_language: lang,
      follow_up_question:
        lang === "ta"
          ? "உங்கள் விருப்பமான இடம் மற்றும் பட்ஜெட்டைப் பகிர முடியுமா?"
          : "Could you share your preferred location, BHK, and budget range?",
    },
    recommendations: {
      recommendations: availableProps.slice(0, 2).map((p) => ({
        property_id: String(p.id),
        title: String(p.title),
        location: String(p.location),
        property_type: String(p.property_type ?? "APARTMENT"),
        bhk: typeof p.bhk === "number" ? p.bhk : null,
        price: typeof p.price === "number" ? p.price : null,
        status: "AVAILABLE" as const,
        match_score: 50,
        match_reasons: ["Available tenant inventory"],
      })),
      no_exact_match_reason: availableProps.length === 0 ? "No available properties in context." : null,
    },
    follow_up_plan: {
      recommended_channel: channel === "VOICE" ? "CALL" : channel,
      recommended_delay_hours: 24,
      priority: "MEDIUM",
      reason: "Deterministic advisor follow-up queued while Python AI service was offline.",
      blocked_by_opt_out: false,
      requires_approval: true,
    },
    appointment_plan: {
      site_visit_requested: false,
      recommended_property_id: null,
      suggested_slots: [],
      visit_notes: "",
      creates_actual_booking: false,
      requires_approval: true,
    },
    tool_proposals: leadId
      ? [
          {
            tool_name: "create_follow_up_suggestion",
            arguments: {
              lead_id: leadId,
              channel: channel === "VOICE" ? "CALL" : channel,
              delay_hours: 24,
              priority: "MEDIUM",
              reason: "Follow up on customer enquiry (deterministic fallback).",
            },
            requires_approval: true,
            reason: "Offline fallback follow-up suggestion.",
          },
        ]
      : [],
    pythonOfflineFallback: true,
  };
}

export async function callPythonLeadScore(
  payload: Record<string, unknown>,
  companyId: string,
  actorUserId: string,
  timeoutMs = 10_000
): Promise<z.output<typeof leadScoreResponseSchema>> {
  const res = await signedAiRequest({
    method: "POST",
    path: "/api/v1/agents/lead-score",
    companyId,
    actorUserId,
    payload,
    schema: leadScoreResponseSchema,
    timeoutMs,
    maxAttempts: 2,
  });

  if (res.ok) {
    return res.data;
  }

  // Deterministic TS fallback matching Phase 2 rule weights (0..100)
  const lead = (payload.lead ?? {}) as Record<string, unknown>;
  let fit = 0;
  if (lead.budget_max || lead.budget_min) fit += 15;
  if (lead.preferred_location) fit += 10;
  if (lead.preferred_bhk) fit += 5;
  if (lead.preferred_property_type) fit += 5;

  let intent = 0;
  if (lead.purchase_timeline) intent += 15;
  if (lead.status === "QUALIFIED" || lead.status === "SITE_VISIT" || lead.status === "NEGOTIATION") {
    intent += 20;
  } else if (lead.status === "INTERESTED" || lead.status === "CONTACTED") {
    intent += 10;
  }

  let engagement = 0;
  const replies = Number(lead.inbound_replies_count ?? 0);
  const answeredCalls = Number(lead.voice_calls_answered ?? 0);
  if (replies > 0) engagement += Math.min(20, replies * 10);
  if (answeredCalls > 0) engagement += 10;

  const total = Math.max(0, Math.min(100, fit + intent + engagement));
  const temperature = total >= 70 ? "HOT" : total >= 40 ? "WARM" : "COLD";

  return {
    company_id: companyId,
    lead_id: String(lead.id ?? ""),
    idempotency_key: String(payload.idempotency_key ?? ""),
    scoring_engine: "DETERMINISTIC_V1",
    total_score: total,
    fit_score: fit,
    engagement_score: engagement,
    intent_score: intent,
    temperature,
    factors: [
      { category: "FIT", code: "PROFILE_COMPLETENESS", points: fit, explanation: "Profile budget, location, type & BHK fit." },
      { category: "INTENT", code: "TIMELINE_AND_STAGE", points: intent, explanation: "Pipeline stage and purchase timeline clarity." },
      { category: "ENGAGEMENT", code: "INBOUND_ACTIVITY", points: engagement, explanation: "Customer replies and answered voice calls." },
    ],
    explanations: [`Total score ${total}/100 (${temperature}) computed via deterministic fallback.`],
  };
}

export async function callPythonSalesIntelligence(
  payload: Record<string, unknown>,
  companyId: string,
  actorUserId: string
): Promise<z.output<typeof salesIntelligenceResponseSchema>> {
  const res = await signedAiRequest({
    method: "POST",
    path: "/api/v1/agents/sales-intelligence",
    companyId,
    actorUserId,
    payload,
    schema: salesIntelligenceResponseSchema,
    timeoutMs: 12_000,
    maxAttempts: 2,
  });

  if (res.ok) {
    return res.data;
  }

  const lead = (payload.lead ?? {}) as Record<string, unknown>;
  const gaps: string[] = [];
  if (!lead.budget_max) gaps.push("budgetMax");
  if (!lead.preferred_location) gaps.push("preferredLocation");
  if (!lead.preferred_bhk) gaps.push("preferredBhk");
  if (!lead.purchase_timeline) gaps.push("purchaseTimeline");

  return {
    company_id: companyId,
    lead_id: String(lead.id ?? ""),
    idempotency_key: String(payload.idempotency_key ?? ""),
    execution_mode: "DETERMINISTIC_FALLBACK",
    model_used: null,
    summary: `Lead ${String(lead.full_name ?? "Customer")} is in ${String(lead.status ?? "NEW")} stage. Missing qualification fields: ${gaps.length ? gaps.join(", ") : "None"}.`,
    qualification_gaps: gaps,
    objections_detected: [],
    recommended_properties: [],
    next_best_actions: [
      gaps.length > 0
        ? `Collect missing details (${gaps.join(", ")}) on next follow-up.`
        : "Share grounded AVAILABLE properties and confirm preferred visit window.",
    ],
    citations: [],
  };
}

export async function callPythonManagerAssistant(
  payload: Record<string, unknown>,
  companyId: string,
  actorUserId: string
): Promise<z.output<typeof managerAssistantResponseSchema>> {
  const res = await signedAiRequest({
    method: "POST",
    path: "/api/v1/agents/manager-assistant",
    companyId,
    actorUserId,
    payload,
    schema: managerAssistantResponseSchema,
    timeoutMs: 12_000,
    maxAttempts: 2,
  });

  if (res.ok) {
    return res.data;
  }

  const metrics = (payload.authorized_metrics ?? {}) as Record<string, unknown>;
  const keys = Object.keys(metrics);
  return {
    company_id: companyId,
    idempotency_key: String(payload.idempotency_key ?? ""),
    execution_mode: "DETERMINISTIC_FALLBACK",
    model_used: null,
    prompt_injection_detected: false,
    answer: `Company snapshot: ${keys.map((k) => `${k}=${String(metrics[k])}`).join(", ")}.`,
    cited_metric_keys: keys,
    recommended_management_actions: [
      "Review pending follow-ups and overdue workflow approvals.",
    ],
  };
}
