import { z } from "zod";

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1).optional(),
  DIRECT_URL: z.string().min(1).optional(),
  SESSION_SECRET: z
    .string()
    .min(32, "SESSION_SECRET must be at least 32 characters")
    .default("dev_only_replace_with_64_char_random_hex_secret_for_sessions_001"),
  INTERNAL_SERVICE_SECRET: z
    .string()
    .min(32, "INTERNAL_SERVICE_SECRET must be at least 32 characters")
    .default("dev_only_replace_with_64_char_random_hex_secret_for_hmac_002"),
  ENCRYPTION_MASTER_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "ENCRYPTION_MASTER_KEY must be a 64-char hex string (32 bytes)")
    .default("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"),
  ENCRYPTION_MASTER_KEY_PREVIOUS: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined))
    .refine(
      (v) => v === undefined || /^[0-9a-fA-F]{64}$/.test(v),
      "ENCRYPTION_MASTER_KEY_PREVIOUS must be a 64-char hex string (32 bytes)"
    ),
  AI_SERVICE_URL: z
    .string()
    .default("http://localhost:8000")
    .refine(
      (v) => v === "disabled" || z.string().url().safeParse(v).success,
      "AI_SERVICE_URL must be a valid URL or 'disabled'"
    ),
  AI_FALLBACK_MODE: z.enum(["auto", "deterministic"]).default("auto"),
  NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
  REDIS_URL: z.string().default("redis://localhost:6380/0"),
  TRUSTED_PROXY_IPS: z.string().default(""),
  DISABLE_PUBLIC_REGISTRATION: z.enum(["true", "false"]).default("false"),
});

const DEFAULT_ENCRYPTION_MASTER_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cachedEnv: ServerEnv | null = null;

export function getServerEnv(): ServerEnv {
  if (cachedEnv) {
    return cachedEnv;
  }

  const parsed = serverEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }

  if (parsed.data.NODE_ENV === "production") {
    if (!parsed.data.DATABASE_URL) {
      throw new Error("DATABASE_URL is required in production.");
    }
    if (
      parsed.data.SESSION_SECRET.startsWith("dev_only_") ||
      parsed.data.INTERNAL_SERVICE_SECRET.startsWith("dev_only_")
    ) {
      throw new Error("Development fallback secrets are forbidden in production.");
    }
    if (
      parsed.data.ENCRYPTION_MASTER_KEY.toLowerCase() === DEFAULT_ENCRYPTION_MASTER_KEY ||
      /^([0-9a-fA-F])\1{63}$/.test(parsed.data.ENCRYPTION_MASTER_KEY)
    ) {
      throw new Error("Default or trivial ENCRYPTION_MASTER_KEY is forbidden in production.");
    }
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}

export function resetServerEnvCacheForTest(): void {
  cachedEnv = null;
}

export function auditProductionEnvReadiness(
  env: ServerEnv = getServerEnv(),
  extraEnv: Record<string, string | undefined> = process.env
): { readyForPublicProd: boolean; issues: string[] } {
  const issues: string[] = [];

  if (!env.NEXT_PUBLIC_APP_URL.startsWith("https://")) {
    issues.push("NEXT_PUBLIC_APP_URL must use https:// for Secure cookies and HSTS.");
  }
  if (!env.REDIS_URL.startsWith("rediss://")) {
    issues.push("REDIS_URL should use rediss:// (TLS) for managed production Redis.");
  }
  if (!env.TRUSTED_PROXY_IPS.trim()) {
    issues.push("TRUSTED_PROXY_IPS should list trusted reverse-proxy IPs.");
  }
  if (!env.DATABASE_URL || !env.DATABASE_URL.includes("sslmode=require")) {
    issues.push("DATABASE_URL must include sslmode=require.");
  }
  const ollamaUrl = (extraEnv.OLLAMA_BASE_URL ?? "").trim().toLowerCase();
  if (ollamaUrl.includes("localhost") || ollamaUrl.includes("127.0.0.1") || ollamaUrl.includes("host.docker.internal")) {
    issues.push("OLLAMA_BASE_URL must not target localhost or host.docker.internal in multi-host production.");
  }

  return { readyForPublicProd: issues.length === 0, issues };
}
