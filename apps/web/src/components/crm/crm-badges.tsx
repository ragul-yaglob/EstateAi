import { Badge } from "@/components/ui/badge";

export const LEAD_STATUS_LABEL: Record<string, string> = {
  NEW: "New",
  CONTACTED: "Contacted",
  INTERESTED: "Interested",
  QUALIFIED: "Qualified",
  SITE_VISIT: "Site Visit Scheduled",
  NEGOTIATION: "Negotiation",
  CONVERTED: "Converted",
  LOST: "Lost",
  FOLLOW_UP: "Follow-up",
};

export function LeadStatusBadge({ status }: { status: string }) {
  const variant =
    status === "CONVERTED"
      ? "success"
      : status === "LOST"
        ? "danger"
        : status === "QUALIFIED" || status === "SITE_VISIT" || status === "NEGOTIATION"
          ? "info"
          : status === "FOLLOW_UP" || status === "INTERESTED"
            ? "warning"
            : "neutral";

  return <Badge variant={variant}>{LEAD_STATUS_LABEL[status] ?? status}</Badge>;
}

export function PriorityBadge({ priority }: { priority: string }) {
  const variant =
    priority === "URGENT"
      ? "danger"
      : priority === "HIGH"
        ? "warning"
        : priority === "MEDIUM"
          ? "info"
          : "neutral";

  return <Badge variant={variant}>{priority}</Badge>;
}

export function formatBudgetRange(
  min?: string | number | null,
  max?: string | number | null
): string {
  const fmt = (v: string | number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return String(v);
    return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(n);
  };
  if (min != null && max != null) return `${fmt(min)} - ${fmt(max)}`;
  if (min != null) return `Min ${fmt(min)}`;
  if (max != null) return `Max ${fmt(max)}`;
  return "Not specified";
}
