import { NextRequest } from "next/server";
import { aiUuidParamSchema, withAiAgentAuth } from "@/server/ai-agents/http-handler";
import { transitionAppointmentStatusSchema } from "@/server/validation/stage10";
import { transitionAppointmentStatus } from "@/server/services/appointment.service";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ appointmentId: string }> }
) {
  return withAiAgentAuth(request, async (ctx, meta) => {
    const { appointmentId: rawId } = await context.params;
    const appointmentId = aiUuidParamSchema.parse(rawId);
    const body = await request.json().catch(() => ({}));
    const input = transitionAppointmentStatusSchema.parse(body);
    const appointment = await transitionAppointmentStatus(ctx, appointmentId, input.status, {
      companyId: input.companyId,
      reason: input.reason,
      ipAddress: meta.ipAddress,
    });
    return { data: { appointment } };
  });
}
