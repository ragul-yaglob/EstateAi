import { NextRequest } from "next/server";
import { verifyInternalServiceSignature } from "@/server/security/crypto";
import { ServiceError, apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";
import {
  claimAndProcessAutomationEvents,
  recoverAndAdvanceDueRuns,
  scanDueAndOverdueFollowUps,
} from "@/server/services/workflow-engine.service";
import { expireOverdueWorkflowApprovals } from "@/server/services/workflow.service";
import { purgeExpiredAiRecords } from "@/server/ai-agents/memory-lifecycle";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const rawBody = await request.text();
    const workerScope = request.headers.get("x-company-id") ?? request.headers.get("x-worker-id") ?? "";
    const workerId = request.headers.get("x-worker-id") ?? "celery-beat-worker";
    const timestamp = request.headers.get("x-service-timestamp") ?? "";
    const signature = request.headers.get("x-service-signature") ?? "";

    const valid = verifyInternalServiceSignature({
      companyId: workerScope,
      body: rawBody,
      timestamp,
      signature,
      maxAgeSeconds: 60,
    });
    if (!valid || !workerScope) {
      throw new ServiceError(
        "UNAUTHORIZED_INTERNAL_WORKER",
        "Invalid or expired internal worker HMAC signature.",
        401
      );
    }

    // 1. Strictly independent overdue approval expiration sweep (never executes/resumes actions)
    const approvals = await expireOverdueWorkflowApprovals(`worker_sweep:${workerId}`, 50);

    // 2. Scan due / overdue CRM follow-ups idempotently
    const followUps = await scanDueAndOverdueFollowUps(50);

    // 3. Claim pending / abandoned automation events (FOR UPDATE SKIP LOCKED)
    const events = await claimAndProcessAutomationEvents(workerId, 25);

    // 4. Recover crashed runs (expired leases) and advance due DELAY / timeout runs
    const runs = await recoverAndAdvanceDueRuns(workerId, 25);

    // 5. Purge expired Stage 8 AI checkpoints, lead memories, and agent runs (+ Redis sync)
    const aiRetention = await purgeExpiredAiRecords(100);

    return apiSuccess(
      {
        workerId,
        approvals,
        followUps,
        events,
        runs,
        aiRetention,
      },
      { requestId: meta.requestId }
    );
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
