import { Prisma } from "@prisma/client";
import type { WorkflowConditionRule } from "@/server/validation/workflow";

export interface WorkflowLeadSnapshot {
  id: string;
  companyId: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  source: string;
  status: string;
  priority: string;
  intent: string;
  budgetMin: number | null;
  budgetMax: number | null;
  preferredLocation: string | null;
  preferredPropertyType: string | null;
  preferredBhk: number | null;
  assignedToUserId: string | null;
  whatsappOptIn: boolean;
  emailOptIn: boolean;
  voiceOptIn: boolean;
}

export interface WorkflowEvaluationContext {
  lead: WorkflowLeadSnapshot | null;
  engagement: {
    customerResponded: boolean;
    voiceAnswered: boolean;
    voiceQualified: boolean;
  };
  matchingAvailableCount: number;
}

function getFieldValue(
  ctx: WorkflowEvaluationContext,
  field: WorkflowConditionRule["field"]
): unknown {
  switch (field) {
    case "lead.status":
      return ctx.lead?.status ?? null;
    case "lead.source":
      return ctx.lead?.source ?? null;
    case "lead.priority":
      return ctx.lead?.priority ?? null;
    case "lead.intent":
      return ctx.lead?.intent ?? null;
    case "lead.budgetMax":
      return ctx.lead?.budgetMax ?? null;
    case "lead.budgetMin":
      return ctx.lead?.budgetMin ?? null;
    case "lead.preferredLocation":
      return ctx.lead?.preferredLocation ?? null;
    case "lead.preferredBhk":
      return ctx.lead?.preferredBhk ?? null;
    case "lead.assignedToUserId":
      return ctx.lead?.assignedToUserId ?? null;
    case "consent.whatsappOptIn":
      return ctx.lead?.whatsappOptIn ?? false;
    case "consent.emailOptIn":
      return ctx.lead?.emailOptIn ?? false;
    case "consent.voiceOptIn":
      return ctx.lead?.voiceOptIn ?? false;
    case "engagement.customerResponded":
      return ctx.engagement.customerResponded;
    case "engagement.voiceAnswered":
      return ctx.engagement.voiceAnswered;
    case "engagement.voiceQualified":
      return ctx.engagement.voiceQualified;
    case "property.matchingAvailableCount":
      return ctx.matchingAvailableCount;
    default:
      return null;
  }
}

export function evaluateConditionRule(
  ctx: WorkflowEvaluationContext,
  rule: WorkflowConditionRule
): boolean {
  const actual = getFieldValue(ctx, rule.field);
  const expected = rule.value;

  switch (rule.operator) {
    case "is_true":
      return actual === true;
    case "is_false":
      return actual === false;
    case "is_empty":
      return actual === null || actual === undefined || String(actual).trim() === "";
    case "is_not_empty":
      return actual !== null && actual !== undefined && String(actual).trim() !== "";
    case "equals":
      return String(actual ?? "").toLowerCase() === String(expected ?? "").toLowerCase();
    case "not_equals":
      return String(actual ?? "").toLowerCase() !== String(expected ?? "").toLowerCase();
    case "contains":
      return (
        typeof actual === "string" &&
        typeof expected === "string" &&
        actual.toLowerCase().includes(expected.toLowerCase())
      );
    case "in": {
      const list = Array.isArray(expected)
        ? expected
        : typeof expected === "string"
          ? expected.split(",").map((s) => s.trim())
          : [];
      const actualStr = String(actual ?? "").toLowerCase();
      return list.some((item) => item.toLowerCase() === actualStr);
    }
    case "gt":
      return Number(actual) > Number(expected);
    case "gte":
      return Number(actual) >= Number(expected);
    case "lt":
      return Number(actual) < Number(expected);
    case "lte":
      return Number(actual) <= Number(expected);
    default:
      return false;
  }
}

export function evaluateConditionNodeConfig(
  ctx: WorkflowEvaluationContext,
  config: Record<string, unknown>
): { passed: boolean; details: Array<{ field: string; operator: string; passed: boolean }> } {
  const combinator = config.combinator === "ANY" ? "ANY" : "ALL";
  const rawRules = Array.isArray(config.rules) ? (config.rules as WorkflowConditionRule[]) : [];
  if (rawRules.length === 0) {
    return { passed: true, details: [] };
  }

  const details = rawRules.map((rule) => ({
    field: rule.field,
    operator: rule.operator,
    passed: evaluateConditionRule(ctx, rule),
  }));

  const passed =
    combinator === "ANY" ? details.some((d) => d.passed) : details.every((d) => d.passed);

  return { passed, details };
}

export async function findMatchingAvailableProperties(
  tx: Prisma.TransactionClient,
  companyId: string,
  lead: WorkflowLeadSnapshot | null,
  maxMatches = 3
) {
  const candidates = await tx.property.findMany({
    where: {
      companyId,
      status: "AVAILABLE",
      ...(lead?.preferredPropertyType
        ? { propertyType: lead.preferredPropertyType as never }
        : {}),
      ...(lead?.preferredBhk ? { bhk: lead.preferredBhk } : {}),
    },
    orderBy: [{ createdAt: "desc" }],
    take: 25,
    select: {
      id: true,
      title: true,
      location: true,
      propertyType: true,
      bhk: true,
      price: true,
      status: true,
    },
  });

  const locLower = lead?.preferredLocation?.trim().toLowerCase() ?? "";
  const budgetMax = lead?.budgetMax ?? null;
  const filtered = candidates.filter((p) => {
    const price = p.price ? Number(p.price) : null;
    if (budgetMax !== null && price !== null && price > budgetMax * 1.15) return false;
    if (locLower && !p.location.toLowerCase().includes(locLower)) return false;
    return true;
  });

  const finalSet = (filtered.length > 0 ? filtered : candidates).slice(0, maxMatches);
  return finalSet.map((p) => ({
    id: p.id,
    title: p.title,
    location: p.location,
    propertyType: p.propertyType,
    bhk: p.bhk,
    price: p.price ? Number(p.price) : null,
    status: p.status,
  }));
}

export function renderWorkflowText(
  template: string,
  lead: WorkflowLeadSnapshot | null,
  matchedProperties: Array<{ title: string; location: string; price: number | null }> = []
): string {
  const propSummary =
    matchedProperties.length > 0
      ? matchedProperties
          .map(
            (p) =>
              `- ${p.title} (${p.location}${p.price ? `, INR ${p.price.toLocaleString("en-IN")}` : ""})`
          )
          .join("\n")
      : "No matching available listings currently filtered.";

  return template
    .replace(/\{\{\s*fullName\s*\}\}/gi, lead?.fullName ?? "Valued Customer")
    .replace(/\{\{\s*preferredLocation\s*\}\}/gi, lead?.preferredLocation ?? "your preferred location")
    .replace(/\{\{\s*preferredBhk\s*\}\}/gi, lead?.preferredBhk ? `${lead.preferredBhk} BHK` : "home")
    .replace(/\{\{\s*matchedProperties\s*\}\}/gi, propSummary);
}
