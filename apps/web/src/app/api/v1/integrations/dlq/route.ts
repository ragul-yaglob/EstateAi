import { NextRequest } from "next/server";
import { z } from "zod";
import { getAuthContextFromCookies } from "@/server/security/session";
import {
  getProviderHealthAndCircuitSummary,
  listCommunicationDlqItems,
  retryCommunicationDlqItem,
  rotateTenantIntegrationSecrets,
} from "@/server/services/provider-infra.service";
import { apiSuccess, getRequestMeta, handleApiError } from "@/server/http/api-response";
import { AuthorizationError } from "@/server/security/rbac";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("RETRY_DLQ"), dlqItemId: z.string().uuid(), companyId: z.string().uuid().optional() }),
  z.object({ action: z.literal("ROTATE_SECRETS"), companyId: z.string().uuid().optional() }),
]);

export async function GET(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const ctx = await getAuthContextFromCookies();
    if (!ctx) throw new AuthorizationError("Authentication required.", "UNAUTHORIZED", 401);
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const [health, dlqItems] = await Promise.all([
      getProviderHealthAndCircuitSummary(ctx, companyId),
      listCommunicationDlqItems(ctx, companyId),
    ]);
    return apiSuccess({ health, dlqItems }, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId);
  }
}

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  try {
    const ctx = await getAuthContextFromCookies();
    if (!ctx) throw new AuthorizationError("Authentication required.", "UNAUTHORIZED", 401);
    const input = actionSchema.parse(await request.json());
    if (input.action === "RETRY_DLQ") {
      const updated = await retryCommunicationDlqItem(ctx, input.dlqItemId, input.companyId);
      return apiSuccess(updated, { requestId: meta.requestId });
    }
    const rotated = await rotateTenantIntegrationSecrets(ctx, input.companyId, meta.ipAddress);
    return apiSuccess(rotated, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId);
  }
}
