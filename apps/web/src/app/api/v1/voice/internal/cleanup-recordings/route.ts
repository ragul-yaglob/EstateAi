import { NextRequest } from "next/server";
import { runInTenantTransaction } from "@/server/db/prisma";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";
import { AuthorizationError } from "@/server/security/rbac";
import { verifyInternalServiceSignature as verifyHmac } from "@/server/security/crypto";
import { writeAuditLog } from "@/server/services/audit.service";

export const dynamic = "force-dynamic";

/**
 * Signed internal endpoint invoked by Celery Beat daily to purge expired voice recording references.
 * Preserves all unexpired recordings (`recordingRetentionUntil > now`).
 */
export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const rawBody = await request.text();
    const companyId = request.headers.get("x-company-id") ?? "platform";
    const timestamp = request.headers.get("x-service-timestamp") ?? "";
    const signature = request.headers.get("x-service-signature") ?? "";

    const valid = verifyHmac({ companyId, body: rawBody, timestamp, signature });
    if (!valid) {
      throw new AuthorizationError("Invalid internal service signature.", "INVALID_SIGNATURE", 401);
    }

    const now = new Date();
    const cleaned = await runInTenantTransaction(null, true, async (tx) => {
      const expired = await tx.voiceCallLog.findMany({
        where: {
          recordingStorageKey: { not: null },
          recordingRetentionUntil: { lte: now },
        },
        select: { id: true, companyId: true },
        take: 200,
      });

      if (expired.length === 0) {
        return { purgedCount: 0 };
      }

      const ids = expired.map((r) => r.id);
      await tx.voiceCallLog.updateMany({
        where: { id: { in: ids } },
        data: { recordingStorageKey: null },
      });

      const byCompany = new Map<string, number>();
      for (const row of expired) {
        byCompany.set(row.companyId, (byCompany.get(row.companyId) ?? 0) + 1);
      }
      for (const [cid, count] of byCompany) {
        await writeAuditLog(
          {
            companyId: cid,
            actorUserId: null,
            action: "voice.recordings_retention_purged",
            resourceType: "voice_call_log",
            metadata: { purgedCount: count },
          },
          tx
        );
      }

      return { purgedCount: expired.length };
    });

    return apiSuccess(cleaned, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId);
  }
}
