import crypto from "node:crypto";
import type {
  AiEmbeddingIndexStatus,
  AiEmbeddingScope,
  Prisma,
  PropertyStatus,
} from "@prisma/client";
import { redactPii } from "@/server/ai-agents/pii";

export const EMBEDDING_DIMENSION = 384;

export function computeContentHash(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Formats sanitized non-PII structured property text for future Stage 9 embedding indexing.
 */
export function sanitizePropertyEmbeddingText(property: {
  title: string;
  location: string;
  propertyType: string;
  bhk: number | null;
  price: number | string | null;
  status: PropertyStatus | string;
}): string {
  const parts = [
    `Title: ${property.title}`,
    `Location: ${property.location}`,
    `Type: ${property.propertyType}`,
    property.bhk !== null ? `BHK: ${property.bhk}` : null,
    property.price !== null ? `Price: ${String(property.price)}` : null,
    `Status: ${property.status}`,
  ].filter((p): p is string => Boolean(p));

  return redactPii(parts.join(" | "), 1000);
}

/**
 * Computes normalized indexing coverage (0..1) and readiness eligibility.
 */
export function computeEmbeddingCoverage(params: {
  expectedCount: number;
  completedCount: number;
  failedCount: number;
}): {
  expectedCount: number;
  completedCount: number;
  failedCount: number;
  coverageRatio: number;
  isComplete: boolean;
} {
  const expectedCount = Math.max(0, Math.trunc(params.expectedCount));
  const completedCount = Math.max(0, Math.trunc(params.completedCount));
  const failedCount = Math.max(0, Math.trunc(params.failedCount));

  if (expectedCount === 0) {
    return {
      expectedCount: 0,
      completedCount,
      failedCount,
      coverageRatio: 1,
      isComplete: failedCount === 0,
    };
  }

  const coverageRatio = Math.min(1, completedCount / expectedCount);
  return {
    expectedCount,
    completedCount,
    failedCount,
    coverageRatio,
    isComplete: completedCount >= expectedCount && failedCount === 0,
  };
}

/**
 * Registers or fetches a tenant-scoped embedding version metadata row without generating vectors or activating it.
 */
export async function registerEmbeddingVersion(
  tx: Prisma.TransactionClient,
  input: {
    companyId: string;
    scope: AiEmbeddingScope;
    modelName: string;
    versionTag: string;
    expectedCount?: number;
    status?: AiEmbeddingIndexStatus;
  }
) {
  return tx.aiEmbeddingVersion.upsert({
    where: {
      companyId_scope_modelName_versionTag: {
        companyId: input.companyId,
        scope: input.scope,
        modelName: input.modelName,
        versionTag: input.versionTag,
      },
    },
    create: {
      companyId: input.companyId,
      scope: input.scope,
      modelName: input.modelName,
      versionTag: input.versionTag,
      dimension: EMBEDDING_DIMENSION,
      status: input.status ?? "BUILDING",
      isActive: false,
      expectedCount: Math.max(0, Math.trunc(input.expectedCount ?? 0)),
    },
    update: {
      ...(input.expectedCount !== undefined
        ? { expectedCount: Math.max(0, Math.trunc(input.expectedCount)) }
        : {}),
      ...(input.status !== undefined && input.status !== "ACTIVE"
        ? { status: input.status }
        : {}),
    },
  });
}

export async function recordEmbeddingVersionProgress(
  tx: Prisma.TransactionClient,
  input: {
    companyId: string;
    embeddingVersionId: string;
    completedCount: number;
    failedCount?: number;
    expectedCount?: number;
    lastError?: string | null;
  }
) {
  const existing = await tx.aiEmbeddingVersion.findFirst({
    where: { id: input.embeddingVersionId, companyId: input.companyId },
    select: { id: true, expectedCount: true, status: true },
  });
  if (!existing) {
    return null;
  }

  const coverage = computeEmbeddingCoverage({
    expectedCount: input.expectedCount ?? existing.expectedCount,
    completedCount: input.completedCount,
    failedCount: input.failedCount ?? 0,
  });

  const nextStatus: AiEmbeddingIndexStatus =
    existing.status === "ACTIVE"
      ? "ACTIVE"
      : coverage.failedCount > 0 && coverage.completedCount === 0
        ? "FAILED"
        : coverage.isComplete
          ? "READY"
          : "BUILDING";

  return tx.aiEmbeddingVersion.update({
    where: { id: existing.id },
    data: {
      expectedCount: coverage.expectedCount,
      completedCount: coverage.completedCount,
      failedCount: coverage.failedCount,
      lastError: input.lastError !== undefined ? input.lastError : null,
      status: nextStatus,
    },
  });
}

export async function listTenantEmbeddingVersions(
  tx: Prisma.TransactionClient,
  companyId: string,
  scope?: AiEmbeddingScope
) {
  const rows = await tx.aiEmbeddingVersion.findMany({
    where: {
      companyId,
      ...(scope ? { scope } : {}),
    },
    orderBy: [{ createdAt: "desc" }],
  });

  return rows.map((row) => ({
    ...row,
    coverage: computeEmbeddingCoverage({
      expectedCount: row.expectedCount,
      completedCount: row.completedCount,
      failedCount: row.failedCount,
    }),
  }));
}

/**
 * Ensures any property transitioning out of AVAILABLE has all its vector embeddings deactivated
 * (or marked inactive) so non-available inventory can never surface in semantic retrieval.
 */
export async function syncPropertyEmbeddingAvailability(
  tx: Prisma.TransactionClient,
  companyId: string,
  propertyId: string,
  status: PropertyStatus | string
): Promise<{ deactivatedCount: number }> {
  if (status === "AVAILABLE") {
    return { deactivatedCount: 0 };
  }

  const res = await tx.aiPropertyEmbedding.updateMany({
    where: {
      companyId,
      propertyId,
      isActive: true,
    },
    data: {
      isActive: false,
    },
  });

  return { deactivatedCount: res.count };
}

/**
 * Batch-deactivates property embeddings for all properties outside the active AVAILABLE ID set.
 */
export async function syncCompanyNonAvailablePropertyEmbeddings(
  tx: Prisma.TransactionClient,
  companyId: string,
  availablePropertyIds: string[]
): Promise<{ deactivatedCount: number }> {
  const res = await tx.aiPropertyEmbedding.updateMany({
    where: {
      companyId,
      isActive: true,
      ...(availablePropertyIds.length > 0
        ? { propertyId: { notIn: availablePropertyIds } }
        : {}),
    },
    data: { isActive: false },
  });

  return { deactivatedCount: res.count };
}
