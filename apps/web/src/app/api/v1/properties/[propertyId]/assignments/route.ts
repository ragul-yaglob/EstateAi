import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { replacePropertyAssignments } from "@/server/services/property.service";
import { propertyAssignmentsSchema } from "@/server/validation/property";

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ propertyId: string }> }
) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const { propertyId: rawId } = await context.params;
    const propertyId = aiUuidParamSchema.parse(rawId);
    const body = await request.json();
    const input = propertyAssignmentsSchema.parse(body);
    const assignments = await replacePropertyAssignments(
      ctx,
      propertyId,
      input.userIds,
      meta.ipAddress,
      input.companyId
    );
    return { data: { assignments } };
  });
}
