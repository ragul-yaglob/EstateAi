import { NextRequest } from "next/server";
import { withAiAgentAuth } from "@/server/ai-agents/http-handler";
import {
  appointmentListQuerySchema,
  createAppointmentSchema,
} from "@/server/validation/stage10";
import { createAppointment, listAppointments } from "@/server/services/appointment.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx) => {
    const sp = request.nextUrl.searchParams;
    const query = appointmentListQuerySchema.parse({
      companyId: sp.get("companyId") ?? undefined,
      status: sp.get("status") ?? undefined,
      appointmentType: sp.get("appointmentType") ?? undefined,
      leadId: sp.get("leadId") ?? undefined,
      assignedToUserId: sp.get("assignedToUserId") ?? undefined,
      search: sp.get("search") ?? undefined,
      fromDate: sp.get("fromDate") ?? undefined,
      toDate: sp.get("toDate") ?? undefined,
      sortBy: sp.get("sortBy") ?? undefined,
      sortDir: sp.get("sortDir") ?? undefined,
      page: sp.get("page") ?? undefined,
      limit: sp.get("limit") ?? undefined,
    });
    const data = await listAppointments(ctx, query);
    return { data };
  });
}

export async function POST(request: NextRequest) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const body = await request.json().catch(() => ({}));
    const headerKey = request.headers.get("idempotency-key") ?? undefined;
    const input = createAppointmentSchema.parse({
      ...body,
      idempotencyKey: body?.idempotencyKey ?? headerKey,
    });
    const data = await createAppointment(ctx, input, meta.ipAddress);
    return { data, status: data.replayed ? 200 : 201 };
  });
}
