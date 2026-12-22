import { AiEmbeddingScope, Prisma } from "@prisma/client";
import { runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { AuthContext } from "@/server/security/rbac";
import { assertCanManageAiAgents } from "@/server/ai-agents/security";
import { redactPii } from "@/server/ai-agents/pii";
import { writeAuditLog } from "@/server/services/audit.service";
import {
  computeContentHash,
  listTenantEmbeddingVersions,
  recordEmbeddingVersionProgress,
  registerEmbeddingVersion,
  sanitizePropertyEmbeddingText,
  syncCompanyNonAvailablePropertyEmbeddings,
} from "@/server/ml/embedding-registry";
import { formatPgVectorLiteral } from "@/server/ml/hybrid-search";
import { callPythonMlEmbed } from "@/server/ml/python-ml-client";
import type { EmbeddingBackfillInput } from "@/server/validation/ml";

export interface BackfillBatchResult {
  embeddingVersionId: string;
  companyId: string;
  scope: AiEmbeddingScope;
  modelName: string;
  versionTag: string;
  status: string;
  isActive: boolean;
  eligibleCount: number;
  alreadyUpToDateCount: number;
  attemptedCount: number;
  embeddedCount: number;
  failedCount: number;
  remainingCount: number;
  fallbackReason: string | null;
}

export interface VersionCoverageCheckResult {
  embeddingVersionId: string;
  scope: AiEmbeddingScope;
  eligibleCount: number;
  verifiedCount: number;
  missingIds: string[];
  mismatchIds: string[];
  readyToActivate: boolean;
}

export function buildKnowledgeChunkEmbeddingText(chunkText: string): {
  sanitizedText: string;
  contentHash: string;
} {
  const sanitizedText = redactPii(chunkText, 2000).trim();
  return {
    sanitizedText,
    contentHash: computeContentHash(sanitizedText),
  };
}

/**
 * Stages a bounded, resumable, strictly tenant-scoped embedding backfill batch into a non-active
 * `AiEmbeddingVersion` without interrupting any currently ACTIVE embedding version.
 */
export async function runTenantEmbeddingBackfillBatch(
  ctx: AuthContext,
  input: EmbeddingBackfillInput,
  ipAddress?: string | null
): Promise<BackfillBatchResult> {
  const companyId = assertCanManageAiAgents(ctx, input.companyId);
  const safeBatch = Math.max(1, Math.min(50, Math.trunc(input.batchSize)));

  // 1. Read eligible tenant targets & identify missing or content-hash-stale items inside short tenant tx
  const prep = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const version = await registerEmbeddingVersion(tx, {
      companyId,
      scope: input.scope,
      modelName: input.modelName,
      versionTag: input.versionTag,
    });

    if (input.scope === "PROPERTY") {
      const availableProps = await tx.property.findMany({
        where: { companyId, status: "AVAILABLE" },
        orderBy: { updatedAt: "desc" },
        take: 2000,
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

      await syncCompanyNonAvailablePropertyEmbeddings(
        tx,
        companyId,
        availableProps.map((p) => p.id)
      );

      const existingVectors = await tx.$queryRaw<
        Array<{ property_id: string; content_hash: string; has_vec: boolean; is_active: boolean }>
      >`
        SELECT
          property_id::text,
          content_hash,
          (embedding IS NOT NULL) AS has_vec,
          is_active
        FROM ai_property_embeddings
        WHERE company_id = ${companyId}::uuid
          AND embedding_version_id = ${version.id}::uuid
      `;
      const vecMap = new Map(existingVectors.map((r) => [r.property_id, r]));

      const pendingItems: Array<{ id: string; text: string; contentHash: string }> = [];
      let alreadyUpToDateCount = 0;

      for (const prop of availableProps) {
        const text = sanitizePropertyEmbeddingText({
          title: prop.title,
          location: prop.location,
          propertyType: prop.propertyType,
          bhk: prop.bhk,
          price: prop.price !== null ? Number(prop.price) : null,
          status: prop.status,
        });
        const contentHash = computeContentHash(text);
        const cur = vecMap.get(prop.id);
        if (cur && cur.has_vec && cur.is_active && cur.content_hash === contentHash) {
          alreadyUpToDateCount++;
        } else {
          pendingItems.push({ id: prop.id, text, contentHash });
        }
      }

      return {
        version,
        eligibleCount: availableProps.length,
        alreadyUpToDateCount,
        pendingSlice: pendingItems.slice(0, safeBatch),
        totalPendingCount: pendingItems.length,
      };
    }

    // KNOWLEDGE_CHUNK scope: strictly INDEXED documents in tenant
    const chunks = await tx.aiKnowledgeChunk.findMany({
      where: {
        companyId,
        document: { is: { companyId, status: "INDEXED" } },
      },
      orderBy: [{ createdAt: "asc" }],
      take: 3000,
      select: { id: true, chunkText: true },
    });

    const existingChunkVecs = await tx.$queryRaw<
      Array<{ chunk_id: string; content_hash: string; has_vec: boolean }>
    >`
      SELECT chunk_id::text, content_hash, (embedding IS NOT NULL) AS has_vec
      FROM ai_knowledge_chunk_embeddings
      WHERE company_id = ${companyId}::uuid
        AND embedding_version_id = ${version.id}::uuid
    `;
    const chunkVecMap = new Map(existingChunkVecs.map((r) => [r.chunk_id, r]));

    const pendingItems: Array<{ id: string; text: string; contentHash: string }> = [];
    let alreadyUpToDateCount = 0;

    for (const ch of chunks) {
      const { sanitizedText, contentHash } = buildKnowledgeChunkEmbeddingText(ch.chunkText);
      const cur = chunkVecMap.get(ch.id);
      if (cur && cur.has_vec && cur.content_hash === contentHash) {
        alreadyUpToDateCount++;
      } else {
        pendingItems.push({ id: ch.id, text: sanitizedText, contentHash });
      }
    }

    return {
      version,
      eligibleCount: chunks.length,
      alreadyUpToDateCount,
      pendingSlice: pendingItems.slice(0, safeBatch),
      totalPendingCount: pendingItems.length,
    };
  });

  // 2. Call stateless Python ONNX embedding endpoint OUTSIDE any DB transaction
  const embeddedItems: Array<{ id: string; text: string; contentHash: string; vector: number[] }> = [];
  let failedCount = 0;
  let fallbackReason: string | null = null;

  if (prep.pendingSlice.length > 0) {
    const pyRes = await callPythonMlEmbed(
      {
        company_id: companyId,
        actor_user_id: ctx.userId,
        scope: input.scope,
        items: prep.pendingSlice.map((item) => ({ item_id: item.id, text: item.text })),
        allow_download: input.allowDownload,
      },
      companyId,
      ctx.userId
    );

    if (!pyRes.ok) {
      failedCount = prep.pendingSlice.length;
      fallbackReason = pyRes.error;
    } else if (!pyRes.data.available) {
      failedCount = prep.pendingSlice.length;
      fallbackReason = pyRes.data.fallback_reason ?? "ONNX_EMBEDDER_UNAVAILABLE";
    } else {
      const vecById = new Map(
        pyRes.data.vectors
          .filter((v) => Array.isArray(v.embedding) && v.embedding.length === 384)
          .map((v) => [v.item_id, v])
      );
      for (const item of prep.pendingSlice) {
        const match = vecById.get(item.id);
        if (match?.embedding && match.content_hash === item.contentHash) {
          embeddedItems.push({
            id: item.id,
            text: item.text,
            contentHash: item.contentHash,
            vector: match.embedding,
          });
        } else {
          failedCount++;
          if (!fallbackReason && match && match.content_hash !== item.contentHash) {
            fallbackReason = "EMBEDDING_CONTENT_HASH_MISMATCH";
          }
        }
      }
    }
  }

  // 3. Persist verified vectors atomically & update version progress in PostgreSQL
  const finalized = await runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const now = new Date();
    for (const item of embeddedItems) {
      const vecLiteral = formatPgVectorLiteral(item.vector);
      if (input.scope === "PROPERTY") {
        await tx.$executeRaw`
          INSERT INTO ai_property_embeddings (
            id, company_id, property_id, embedding_version_id,
            content_hash, embedding_text, embedding, is_active, indexed_at, created_at, updated_at
          )
          VALUES (
            gen_random_uuid(),
            ${companyId}::uuid,
            ${item.id}::uuid,
            ${prep.version.id}::uuid,
            ${item.contentHash},
            ${item.text},
            ${vecLiteral}::vector,
            true,
            ${now},
            ${now},
            ${now}
          )
          ON CONFLICT (company_id, property_id, embedding_version_id)
          DO UPDATE SET
            content_hash = EXCLUDED.content_hash,
            embedding_text = EXCLUDED.embedding_text,
            embedding = EXCLUDED.embedding,
            is_active = true,
            indexed_at = EXCLUDED.indexed_at,
            updated_at = EXCLUDED.updated_at
        `;
      } else {
        await tx.$executeRaw`
          INSERT INTO ai_knowledge_chunk_embeddings (
            id, company_id, chunk_id, embedding_version_id,
            content_hash, embedding, indexed_at, created_at
          )
          VALUES (
            gen_random_uuid(),
            ${companyId}::uuid,
            ${item.id}::uuid,
            ${prep.version.id}::uuid,
            ${item.contentHash},
            ${vecLiteral}::vector,
            ${now},
            ${now}
          )
          ON CONFLICT (company_id, chunk_id, embedding_version_id)
          DO UPDATE SET
            content_hash = EXCLUDED.content_hash,
            embedding = EXCLUDED.embedding,
            indexed_at = EXCLUDED.indexed_at
        `;

        await tx.aiKnowledgeChunk.update({
          where: { id: item.id },
          data: {
            embeddingModel: input.modelName,
            embeddingVersion: input.versionTag,
            embeddingContentHash: item.contentHash,
            embeddedAt: now,
          },
        });
      }
    }

    const totalVerifiedCompleted = prep.alreadyUpToDateCount + embeddedItems.length;
    const updatedVersion = await recordEmbeddingVersionProgress(tx, {
      companyId,
      embeddingVersionId: prep.version.id,
      expectedCount: prep.eligibleCount,
      completedCount: totalVerifiedCompleted,
      failedCount,
      lastError: fallbackReason,
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "ai_embedding.backfill_batch",
        resourceType: "ai_embedding_version",
        resourceId: prep.version.id,
        metadata: {
          scope: input.scope,
          versionTag: input.versionTag,
          eligibleCount: prep.eligibleCount,
          embeddedCount: embeddedItems.length,
          failedCount,
          status: updatedVersion?.status ?? prep.version.status,
        },
        ipAddress,
      },
      tx
    );

    return updatedVersion ?? prep.version;
  });

  const remainingCount = Math.max(0, prep.totalPendingCount - embeddedItems.length);
  return {
    embeddingVersionId: finalized.id,
    companyId,
    scope: finalized.scope,
    modelName: finalized.modelName,
    versionTag: finalized.versionTag,
    status: finalized.status,
    isActive: finalized.isActive,
    eligibleCount: prep.eligibleCount,
    alreadyUpToDateCount: prep.alreadyUpToDateCount,
    attemptedCount: prep.pendingSlice.length,
    embeddedCount: embeddedItems.length,
    failedCount,
    remainingCount,
    fallbackReason,
  };
}

/**
 * Verifies exact 100% tenant coverage & SHA-256 content-hash integrity before allowing activation.
 */
export async function verifyEmbeddingVersionCoverage(
  tx: Prisma.TransactionClient,
  companyId: string,
  versionId: string,
  scope: AiEmbeddingScope
): Promise<VersionCoverageCheckResult> {
  if (scope === "PROPERTY") {
    const props = await tx.property.findMany({
      where: { companyId, status: "AVAILABLE" },
      select: {
        id: true,
        title: true,
        location: true,
        propertyType: true,
        bhk: true,
        price: true,
        status: true,
      },
      take: 5000,
    });
    const rows = await tx.$queryRaw<
      Array<{ property_id: string; content_hash: string; has_vec: boolean; is_active: boolean }>
    >`
      SELECT property_id::text, content_hash, (embedding IS NOT NULL) AS has_vec, is_active
      FROM ai_property_embeddings
      WHERE company_id = ${companyId}::uuid
        AND embedding_version_id = ${versionId}::uuid
    `;
    const rowMap = new Map(rows.map((r) => [r.property_id, r]));

    const missingIds: string[] = [];
    const mismatchIds: string[] = [];
    let verifiedCount = 0;

    for (const p of props) {
      const expectedHash = computeContentHash(
        sanitizePropertyEmbeddingText({
          title: p.title,
          location: p.location,
          propertyType: p.propertyType,
          bhk: p.bhk,
          price: p.price !== null ? Number(p.price) : null,
          status: p.status,
        })
      );
      const entry = rowMap.get(p.id);
      if (!entry || !entry.has_vec || !entry.is_active) {
        missingIds.push(p.id);
      } else if (entry.content_hash !== expectedHash) {
        mismatchIds.push(p.id);
      } else {
        verifiedCount++;
      }
    }

    return {
      embeddingVersionId: versionId,
      scope,
      eligibleCount: props.length,
      verifiedCount,
      missingIds,
      mismatchIds,
      readyToActivate: props.length > 0 && missingIds.length === 0 && mismatchIds.length === 0,
    };
  }

  const chunks = await tx.aiKnowledgeChunk.findMany({
    where: {
      companyId,
      document: { is: { companyId, status: "INDEXED" } },
    },
    select: { id: true, chunkText: true },
    take: 5000,
  });
  const rows = await tx.$queryRaw<
    Array<{ chunk_id: string; content_hash: string; has_vec: boolean }>
  >`
    SELECT chunk_id::text, content_hash, (embedding IS NOT NULL) AS has_vec
    FROM ai_knowledge_chunk_embeddings
    WHERE company_id = ${companyId}::uuid
      AND embedding_version_id = ${versionId}::uuid
  `;
  const rowMap = new Map(rows.map((r) => [r.chunk_id, r]));

  const missingIds: string[] = [];
  const mismatchIds: string[] = [];
  let verifiedCount = 0;

  for (const ch of chunks) {
    const { contentHash } = buildKnowledgeChunkEmbeddingText(ch.chunkText);
    const entry = rowMap.get(ch.id);
    if (!entry || !entry.has_vec) {
      missingIds.push(ch.id);
    } else if (entry.content_hash !== contentHash) {
      mismatchIds.push(ch.id);
    } else {
      verifiedCount++;
    }
  }

  return {
    embeddingVersionId: versionId,
    scope,
    eligibleCount: chunks.length,
    verifiedCount,
    missingIds,
    mismatchIds,
    readyToActivate: chunks.length > 0 && missingIds.length === 0 && mismatchIds.length === 0,
  };
}

/**
 * Atomically switches the tenant's active embedding version ONLY AFTER 100% live record coverage
 * and SHA-256 content-hash verification pass. Previous active version remains untouched if checks fail.
 */
export async function activateVerifiedEmbeddingVersion(
  ctx: AuthContext,
  embeddingVersionId: string,
  targetCompanyId?: string,
  ipAddress?: string | null
) {
  const companyId = assertCanManageAiAgents(ctx, targetCompanyId);

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const candidate = await tx.aiEmbeddingVersion.findFirst({
      where: { id: embeddingVersionId, companyId },
    });
    if (!candidate) {
      throw new ServiceError("EMBEDDING_VERSION_NOT_FOUND", "Embedding version not found.", 404);
    }

    const coverage = await verifyEmbeddingVersionCoverage(
      tx,
      companyId,
      candidate.id,
      candidate.scope
    );

    if (coverage.eligibleCount === 0) {
      throw new ServiceError(
        "EMBEDDING_BACKFILL_EMPTY",
        `Cannot activate embedding version: tenant has 0 eligible ${candidate.scope} records.`,
        409
      );
    }

    if (!coverage.readyToActivate) {
      throw new ServiceError(
        "EMBEDDING_BACKFILL_INCOMPLETE",
        `Cannot switch active version until coverage is 100% verified (verified=${coverage.verifiedCount}/${coverage.eligibleCount}, missing=${coverage.missingIds.length}, hashMismatches=${coverage.mismatchIds.length}).`,
        409
      );
    }

    const now = new Date();
    await tx.aiEmbeddingVersion.updateMany({
      where: {
        companyId,
        scope: candidate.scope,
        isActive: true,
        id: { not: candidate.id },
      },
      data: {
        isActive: false,
        status: "RETIRED",
        retiredAt: now,
      },
    });

    const activated = await tx.aiEmbeddingVersion.update({
      where: { id: candidate.id },
      data: {
        isActive: true,
        status: "ACTIVE",
        expectedCount: coverage.eligibleCount,
        completedCount: coverage.verifiedCount,
        failedCount: 0,
        lastError: null,
        activatedAt: now,
        retiredAt: null,
      },
    });

    await writeAuditLog(
      {
        companyId,
        actorUserId: ctx.userId,
        action: "ai_embedding_version.activated",
        resourceType: "ai_embedding_version",
        resourceId: activated.id,
        metadata: {
          scope: activated.scope,
          modelName: activated.modelName,
          versionTag: activated.versionTag,
          verifiedCount: coverage.verifiedCount,
        },
        ipAddress,
      },
      tx
    );

    return { activated, coverage };
  });
}

export async function getTenantEmbeddingOverview(
  ctx: AuthContext,
  targetCompanyId?: string,
  scope?: AiEmbeddingScope
) {
  const companyId = assertCanManageAiAgents(ctx, targetCompanyId);
  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const versions = await listTenantEmbeddingVersions(tx, companyId, scope);
    return { companyId, versions };
  });
}
