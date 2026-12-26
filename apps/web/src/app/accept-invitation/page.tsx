"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { ErrorBanner } from "@/components/patterns/error-banner";

export default function AcceptInvitationPage() {
  const router = useRouter();
  const [token, setToken] = React.useState<string>("");
  const [hasUrlToken, setHasUrlToken] = React.useState(false);
  const [password, setPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    const tokenParam = new URLSearchParams(window.location.hash.slice(1)).get("token");
    if (tokenParam) {
      setToken(tokenParam);
      setHasUrlToken(true);
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    if (!token.trim()) {
      setError("Enter the single-use invitation token issued by your administrator.");
      return;
    }

    setLoading(true);
    try {
      const response = await fetch("/api/v1/auth/invitations/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: token.trim(), password }),
      });
      const payload = await response.json();
      if (!response.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Unable to accept this invitation.");
        return;
      }

      router.push("/login?invitation=accepted");
    } catch {
      setError("Unable to reach the server. Please try again.");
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
            <p className="text-xs text-slate-500">Secure team invitation</p>
          </div>
        </div>

        <div className="rounded-md border border-slate-200 bg-white p-6">
          <div className="mb-5 flex items-center justify-between border-b border-slate-200 pb-3.5">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Set your password</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Choose a password to activate your invited account.
              </p>
            </div>
            <Lock className="h-4 w-4 text-slate-400" aria-hidden="true" />
          </div>

          {error && (
            <div className="mb-4">
              <ErrorBanner title="Invitation Not Accepted" message={error} />
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {!hasUrlToken && (
              <FormField label="Invitation Token" htmlFor="invitation-token" required>
                <Input
                  id="invitation-token"
                  type="text"
                  placeholder="Paste the administrator-issued invitation token"
                  value={token}
                  onChange={(event) => setToken(event.target.value)}
                  required
                />
              </FormField>
            )}
            <FormField label="Password" htmlFor="invitation-password" required>
              <Input
                id="invitation-password"
                type="password"
                autoComplete="new-password"
                minLength={10}
                maxLength={128}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </FormField>
            <FormField label="Confirm Password" htmlFor="invitation-confirm-password" required>
              <Input
                id="invitation-confirm-password"
                type="password"
                autoComplete="new-password"
                minLength={10}
                maxLength={128}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
              />
            </FormField>
            <Button type="submit" className="w-full" loading={loading} disabled={!token.trim()}>
              Accept Invitation
            </Button>
          </form>

          <div className="mt-5 border-t border-slate-200 pt-4 text-center text-xs text-slate-600">
            <Link href="/login" className="font-medium text-blue-700 hover:underline">
              Return to sign in
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
