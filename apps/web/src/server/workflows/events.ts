import { Prisma } from "@prisma/client";

export interface EmitAutomationEventParams {
  companyId: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload?: Record<string, unknown>;
  idempotencyKey?: string | null;
}

/**
 * Leaf helper for transactional automation_events emission inside any domain Prisma transaction.
 * Uses PostgreSQL ON CONFLICT DO NOTHING when a non-null idempotencyKey is supplied.
 */
export async function emitAutomationEvent(
  tx: Prisma.TransactionClient,
  params: EmitAutomationEventParams
): Promise<{ created: boolean; eventId: string | null }> {
  const hasRaw = typeof (tx as { $queryRaw?: unknown }).$queryRaw === "function";
  if (params.idempotencyKey && hasRaw) {
    const inserted = await tx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO automation_events (
        company_id, event_type, aggregate_type, aggregate_id, idempotency_key, payload_json, status
      )
      VALUES (
        ${params.companyId}::uuid,
        ${params.eventType},
        ${params.aggregateType},
        ${params.aggregateId},
        ${params.idempotencyKey},
        ${JSON.stringify(params.payload ?? {})}::jsonb,
        'PENDING'::"EventStatus"
      )
      ON CONFLICT ("company_id", "idempotency_key") DO NOTHING
      RETURNING id::text AS id
    `;
    return { created: inserted.length > 0, eventId: inserted[0]?.id ?? null };
  }

  const row = await tx.automationEvent.create({
    data: {
      companyId: params.companyId,
      eventType: params.eventType,
      aggregateType: params.aggregateType,
      aggregateId: params.aggregateId,
      payloadJson: (params.payload ?? {}) as Prisma.InputJsonValue,
      status: "PENDING",
    },
    select: { id: true },
  });
  return { created: true, eventId: row?.id ?? null };
}
