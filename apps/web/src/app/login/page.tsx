"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { FormField } from "@/components/ui/form-field";
import { ErrorBanner } from "@/components/patterns/error-banner";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("passwordReset") === "complete") {
      setNotice("Your password has been updated. Sign in with your new credentials.");
    } else if (params.get("invitation") === "accepted") {
      setNotice("Your invitation has been accepted. Sign in with your new password.");
    }
  }, []);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const response = await fetch("/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      const payload = await response.json();
      if (!response.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Authentication failed.");
        return;
      }

      router.push("/console");
      router.refresh();
    } catch {
      setError("Unable to reach authentication service. Verify the server is running.");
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
            <p className="text-xs text-slate-500">Multi-Tenant Real Estate Automation</p>
          </div>
        </div>

        <div className="rounded-md border border-slate-200 bg-white p-6">
          <div className="mb-5 flex items-center justify-between border-b border-slate-200 pb-3.5">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Sign in to workspace</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Enter your work credentials to access your company tenant.
              </p>
            </div>
            <Lock className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>

          {notice && (
            <div className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
              {notice}
            </div>
          )}

          {error && (
            <div className="mb-4">
              <ErrorBanner title="Sign-in Failed" message={error} />
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <FormField label="Work Email" htmlFor="login-email" required>
              <Input
                id="login-email"
                type="email"
                autoComplete="email"
                placeholder="name@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </FormField>

            <FormField label="Password" htmlFor="login-password" required>
              <PasswordInput
                id="login-password"
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </FormField>

            <Button type="submit" className="w-full" loading={loading}>
              Sign in
            </Button>
          </form>

          <div className="mt-5 border-t border-slate-200 pt-4 text-center text-xs text-slate-600">
            Setting up a new real estate agency?{" "}
            <Link href="/register" className="font-medium text-blue-700 hover:underline">
              Create company workspace
            </Link>
          </div>
          <p className="mt-3 text-center text-[11px] text-slate-500">
            Have an administrator-issued token?{" "}
            <Link href="/accept-invitation" className="font-medium text-blue-700 hover:underline">
              Accept invitation
            </Link>{" "}
            ·{" "}
            <Link href="/reset-password" className="font-medium text-blue-700 hover:underline">
              Complete password reset
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
