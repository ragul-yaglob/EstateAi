import { NextRequest } from "next/server";
import { requireAuth } from "@/server/security/session";
import { importLeadsFromCsv } from "@/server/services/lead-import.service";
import { apiSuccess, getRequestMeta, handleApiError, ServiceError } from "@/server/http/api-response";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const meta = getRequestMeta(request);
  let companyId: string | null = null;
  let actorUserId: string | null = null;
  try {
    const ctx = await requireAuth(request);
    companyId = ctx.companyId;
    actorUserId = ctx.userId;
    const form = await request.formData();
    const file = form.get("file");
    if (
      !file ||
      typeof file === "string" ||
      typeof (file as File).text !== "function" ||
      typeof (file as File).name !== "string"
    ) {
      throw new ServiceError("CSV_FILE_REQUIRED", "Choose a CSV file to import.", 400);
    }
    const csvFile = file as File;
    if (csvFile.size > 512 * 1024) {
      throw new ServiceError("CSV_TOO_LARGE", "CSV file must be 512 KB or smaller.", 413);
    }
    if (!csvFile.name.toLowerCase().endsWith(".csv")) {
      throw new ServiceError("CSV_FILE_TYPE_INVALID", "Choose a .csv file.", 400);
    }

    const result = await importLeadsFromCsv(
      ctx,
      await csvFile.text(),
      request.nextUrl.searchParams.get("companyId") ?? undefined,
      meta.ipAddress
    );
    return apiSuccess(result, { requestId: meta.requestId });
  } catch (error) {
    return handleApiError(error, meta.requestId, {
      companyId,
      actorUserId,
      ipAddress: meta.ipAddress,
      path: request.nextUrl.pathname,
    });
  }
}
