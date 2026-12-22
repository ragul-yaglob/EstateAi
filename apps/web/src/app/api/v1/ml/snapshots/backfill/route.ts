import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { snapshotBackfillSchema } from "@/server/validation/ml";
import { runTenantFeatureSnapshotBackfill } from "@/server/ml/ml.service";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const body = await request.json().catch(() => ({}));
    const input = snapshotBackfillSchema.parse(body);
    const data = await runTenantFeatureSnapshotBackfill(ctx, input, meta.ipAddress);
    return { data };
  });
}
