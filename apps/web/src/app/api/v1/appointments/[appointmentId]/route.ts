import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { updateAppointmentSchema } from "@/server/validation/stage10";
import { getAppointmentById, updateAppointment } from "@/server/services/appointment.service";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ appointmentId: string }> }
) {
  return withAiAgentAuth(request, async (ctx) => {
    const { appointmentId: rawId } = await context.params;
    const appointmentId = aiUuidParamSchema.parse(rawId);
    const companyId = request.nextUrl.searchParams.get("companyId") ?? undefined;
    const data = await getAppointmentById(ctx, appointmentId, companyId);
    return { data: { appointment: data } };
  });
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ appointmentId: string }> }
) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const { appointmentId: rawId } = await context.params;
    const appointmentId = aiUuidParamSchema.parse(rawId);
    const body = await request.json().catch(() => ({}));
    const input = updateAppointmentSchema.parse(body);
    const appointment = await updateAppointment(ctx, appointmentId, input, meta.ipAddress);
    return { data: { appointment } };
  });
}
