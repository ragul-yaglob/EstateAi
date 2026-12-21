import { Prisma } from "@prisma/client";

const SENSITIVE_KEY_PATTERN =
  /^(password|passcode|pin|secret|token|access_token|refresh_token|api_key|apikey|authorization|cookie|private_key|aadhaar|pan|card_number|cvv|account_number|bank_account|iban|raw_prompt|raw_message)$/i;

const EMAIL_REGEX = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const JWT_REGEX = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const BEARER_REGEX = /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi;
const SECRET_KV_REGEX =
  /\b(password|passwd|pwd|secret|api_key|apikey|access_token|refresh_token|token)\s*[:=]\s*([^\s,;'"`]{4,})/gi;
const SECRET_PREFIX_REGEX = /\b(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{12,}|EAAG[A-Za-z0-9]{20,})\b/g;
const PAN_REGEX = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g;
const AADHAAR_REGEX = /(?<![+\d-])([2-9][0-9]{3}[\s-]?[0-9]{4}[\s-]?[0-9]{4})(?![\s-]?\d)/g;
const BANK_CONTEXT_REGEX =
  /\b(?:account(?:\s*(?:no|num|number))?|a\/c(?:\s*no)?|ifsc|iban|routing(?:\s*no)?)\s*[:#-]?\s*([A-Z]{4}0[A-Z0-9]{6}|[0-9]{9,18}|[A-Z]{2}[0-9]{2}[A-Z0-9]{10,26})\b/gi;
const CARD_CANDIDATE_REGEX = /(?<!\+)\b(?:\d[\s-]?){13,19}\b/g;
const INTL_PHONE_REGEX = /(?<!\w)\+[1-9][0-9\s().-]{7,18}[0-9]\b/g;
const IN_MOBILE_REGEX = /(?<![+\d])\b[6-9][0-9]{9}\b/g;
const LABELED_PHONE_REGEX = /\b(?:phone|mobile|tel|whatsapp|contact)\s*[:#-]?\s*([+0-9][0-9\s().-]{7,16}[0-9])\b/gi;

function passesLuhn(digits: string): boolean {
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = Number(digits[i]);
    if (!Number.isFinite(digit)) return false;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

/**
 * Deterministically scrubs PII, payment credentials, Indian tax/ID numbers, bank details,
 * passwords, and tokens/secrets before persisting AI inputs, outputs, memories, or logs.
 */
export function redactPii(input: string, maxLength = 2000): string {
  if (!input) return "";

  let scrubbed = input
    .replace(JWT_REGEX, "[REDACTED_TOKEN]")
    .replace(BEARER_REGEX, "Bearer [REDACTED_TOKEN]")
    .replace(SECRET_PREFIX_REGEX, "[REDACTED_SECRET]")
    .replace(SECRET_KV_REGEX, (_m, key: string) => `${key}=[REDACTED_SECRET]`)
    .replace(EMAIL_REGEX, (email) => {
      const atIdx = email.indexOf("@");
      const first = email[0] ?? "*";
      const domain = atIdx >= 0 ? email.slice(atIdx + 1) : "redacted";
      return `[REDACTED_EMAIL:${first}***@${domain}]`;
    })
    .replace(PAN_REGEX, "[REDACTED_PAN]")
    .replace(BANK_CONTEXT_REGEX, "[REDACTED_BANK]")
    .replace(CARD_CANDIDATE_REGEX, (candidate) => {
      const digits = candidate.replace(/\D/g, "");
      if (digits.length >= 13 && digits.length <= 19 && passesLuhn(digits)) {
        return `[REDACTED_CARD:****${digits.slice(-4)}]`;
      }
      return candidate;
    })
    .replace(INTL_PHONE_REGEX, "[REDACTED_PHONE]")
    .replace(LABELED_PHONE_REGEX, "[REDACTED_PHONE]")
    .replace(AADHAAR_REGEX, "[REDACTED_AADHAAR]")
    .replace(IN_MOBILE_REGEX, "[REDACTED_PHONE]");

  if (scrubbed.length > maxLength) {
    scrubbed = `${scrubbed.slice(0, maxLength - 3)}...`;
  }
  return scrubbed;
}

/**
 * Deeply redacts PII/secrets inside arbitrary JSON payloads with bounded recursion depth.
 */
export function redactPiiObject(
  value: unknown,
  maxDepth = 5,
  maxStringLen = 1000
): Prisma.InputJsonValue {
  const walk = (node: unknown, depth: number): unknown => {
    if (node === null || node === undefined) return null;
    if (typeof node === "string") return redactPii(node, maxStringLen);
    if (typeof node === "number" || typeof node === "boolean") return node;
    if (node instanceof Date) return node.toISOString();

    if (depth >= maxDepth) {
      return "[TRUNCATED_DEPTH]";
    }

    if (Array.isArray(node)) {
      return node.slice(0, 50).map((item) => walk(item, depth + 1));
    }

    if (typeof node === "object") {
      const out: Record<string, unknown> = {};
      const entries = Object.entries(node as Record<string, unknown>).slice(0, 80);
      for (const [key, val] of entries) {
        if (SENSITIVE_KEY_PATTERN.test(key)) {
          out[key] = "[REDACTED]";
        } else {
          out[key] = walk(val, depth + 1);
        }
      }
      return out;
    }

    return redactPii(String(node), maxStringLen);
  };

  return walk(value, 0) as Prisma.InputJsonValue;
}

/**
 * Guarantees AI audit logs record strictly action, outcome, identifiers, and safe counters —
 * never raw prompts, raw customer messages, RAG snippet text, or PII payloads.
 */
export function buildSanitizedAiAuditMetadata(params: {
  agentType: string;
  agentRunId?: string | null;
  leadId?: string | null;
  idempotencyKey?: string | null;
  outcome: string;
  executionMode?: string | null;
  toolCallCount?: number;
  blockedCount?: number;
  approvalQueued?: boolean;
  purgedCount?: number;
}): Record<string, unknown> {
  return {
    agentType: params.agentType,
    ...(params.agentRunId ? { agentRunId: params.agentRunId } : {}),
    ...(params.leadId ? { leadId: params.leadId } : {}),
    ...(params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : {}),
    outcome: params.outcome,
    ...(params.executionMode ? { executionMode: params.executionMode } : {}),
    ...(params.toolCallCount !== undefined ? { toolCallCount: params.toolCallCount } : {}),
    ...(params.blockedCount !== undefined ? { blockedCount: params.blockedCount } : {}),
    ...(params.approvalQueued !== undefined ? { approvalQueued: params.approvalQueued } : {}),
    ...(params.purgedCount !== undefined ? { purgedCount: params.purgedCount } : {}),
  };
}
