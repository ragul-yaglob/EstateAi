import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { createProperty, listProperties } from "@/server/services/property.service";
import { propertyListQuerySchema, propertyUpsertSchema } from "@/server/validation/property";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx) => {
    const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
    const input = propertyListQuerySchema.parse(sp);
    return { data: await listProperties(ctx, input) };
  });
}

export async function POST(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const body = await request.json();
    const input = propertyUpsertSchema.parse(body);
    const property = await createProperty(ctx, input, meta.ipAddress);
    return { data: { property }, status: 201 };
  });
}
