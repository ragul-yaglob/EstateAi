"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Select } from "@/components/ui/select";
import { FormField } from "@/components/ui/form-field";
import { ErrorBanner } from "@/components/patterns/error-banner";

export default function RegisterPage() {
  const router = useRouter();
  const [companyName, setCompanyName] = React.useState("");
  const [fullName, setFullName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [timezone, setTimezone] = React.useState("Asia/Kolkata");
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const response = await fetch("/api/v1/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyName, fullName, email, password, timezone }),
      });

      const payload = await response.json();
      if (!response.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Workspace registration failed.");
        return;
      }

      router.push("/console");
      router.refresh();
    } catch {
      setError("Unable to reach server. Verify PostgreSQL and Next.js are running.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col justify-center bg-canvas px-4 py-12">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-6 flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded bg-blue-700 text-xs font-bold text-white">
            EA
          </div>
          <div>
            <h1 className="text-base font-semibold text-slate-900">EstateAI Console</h1>
            <p className="text-xs text-slate-500">Provision Tenant Workspace</p>
          </div>
        </div>

        <div className="rounded-md border border-slate-200 bg-white p-6">
          <div className="mb-5 flex items-center justify-between border-b border-slate-200 pb-3.5">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Register Company Account</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Creates an isolated tenant workspace with Owner privileges.
              </p>
            </div>
            <Building2 className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>

          {error && (
            <div className="mb-4">
              <ErrorBanner title="Registration Failed" message={error} />
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <FormField label="Company / Agency Name" htmlFor="reg-company" required>
              <Input
                id="reg-company"
                placeholder="Apex Realty Group"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                required
                minLength={2}
              />
            </FormField>

            <FormField label="Owner Full Name" htmlFor="reg-fullname" required>
              <Input
                id="reg-fullname"
                placeholder="Priya Sharma"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                minLength={2}
              />
            </FormField>

            <FormField label="Work Email" htmlFor="reg-email" required>
              <Input
                id="reg-email"
                type="email"
                autoComplete="email"
                placeholder="owner@apexrealty.in"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </FormField>

            <FormField
              label="Password"
              htmlFor="reg-password"
              hint="Minimum 10 characters."
              required
            >
              <PasswordInput
                id="reg-password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={10}
              />
            </FormField>

            <FormField label="Default Timezone" htmlFor="reg-timezone" required>
              <Select
                id="reg-timezone"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
              >
                <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                <option value="Asia/Dubai">Asia/Dubai (GST)</option>
                <option value="Europe/London">Europe/London (GMT/BST)</option>
                <option value="America/New_York">America/New_York (EST/EDT)</option>
              </Select>
            </FormField>

            <Button type="submit" className="w-full" loading={loading}>
              Create Tenant Workspace
            </Button>
          </form>

          <div className="mt-5 border-t border-slate-200 pt-4 text-center text-xs text-slate-600">
            Already have a workspace account?{" "}
            <Link href="/login" className="font-medium text-blue-700 hover:underline">
              Sign in
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
