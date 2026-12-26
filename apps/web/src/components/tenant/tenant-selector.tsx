"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Select } from "@/components/ui/select";
interface TenantOption {
  id: string;
  name: string;
  slug: string;
}

interface TenantSelectorProps {
  tenants: TenantOption[];
  selectedCompanyId: string | null;
  basePath: string;
}

export function TenantSelector({
  tenants,
  selectedCompanyId,
  basePath,
}: TenantSelectorProps) {
  const router = useRouter();
  const [saving, setSaving] = React.useState(false);

  async function switchTenant(companyId: string) {
    setSaving(true);
    try {
      const response = await fetch("/api/v1/tenant-context", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId: companyId || null }),
      });
      if (!response.ok) return;
      const params = companyId ? `?companyId=${encodeURIComponent(companyId)}` : "";
      router.push(`${basePath}${params}`);
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Select
      aria-label="Select tenant company"
      value={selectedCompanyId ?? ""}
      disabled={saving}
      onChange={(event) => void switchTenant(event.target.value)}
      className="h-9 w-52 text-xs"
    >
      <option value="">Select tenant...</option>
      {tenants.map((tenant) => (
        <option key={tenant.id} value={tenant.id}>
          {tenant.name} ({tenant.slug})
        </option>
      ))}
    </Select>
  );
}
