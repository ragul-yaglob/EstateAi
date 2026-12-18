import { z } from "zod";
import { ServiceError } from "@/server/http/api-response";

export const DATE_PRESETS = ["today", "yesterday", "7d", "30d", "90d", "custom"] as const;
export type DatePreset = (typeof DATE_PRESETS)[number];

export const dashboardQuerySchema = z.object({
  preset: z.enum(DATE_PRESETS).default("30d"),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid 'from' date. Use YYYY-MM-DD.")
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid 'to' date. Use YYYY-MM-DD.")
    .optional(),
  companyId: z.string().uuid("Invalid companyId").optional(),
  activityPage: z.coerce.number().int().min(1).max(100).default(1),
  activityPageSize: z.coerce.number().int().min(5).max(25).default(10),
});

export type DashboardQueryInput = z.infer<typeof dashboardQuerySchema>;

export interface ResolvedDateRange {
  preset: DatePreset;
  start: Date;
  end: Date;
  todayStart: Date;
  todayEnd: Date;
  label: string;
}

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 0, 0, 0, 0));
}

function endOfUtcDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 23, 59, 59, 999)
  );
}

export function resolveDateRange(
  input: Pick<DashboardQueryInput, "preset" | "from" | "to">,
  now: Date = new Date()
): ResolvedDateRange {
  const todayStart = startOfUtcDay(now);
  const todayEnd = endOfUtcDay(now);

  if (input.preset === "today") {
    return {
      preset: "today",
      start: todayStart,
      end: todayEnd,
      todayStart,
      todayEnd,
      label: "Today",
    };
  }

  if (input.preset === "yesterday") {
    const yesterday = new Date(todayStart.getTime() - 24 * 60 * 60 * 1000);
    return {
      preset: "yesterday",
      start: yesterday,
      end: endOfUtcDay(yesterday),
      todayStart,
      todayEnd,
      label: "Yesterday",
    };
  }

  if (input.preset === "7d" || input.preset === "30d" || input.preset === "90d") {
    const days = input.preset === "7d" ? 7 : input.preset === "30d" ? 30 : 90;
    const start = new Date(todayStart.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
    return {
      preset: input.preset,
      start,
      end: todayEnd,
      todayStart,
      todayEnd,
      label: `Last ${days} days`,
    };
  }

  // Custom date range
  if (!input.from || !input.to) {
    throw new ServiceError(
      "INVALID_DATE_RANGE",
      "Both 'from' and 'to' dates (YYYY-MM-DD) are required for custom range.",
      400
    );
  }

  const start = new Date(`${input.from}T00:00:00.000Z`);
  const end = new Date(`${input.to}T23:59:59.999Z`);

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new ServiceError("INVALID_DATE_RANGE", "Provided custom dates are invalid.", 400);
  }

  if (start > end) {
    throw new ServiceError(
      "INVALID_DATE_RANGE",
      "Start date must be on or before end date.",
      400
    );
  }

  const maxSpanMs = 366 * 24 * 60 * 60 * 1000;
  if (end.getTime() - start.getTime() > maxSpanMs) {
    throw new ServiceError(
      "DATE_RANGE_TOO_LARGE",
      "Custom date range cannot exceed 366 days.",
      400
    );
  }

  return {
    preset: "custom",
    start,
    end,
    todayStart,
    todayEnd,
    label: `${input.from} to ${input.to}`,
  };
}
