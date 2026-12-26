import { LeadListQuery } from "@/server/validation/crm";
import { listLeads } from "@/server/services/lead.service";
import { AuthContext } from "@/server/security/rbac";
import { sanitizeCsvCell } from "@/server/services/campaign-analytics-csv";

const EXPORT_PAGE_SIZE = 50;
const MAX_EXPORT_ROWS = 5000;
const LEAD_COLUMNS = [
  "Lead ID",
  "Full Name",
  "Email",
  "Phone",
  "Source",
  "Status",
  "Priority",
  "Intent",
  "Budget Min",
  "Budget Max",
  "Preferred Location",
  "Preferred Property Type",
  "Preferred BHK",
  "Assignee",
  "Created At",
];

export async function exportLeadsCsv(ctx: AuthContext, query: LeadListQuery) {
  const firstPage = await listLeads(ctx, { ...query, page: 1, pageSize: EXPORT_PAGE_SIZE });
  const requestedRows = Math.min(firstPage.total, MAX_EXPORT_ROWS);
  const pages = Math.ceil(requestedRows / EXPORT_PAGE_SIZE);
  const leads = [...firstPage.items];
  for (let page = 2; page <= pages; page += 1) {
    const result = await listLeads(ctx, { ...query, page, pageSize: EXPORT_PAGE_SIZE });
    leads.push(...result.items);
  }

  const rows = [LEAD_COLUMNS, ...leads.slice(0, MAX_EXPORT_ROWS).map((lead) => [
    lead.id,
    lead.fullName,
    lead.email,
    lead.phone,
    lead.source,
    lead.status,
    lead.priority,
    lead.intent,
    lead.budgetMin,
    lead.budgetMax,
    lead.preferredLocation,
    lead.preferredPropertyType,
    lead.preferredBhk,
    lead.assignedToUser?.fullName,
    lead.createdAt.toISOString(),
  ])];

  return {
    csv: rows.map((row) => row.map(sanitizeCsvCell).join(",")).join("\r\n"),
    exportedCount: Math.min(leads.length, MAX_EXPORT_ROWS),
    truncated: firstPage.total > MAX_EXPORT_ROWS,
  };
}
