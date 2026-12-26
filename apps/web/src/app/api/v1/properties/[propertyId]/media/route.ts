import { NextRequest } from "next/server";
import { ServiceError } from "@/server/http/api-response";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { uploadPropertyImage } from "@/server/services/property.service";

export const dynamic = "force-dynamic";

const MAX_MULTIPART_BYTES = 5 * 1024 * 1024 + 64 * 1024;

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ propertyId: string }> }
) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const contentLength = Number(request.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > MAX_MULTIPART_BYTES) {
      throw new ServiceError("PROPERTY_IMAGE_SIZE_INVALID", "Property image upload exceeds 5 MB.", 413);
    }

    const { propertyId: rawId } = await context.params;
    const propertyId = aiUuidParamSchema.parse(rawId);
    const formData = await request.formData();
    const image = formData.get("image");
    if (!(image instanceof File)) {
      throw new ServiceError("PROPERTY_IMAGE_REQUIRED", "Select an image file to upload.", 400);
    }
    if (image.size > 5 * 1024 * 1024) {
      throw new ServiceError("PROPERTY_IMAGE_SIZE_INVALID", "Property image upload exceeds 5 MB.", 413);
    }

    const media = await uploadPropertyImage(
      ctx,
      propertyId,
      new Uint8Array(await image.arrayBuffer()),
      meta.ipAddress,
      request.nextUrl.searchParams.get("companyId") ?? undefined
    );
    return { data: { media }, status: 201 };
  });
}
