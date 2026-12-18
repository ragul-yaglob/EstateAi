import { redirect } from "next/navigation";
import { getAuthContextFromCookies } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import { listTeamMembers } from "@/server/services/team.service";
import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { TeamManager } from "@/app/console/team/team-manager";

export const dynamic = "force-dynamic";

export default async function TeamPage() {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) {
    redirect("/login");
  }

  if (!hasPermission(ctx.role, "team:users:read")) {
    return (
      <div>
        <PageHeader
          breadcrumb="Administration"
          title="Team & RBAC"
          description="Manage users, roles, and access status inside your company tenant."
        />
        <ErrorBanner
          title="Access Restricted"
          message={`Your current role (${ctx.role}) does not have permission to view team members.`}
        />
      </div>
    );
  }

  const members = await listTeamMembers(ctx);
  const canManage = hasPermission(ctx.role, "team:users:manage");

  return (
    <TeamManager
      initialMembers={members.map((m) => ({
        ...m,
        lastLoginAt: m.lastLoginAt ? m.lastLoginAt.toISOString() : null,
        createdAt: m.createdAt.toISOString(),
      }))}
      canManage={canManage}
      currentUserId={ctx.userId}
    />
  );
}
