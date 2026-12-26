import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { getProperty, updateProperty } from "@/server/services/property.service";
import { propertyUpdateSchema } from "@/server/validation/property";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ propertyId: string }> }
) {
  return withAiAgentAuth(request, async (ctx) => {
    const { propertyId: rawId } = await context.params;
    const propertyId = aiUuidParamSchema.parse(rawId);
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    return { data: { property: await getProperty(ctx, propertyId, companyId) } };
  });
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ propertyId: string }> }
) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const { propertyId: rawId } = await context.params;
    const propertyId = aiUuidParamSchema.parse(rawId);
    const body = await request.json();
    const input = propertyUpdateSchema.parse(body);
    return {
      data: { property: await updateProperty(ctx, propertyId, input, meta.ipAddress) },
    };
  });
}
