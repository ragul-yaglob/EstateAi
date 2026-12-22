import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { hybridPropertySearchSchema } from "@/server/validation/ml";
import { hybridSearchPropertiesForUser } from "@/server/ml/ml.service";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx) => {
    const body = await request.json();
    const input = hybridPropertySearchSchema.parse(body);
    const result = await hybridSearchPropertiesForUser(ctx, input);
    return { data: result };
  });
}
