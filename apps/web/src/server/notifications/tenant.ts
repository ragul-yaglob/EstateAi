import { NextRequest } from "next/server";
import { ServiceError } from "@/server/http/api-response";
import { AuthContext } from "@/server/security/rbac";
import { resolveSelectedTenant, TENANT_SELECTION_COOKIE } from "@/server/services/tenant-context.service";

export async function resolveNotificationCompanyId(
  ctx: AuthContext,
  request: NextRequest,
  requestedCompanyId?: string
): Promise<string> {
  const selection = await resolveSelectedTenant(
    ctx,
    requestedCompanyId,
    request.cookies.get(TENANT_SELECTION_COOKIE)?.value
  );
  if (!selection.selectedCompanyId) {
    throw new ServiceError(
      "TENANT_CONTEXT_MISSING",
      "Select a tenant before viewing notifications.",
      400
    );
  }
  return selection.selectedCompanyId;
}
