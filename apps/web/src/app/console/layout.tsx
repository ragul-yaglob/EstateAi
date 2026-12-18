import { redirect } from "next/navigation";
import { getAuthContextFromCookies } from "@/server/security/session";
import { getPermissionsForRole } from "@/server/security/rbac";
import { AppShell } from "@/components/layout/app-shell";

export const dynamic = "force-dynamic";

export default async function ConsoleLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) {
    redirect("/login");
  }

  return (
    <AppShell
      user={{
        id: ctx.userId,
        email: ctx.email,
        fullName: ctx.fullName,
        role: ctx.role,
        companyId: ctx.companyId,
        companyName: ctx.companyName,
        companySlug: ctx.companySlug,
      }}
      permissions={getPermissionsForRole(ctx.role)}
    >
      {children}
    </AppShell>
  );
}
