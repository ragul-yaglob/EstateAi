import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import {
  createKnowledgeDocumentSchema,
  knowledgeQuerySchema,
} from "@/server/validation/ai-agents";
import {
  ingestKnowledgeDocument,
  listKnowledgeDocuments,
} from "@/server/services/ai-agent.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx) => {
    const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
    const query = knowledgeQuerySchema.parse(sp);
    const result = await listKnowledgeDocuments(ctx, query);
    return { data: result };
  });
}

export async function POST(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const body = await request.json();
    const input = createKnowledgeDocumentSchema.parse(body);
    const result = await ingestKnowledgeDocument(ctx, input, meta.ipAddress);
    return { data: result, status: result.deduplicated ? 200 : 201 };
  });
}
