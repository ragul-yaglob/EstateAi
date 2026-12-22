import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { AuthorizationError, type AuthContext } from "@/server/security/rbac";

const {
  mockEmbVersionFindFirst,
  mockEmbVersionFindMany,
  mockEmbVersionUpsert,
  mockEmbVersionUpdate,
  mockEmbVersionUpdateMany,
  mockPropertyFindMany,
  mockPropertyEmbUpdateMany,
  mockChunkFindMany,
  mockChunkUpdate,
  mockLeadFindFirst,
  mockLeadInterestFindMany,
  mockAuditCreate,
  mockQueryRaw,
  mockExecuteRaw,
  mockExecuteRawUnsafe,
} = vi.hoisted(() => ({
  mockEmbVersionFindFirst: vi.fn(),
  mockEmbVersionFindMany: vi.fn(),
  mockEmbVersionUpsert: vi.fn(),
  mockEmbVersionUpdate: vi.fn(),
  mockEmbVersionUpdateMany: vi.fn(),
  mockPropertyFindMany: vi.fn(),
  mockPropertyEmbUpdateMany: vi.fn(),
  mockChunkFindMany: vi.fn(),
  mockChunkUpdate: vi.fn(),
  mockLeadFindFirst: vi.fn(),
  mockLeadInterestFindMany: vi.fn(),
  mockAuditCreate: vi.fn(),
  mockQueryRaw: vi.fn(),
  mockExecuteRaw: vi.fn(),
  mockExecuteRawUnsafe: vi.fn(),
}));

const { mockCallEmbed } = vi.hoisted(() => ({
  mockCallEmbed: vi.fn(),
}));

vi.mock("@/server/db/prisma", async () => {
  const actual = await vi.importActual<typeof import("@/server/db/prisma")>("@/server/db/prisma");
  const mockTx = {
    $executeRaw: mockExecuteRaw.mockResolvedValue(1),
    $executeRawUnsafe: mockExecuteRawUnsafe.mockResolvedValue(1),
    $queryRaw: mockQueryRaw,
    aiEmbeddingVersion: {
      findFirst: mockEmbVersionFindFirst,
      findMany: mockEmbVersionFindMany,
      upsert: mockEmbVersionUpsert,
      update: mockEmbVersionUpdate,
      updateMany: mockEmbVersionUpdateMany,
    },
    aiPropertyEmbedding: {
      updateMany: mockPropertyEmbUpdateMany,
    },
    property: {
      findMany: mockPropertyFindMany,
    },
    aiKnowledgeChunk: {
      findMany: mockChunkFindMany,
      update: mockChunkUpdate,
    },
    lead: {
      findFirst: mockLeadFindFirst,
    },
    leadPropertyInterest: {
      findMany: mockLeadInterestFindMany,
    },
    auditLog: {
      create: mockAuditCreate,
    },
  };
  const fakeClient = {
    ...mockTx,
    $transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
  } as unknown as PrismaClient;

  return {
    ...actual,
    prisma: fakeClient,
    runInTenantTransaction: (
      companyId: string | null,
      isSuperAdmin: boolean,
      fn: (tx: unknown) => Promise<unknown>
    ) => actual.runInTenantTransaction(companyId, isSuperAdmin, fn as never, fakeClient),
  };
});

vi.mock("@/server/ml/python-ml-client", async () => {
  const actual = await vi.importActual<typeof import("@/server/ml/python-ml-client")>(
    "@/server/ml/python-ml-client"
  );
  return {
    ...actual,
    callPythonMlEmbed: mockCallEmbed,
  };
});

import { ServiceError } from "@/server/http/api-response";
import {
  computeContentHash,
  sanitizePropertyEmbeddingText,
} from "@/server/ml/embedding-registry";
import {
  formatPgVectorLiteral,
  normalizeRankingWeights,
  searchHybridProperties,
} from "@/server/ml/hybrid-search";
import {
  activateVerifiedEmbeddingVersion,
  runTenantEmbeddingBackfillBatch,
} from "@/server/ml/embedding-backfill";
import { hybridSearchPropertiesForUser } from "@/server/ml/ml.service";
import { prisma } from "@/server/db/prisma";

const COMP_A = "11111111-1111-4111-8111-1111111111aa";
const COMP_B = "22222222-2222-4222-8222-2222222222bb";

const ownerCtx: AuthContext = {
  userId: "u-owner",
  companyId: COMP_A,
  companyName: "Alpha Realty",
  companySlug: "alpha-realty",
  email: "owner@alpha.test",
  fullName: "Owner",
  role: "COMPANY_OWNER",
  sessionId: "sess-p3",
};

const repCtx: AuthContext = {
  ...ownerCtx,
  userId: "u-rep-1",
  role: "SALES_REP",
};

const VALID_VEC = Array.from({ length: 384 }, (_, idx) => (idx === 0 ? 1 : 0));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Stage 9 Phase 3 — Hybrid Search Ranking, Fallbacks & Exact/HNSW Safeguards", () => {
  it("normalizes weights cleanly and rejects invalid vector dimensions or NaNs", () => {
    const wVec = normalizeRankingWeights(undefined, true);
    expect(wVec.semantic + wVec.ftsKeyword + wVec.structuredFit + wVec.behavioral).toBeCloseTo(1, 5);
    expect(wVec.semantic).toBeGreaterThan(0);

    const wFallback = normalizeRankingWeights(undefined, false);
    expect(wFallback.semantic).toBe(0);
    expect(wFallback.ftsKeyword + wFallback.structuredFit + wFallback.behavioral).toBeCloseTo(1, 5);

    expect(() => formatPgVectorLiteral([1, 2, 3])).toThrowError(/INVALID_EMBEDDING_DIM/);
    expect(() => formatPgVectorLiteral([Number.NaN, ...Array(383).fill(0)])).toThrowError(
      /INVALID_EMBEDDING_VALUE/
    );
    expect(formatPgVectorLiteral(VALID_VEC).startsWith("[1,0,0")).toBe(true);
  });

  it("uses exact-search for small datasets and detects HNSW underfill safely", async () => {
    // 1. Small dataset (<= threshold=500): uses SET LOCAL enable_indexscan = off
    mockEmbVersionFindFirst.mockResolvedValueOnce({
      id: "ev-1",
      modelName: "BAAI/bge-small-en-v1.5",
      versionTag: "v1",
    });
    mockLeadInterestFindMany.mockResolvedValueOnce([{ propertyId: "p-1" }]);
    mockQueryRaw
      .mockResolvedValueOnce([{ cnt: 2 }]) // count
      .mockResolvedValueOnce([{ id: "p-1", semantic_score: 0.92 }]) // exact vector
      .mockResolvedValueOnce([
        {
          id: "p-1",
          title: "Adyar Sea Breeze Villa",
          location: "Adyar",
          property_type: "VILLA",
          bhk: 3,
          price: 15000000,
          status: "AVAILABLE",
          enquiry_count: 10,
          fts_rank: 0.7,
        },
        {
          id: "p-sold",
          title: "Should Be Excluded",
          location: "Adyar",
          property_type: "VILLA",
          bhk: 3,
          price: 15000000,
          status: "SOLD",
          enquiry_count: 50,
          fts_rank: 0.9,
        },
      ]);

    const exactRes = await searchHybridProperties(prisma, {
      companyId: COMP_A,
      leadId: "lead-1",
      query: "sea breeze adyar villa",
      queryEmbedding: VALID_VEC,
      location: "Adyar",
      propertyType: "VILLA",
      bhk: 3,
      budgetMax: 16000000,
      smallDatasetThreshold: 500,
      limit: 5,
    });

    expect(exactRes.diagnostics.searchMode).toBe("EXACT_VECTOR_FTS");
    expect(exactRes.diagnostics.vectorUsed).toBe(true);
    expect(exactRes.items.map((i) => i.id)).toEqual(["p-1"]); // SOLD filtered out
    expect(exactRes.items[0].hasLeadInterest).toBe(true);
    expect(mockExecuteRawUnsafe).toHaveBeenCalledWith("SET LOCAL enable_indexscan = off");

    // 2. Large inventory > smallDatasetThreshold + underfilled HNSW triggers exact fallback
    vi.clearAllMocks();
    mockEmbVersionFindFirst.mockResolvedValueOnce({
      id: "ev-1",
      modelName: "BAAI/bge-small-en-v1.5",
      versionTag: "v1",
    });
    mockQueryRaw
      .mockResolvedValueOnce([{ cnt: 800 }]) // > 500
      .mockResolvedValueOnce([{ id: "p-1", semantic_score: 0.8 }]) // HNSW underfilled (1 < limit 3)
      .mockResolvedValueOnce([
        { id: "p-1", semantic_score: 0.8 },
        { id: "p-2", semantic_score: 0.77 },
        { id: "p-3", semantic_score: 0.71 },
      ]) // exact retry recovers 3
      .mockResolvedValueOnce([
        {
          id: "p-1",
          title: "One",
          location: "OMR",
          property_type: "APARTMENT",
          bhk: 3,
          price: 9000000,
          status: "AVAILABLE",
          enquiry_count: 2,
          fts_rank: 0.4,
        },
        {
          id: "p-2",
          title: "Two",
          location: "OMR",
          property_type: "APARTMENT",
          bhk: 3,
          price: 9500000,
          status: "AVAILABLE",
          enquiry_count: 1,
          fts_rank: 0.3,
        },
        {
          id: "p-3",
          title: "Three",
          location: "OMR",
          property_type: "APARTMENT",
          bhk: 3,
          price: 9800000,
          status: "AVAILABLE",
          enquiry_count: 0,
          fts_rank: 0.2,
        },
      ]);

    const hnswUnderfill = await searchHybridProperties(prisma, {
      companyId: COMP_A,
      query: "omr 3bhk",
      queryEmbedding: VALID_VEC,
      limit: 3,
      smallDatasetThreshold: 500,
    });

    expect(mockExecuteRawUnsafe).toHaveBeenCalledWith("SET LOCAL hnsw.iterative_scan = 'strict_order'");
    expect(hnswUnderfill.diagnostics.underfillExactFallbackUsed).toBe(true);
    expect(hnswUnderfill.diagnostics.searchMode).toBe("EXACT_VECTOR_FTS");
    expect(hnswUnderfill.items).toHaveLength(3);
  });

  it("falls back to FTS+structured search cleanly when ONNX service or embeddings are unavailable", async () => {
    mockEmbVersionFindMany.mockResolvedValueOnce([{ scope: "PROPERTY" }]);
    mockCallEmbed.mockResolvedValueOnce({ ok: false, error: "ML_SERVICE_UNREACHABLE" });
    mockEmbVersionFindFirst.mockResolvedValueOnce({
      id: "ev-1",
      modelName: "BAAI/bge-small-en-v1.5",
      versionTag: "v1",
    });
    mockQueryRaw.mockResolvedValueOnce([
      {
        id: "p-fts",
        title: "Velachery 2BHK",
        location: "Velachery",
        property_type: "APARTMENT",
        bhk: 2,
        price: 7500000,
        status: "AVAILABLE",
        enquiry_count: 4,
        fts_rank: 0.85,
      },
    ]);

    const out = await hybridSearchPropertiesForUser(ownerCtx, {
      query: "velachery 2bhk",
      limit: 5,
    });

    expect(out.diagnostics.searchMode).toBe("FTS_STRUCTURED_FALLBACK");
    expect(out.diagnostics.vectorUsed).toBe(false);
    expect(out.diagnostics.fallbackReason).toBe("ML_SERVICE_UNREACHABLE");
    expect(out.items[0].id).toBe("p-fts");
  });

  it("blocks cross-tenant search and unassigned SALES_REP leadId search", async () => {
    await expect(
      hybridSearchPropertiesForUser(ownerCtx, { companyId: COMP_B, limit: 5 })
    ).rejects.toThrowError(AuthorizationError);

    mockLeadFindFirst.mockResolvedValueOnce(null);
    await expect(
      hybridSearchPropertiesForUser(repCtx, {
        leadId: "00000000-0000-4000-8000-000000000999",
        limit: 5,
      })
    ).rejects.toThrowError(ServiceError);
  });
});

describe("Stage 9 Phase 3 — Dual-Version Backfill, Hash Verification & Atomic Activation", () => {
  it("resumes interrupted backfills incrementally using content hashes and refuses incomplete activation", async () => {
    const prop1 = {
      id: "prop-1",
      title: "Adyar Villa",
      location: "Adyar",
      propertyType: "VILLA",
      bhk: 4,
      price: 18000000,
      status: "AVAILABLE",
    };
    const prop2 = {
      id: "prop-2",
      title: "OMR Flat",
      location: "OMR",
      propertyType: "APARTMENT",
      bhk: 3,
      price: 9500000,
      status: "AVAILABLE",
    };
    const hash1 = computeContentHash(sanitizePropertyEmbeddingText(prop1));

    // Step 1: Interrupted batch where prop-1 is already indexed with matching hash, prop-2 pending, batchSize=1
    mockEmbVersionUpsert.mockResolvedValueOnce({
      id: "ev-v2",
      companyId: COMP_A,
      scope: "PROPERTY",
      modelName: "BAAI/bge-small-en-v1.5",
      versionTag: "v2",
      status: "BUILDING",
      isActive: false,
    });
    mockPropertyFindMany.mockResolvedValueOnce([prop1, prop2]);
    mockPropertyEmbUpdateMany.mockResolvedValueOnce({ count: 0 });
    mockQueryRaw.mockResolvedValueOnce([
      { property_id: "prop-1", content_hash: hash1, has_vec: true, is_active: true },
    ]);

    const hash2 = computeContentHash(sanitizePropertyEmbeddingText(prop2));
    mockCallEmbed.mockResolvedValueOnce({
      ok: true,
      data: {
        ok: true,
        company_id: COMP_A,
        model_name: "BAAI/bge-small-en-v1.5",
        version_tag: "v2",
        dimension: 384,
        available: true,
        vectors: [
          {
            item_id: "prop-2",
            content_hash: hash2,
            sanitized_char_count: 60,
            embedding: VALID_VEC,
          },
        ],
      },
    });
    mockEmbVersionFindFirst.mockResolvedValueOnce({
      id: "ev-v2",
      expectedCount: 2,
      status: "BUILDING",
    });
    mockEmbVersionUpdate.mockResolvedValueOnce({
      id: "ev-v2",
      scope: "PROPERTY",
      modelName: "BAAI/bge-small-en-v1.5",
      versionTag: "v2",
      status: "READY",
      isActive: false,
    });
    mockAuditCreate.mockResolvedValueOnce({ id: "aud-bf" });

    const batchRes = await runTenantEmbeddingBackfillBatch(ownerCtx, {
      scope: "PROPERTY",
      modelName: "BAAI/bge-small-en-v1.5",
      versionTag: "v2",
      batchSize: 1,
      allowDownload: false,
    });

    expect(batchRes.alreadyUpToDateCount).toBe(1);
    expect(batchRes.embeddedCount).toBe(1);
    expect(batchRes.remainingCount).toBe(0);
    expect(batchRes.status).toBe("READY");
    // Ensures Python ONLY embedded prop-2 (resumable, skipped already-hashed prop-1)
    expect(mockCallEmbed.mock.calls[0][0].items).toHaveLength(1);
    expect(mockCallEmbed.mock.calls[0][0].items[0].item_id).toBe("prop-2");

    // Step 2: Refuse atomic switch when hash mismatches on prop-2
    mockEmbVersionFindFirst.mockResolvedValueOnce({
      id: "ev-v2",
      companyId: COMP_A,
      scope: "PROPERTY",
      modelName: "BAAI/bge-small-en-v1.5",
      versionTag: "v2",
      status: "READY",
      isActive: false,
    });
    mockPropertyFindMany.mockResolvedValueOnce([prop1, prop2]);
    mockQueryRaw.mockResolvedValueOnce([
      { property_id: "prop-1", content_hash: hash1, has_vec: true, is_active: true },
      { property_id: "prop-2", content_hash: "stale_hash", has_vec: true, is_active: true },
    ]);

    await expect(
      activateVerifiedEmbeddingVersion(ownerCtx, "ev-v2")
    ).rejects.toThrowError(/coverage is 100% verified/i);
    expect(mockEmbVersionUpdateMany).not.toHaveBeenCalled();

    // Step 3: Atomic switch succeeds when 100% coverage & SHA-256 hashes match
    mockEmbVersionFindFirst.mockResolvedValueOnce({
      id: "ev-v2",
      companyId: COMP_A,
      scope: "PROPERTY",
      modelName: "BAAI/bge-small-en-v1.5",
      versionTag: "v2",
      status: "READY",
      isActive: false,
    });
    mockPropertyFindMany.mockResolvedValueOnce([prop1, prop2]);
    mockQueryRaw.mockResolvedValueOnce([
      { property_id: "prop-1", content_hash: hash1, has_vec: true, is_active: true },
      { property_id: "prop-2", content_hash: hash2, has_vec: true, is_active: true },
    ]);
    mockEmbVersionUpdateMany.mockResolvedValueOnce({ count: 1 });
    mockEmbVersionUpdate.mockResolvedValueOnce({
      id: "ev-v2",
      scope: "PROPERTY",
      modelName: "BAAI/bge-small-en-v1.5",
      versionTag: "v2",
      status: "ACTIVE",
      isActive: true,
    });
    mockAuditCreate.mockResolvedValueOnce({ id: "aud-act" });

    const activated = await activateVerifiedEmbeddingVersion(ownerCtx, "ev-v2");
    expect(activated.activated.isActive).toBe(true);
    expect(activated.coverage.readyToActivate).toBe(true);
    expect(mockEmbVersionUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ isActive: false, status: "RETIRED" }),
      })
    );
  });
});
