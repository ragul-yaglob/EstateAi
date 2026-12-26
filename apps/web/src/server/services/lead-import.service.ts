import { ServiceError } from "@/server/http/api-response";
import { AuthContext } from "@/server/security/rbac";
import { createLead } from "@/server/services/lead.service";
import { resolveCrmScope } from "@/server/services/crm-helpers";
import { createLeadSchema } from "@/server/validation/crm";

const MAX_CSV_BYTES = 512 * 1024;
const MAX_IMPORT_ROWS = 100;
const COLUMN_ALIASES: Record<string, string> = {
  name: "fullName",
  fullname: "fullName",
  email: "email",
  phone: "phone",
  intent: "intent",
  budgetmin: "budgetMin",
  budgetmax: "budgetMax",
  preferredlocation: "preferredLocation",
  preferredpropertytype: "preferredPropertyType",
  preferredbhk: "preferredBhk",
  nextaction: "nextAction",
  notes: "notes",
};

export interface ParsedCsv {
  headers: string[];
  rows: string[][];
}

export function parseLeadCsv(csv: string): ParsedCsv {
  if (Buffer.byteLength(csv, "utf8") > MAX_CSV_BYTES) {
    throw new ServiceError("CSV_TOO_LARGE", "CSV file must be 512 KB or smaller.", 413);
  }

  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let inQuotes = false;
  let afterQuote = false;
  for (let i = 0; i < csv.length; i += 1) {
    const char = csv[i];
    if (inQuotes) {
      if (char === '"' && csv[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        inQuotes = false;
        afterQuote = true;
      } else {
        field += char;
      }
      continue;
    }
    if (afterQuote && char !== "," && char !== "\n" && char !== "\r" && char !== " " && char !== "\t") {
      throw new ServiceError("CSV_INVALID", "CSV contains unexpected text after a quoted field.", 400);
    }
    if (char === '"') {
      if (field.length > 0) {
        throw new ServiceError("CSV_INVALID", "CSV contains an unexpected quote.", 400);
      }
      inQuotes = true;
    } else if (char === ",") {
      record.push(field);
      field = "";
      afterQuote = false;
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && csv[i + 1] === "\n") i += 1;
      record.push(field);
      field = "";
      afterQuote = false;
      if (record.some((value) => value.trim().length > 0)) records.push(record);
      record = [];
    } else {
      field += char;
    }
  }
  if (inQuotes) {
    throw new ServiceError("CSV_INVALID", "CSV contains an unclosed quoted field.", 400);
  }
  record.push(field);
  if (record.some((value) => value.trim().length > 0)) records.push(record);
  if (records.length === 0) {
    throw new ServiceError("CSV_EMPTY", "CSV file is empty.", 400);
  }

  const headers = records[0].map((header) => header.replace(/^\uFEFF/, "").trim());
  const canonicalHeaders = headers.map((header) =>
    COLUMN_ALIASES[header.toLowerCase().replace(/[\s_-]/g, "")]
  );
  if (!canonicalHeaders.includes("fullName")) {
    throw new ServiceError("CSV_NAME_COLUMN_REQUIRED", "CSV must contain a Name or Full Name column.", 400);
  }
  if (canonicalHeaders.some((header) => !header)) {
    throw new ServiceError("CSV_UNSUPPORTED_COLUMN", "CSV contains an unsupported column.", 400);
  }
  if (new Set(canonicalHeaders).size !== canonicalHeaders.length) {
    throw new ServiceError("CSV_DUPLICATE_COLUMN", "CSV contains duplicate columns.", 400);
  }
  if (records.length - 1 > MAX_IMPORT_ROWS) {
    throw new ServiceError("CSV_ROW_LIMIT", `CSV can contain at most ${MAX_IMPORT_ROWS} leads.`, 413);
  }

  return { headers: canonicalHeaders as string[], rows: records.slice(1) };
}

export async function importLeadsFromCsv(
  ctx: AuthContext,
  csv: string,
  targetCompanyId?: string,
  ipAddress?: string | null
) {
  const scope = resolveCrmScope(ctx, targetCompanyId);
  const parsed = parseLeadCsv(csv);
  const results: Array<{ row: number; error: string }> = [];
  let createdCount = 0;

  for (const [index, values] of parsed.rows.entries()) {
    const rowNumber = index + 2;
    if (values.length !== parsed.headers.length) {
      results.push({ row: rowNumber, error: "Column count does not match the header." });
      continue;
    }
    const raw = Object.fromEntries(
      parsed.headers.map((header, headerIndex) => [header, values[headerIndex]?.trim() ?? ""])
    );
    const data = Object.fromEntries(
      Object.entries(raw).filter(([, value]) => value.length > 0)
    );
    const validated = createLeadSchema.safeParse({
      ...data,
      companyId: scope.companyId,
      source: "CSV_IMPORT",
      status: "NEW",
      priority: "MEDIUM",
    });
    if (!validated.success) {
      results.push({
        row: rowNumber,
        error: validated.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "),
      });
      continue;
    }

    try {
      await createLead(ctx, validated.data, ipAddress);
      createdCount += 1;
    } catch (error) {
      results.push({
        row: rowNumber,
        error: error instanceof ServiceError ? error.message : "Lead could not be imported.",
      });
    }
  }

  return { createdCount, failedCount: results.length, errors: results };
}
