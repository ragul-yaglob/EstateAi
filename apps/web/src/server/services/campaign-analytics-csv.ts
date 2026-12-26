export function sanitizeCsvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  const normalized = text.replace(/[\u0000-\u001F\u007F-\u009F]/g, "");
  const needsFormulaNeutralization = /^[\s\uFEFF]*[=+\-@]/.test(normalized);
  const safe = needsFormulaNeutralization ? `'${normalized}` : normalized;
  return `"${safe.replace(/"/g, '""')}"`;
}
