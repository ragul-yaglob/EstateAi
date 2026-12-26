"use client";

import * as React from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FormField } from "@/components/ui/form-field";
import { Badge } from "@/components/ui/badge";
import {
  Panel,
  PanelContent,
  PanelDescription,
  PanelHeader,
  PanelTitle,
} from "@/components/ui/card";
import { ErrorBanner } from "@/components/patterns/error-banner";

interface CompanySettingsProps {
  companyId: string;
  isSuperAdmin: boolean;
  company: {
    id: string;
    name: string;
    slug: string;
    status: string;
    planTier: string;
    timezone: string;
    currency: string;
  };
}

export function CompanySettingsForm({
  company,
  companyId,
  isSuperAdmin,
}: CompanySettingsProps) {
  const [name, setName] = React.useState(company.name);
  const [timezone, setTimezone] = React.useState(company.timezone);
  const [currency, setCurrency] = React.useState(company.currency);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [savedNotice, setSavedNotice] = React.useState(false);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSavedNotice(false);

    try {
      const qs = isSuperAdmin ? `?companyId=${encodeURIComponent(companyId)}` : "";
      const res = await fetch(`/api/v1/company/settings${qs}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, timezone, currency }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to update settings.");
        return;
      }
      setSavedNotice(true);
    } catch {
      setError("Network error while saving settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <PageHeader
        breadcrumb="Administration"
        title="Company Settings"
        description="Configure tenant identity, default timezone, and currency formatting."
      />

      {error && (
        <div className="mb-4">
          <ErrorBanner message={error} />
        </div>
      )}

      {savedNotice && (
        <div className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
          Company settings saved and recorded in audit logs.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel className="lg:col-span-2">
          <PanelHeader>
            <div>
              <PanelTitle>General Tenant Configuration</PanelTitle>
              <PanelDescription>
                Changes apply strictly to your company workspace.
              </PanelDescription>
            </div>
          </PanelHeader>
          <PanelContent>
            <form onSubmit={handleSave} className="space-y-4">
              <FormField label="Company Name" htmlFor="cs-name" required>
                <Input
                  id="cs-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  minLength={2}
                />
              </FormField>

              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="Default Timezone" htmlFor="cs-tz" required>
                  <Select
                    id="cs-tz"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                  >
                    <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                    <option value="Asia/Dubai">Asia/Dubai (GST)</option>
                    <option value="Europe/London">Europe/London (GMT/BST)</option>
                    <option value="America/New_York">America/New_York (EST/EDT)</option>
                  </Select>
                </FormField>

                <FormField label="Reporting Currency" htmlFor="cs-currency" required>
                  <Select
                    id="cs-currency"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                  >
                    <option value="INR">INR (Indian Rupee)</option>
                    <option value="USD">USD (US Dollar)</option>
                    <option value="AED">AED (UAE Dirham)</option>
                    <option value="EUR">EUR (Euro)</option>
                    <option value="GBP">GBP (British Pound)</option>
                  </Select>
                </FormField>
              </div>

              <div className="pt-2">
                <Button type="submit" loading={saving}>
                  Save Changes
                </Button>
              </div>
            </form>
          </PanelContent>
        </Panel>

        <Panel>
          <PanelHeader>
            <div>
              <PanelTitle>Tenant Metadata</PanelTitle>
              <PanelDescription>Immutable system identifiers.</PanelDescription>
            </div>
          </PanelHeader>
          <PanelContent className="space-y-3 text-xs">
            <div>
              <span className="block text-[11px] font-medium text-slate-500">Tenant ID</span>
              <span className="font-mono text-slate-900">{company.id}</span>
            </div>
            <div>
              <span className="block text-[11px] font-medium text-slate-500">Slug</span>
              <span className="font-mono text-slate-900">{company.slug}</span>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <Badge variant="success">{company.status}</Badge>
              <Badge variant="info">{company.planTier}</Badge>
            </div>
          </PanelContent>
        </Panel>
      </div>
    </div>
  );
}
