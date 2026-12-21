import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { deleteKnowledgeDocument } from "@/server/services/ai-agent.service";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ docId: string }> }
) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const { docId: rawId } = await context.params;
    const docId = aiUuidParamSchema.parse(rawId);
    const rawCompanyId = request.nextUrl.searchParams.get("companyId");
    const companyId = rawCompanyId ? aiUuidParamSchema.parse(rawCompanyId) : undefined;
    const result = await deleteKnowledgeDocument(ctx, docId, companyId, meta.ipAddress);
    return { data: result };
  });
}
