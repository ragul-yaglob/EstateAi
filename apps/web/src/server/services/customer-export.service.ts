import { AuthContext } from "@/server/security/rbac";
import { listCustomers } from "@/server/services/customer.service";
import { sanitizeCsvCell } from "@/server/services/campaign-analytics-csv";
import { CustomerListQuery } from "@/server/validation/crm";

const EXPORT_PAGE_SIZE = 50;
const MAX_EXPORT_ROWS = 5000;
const CUSTOMER_COLUMNS = [
  "Customer ID",
  "Full Name",
  "Email",
  "Phone",
  "Company",
  "Address",
  "Preferred Location",
  "Budget Min",
  "Budget Max",
  "Archived At",
  "Created At",
];

export async function exportCustomersCsv(ctx: AuthContext, query: CustomerListQuery) {
  const firstPage = await listCustomers(ctx, { ...query, page: 1, pageSize: EXPORT_PAGE_SIZE });
  const requestedRows = Math.min(firstPage.total, MAX_EXPORT_ROWS);
  const pages = Math.ceil(requestedRows / EXPORT_PAGE_SIZE);
  const customers = [...firstPage.items];
  for (let page = 2; page <= pages; page += 1) {
    const result = await listCustomers(ctx, { ...query, page, pageSize: EXPORT_PAGE_SIZE });
    customers.push(...result.items);
  }

  const rows = [CUSTOMER_COLUMNS, ...customers.slice(0, MAX_EXPORT_ROWS).map((customer) => [
    customer.id,
    customer.fullName,
    customer.email,
    customer.phone,
    customer.companyName,
    customer.address,
    customer.preferredLocation,
    customer.budgetMin,
    customer.budgetMax,
    customer.archivedAt?.toISOString(),
    customer.createdAt.toISOString(),
  ])];

  return {
    csv: rows.map((row) => row.map(sanitizeCsvCell).join(",")).join("\r\n"),
    exportedCount: Math.min(customers.length, MAX_EXPORT_ROWS),
    truncated: firstPage.total > MAX_EXPORT_ROWS,
  };
}
