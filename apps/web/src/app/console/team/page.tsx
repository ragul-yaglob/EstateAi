import { redirect } from "next/navigation";
import { getAuthContextFromCookies } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import {
  listTeamInvitations,
  listTeamMembers,
} from "@/server/services/team.service";
import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { TeamManager } from "@/app/console/team/team-manager";
import { cookies } from "next/headers";
import { resolveSelectedTenant, TENANT_SELECTION_COOKIE } from "@/server/services/tenant-context.service";
import { TenantSelector } from "@/components/tenant/tenant-selector";

export const dynamic = "force-dynamic";

export default async function TeamPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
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

  const cookieStore = await cookies();
  const sp = await searchParams;
  const tenantContext = await resolveSelectedTenant(
    ctx,
    sp.companyId,
    cookieStore.get(TENANT_SELECTION_COOKIE)?.value
  );
  const selectedCompanyId = tenantContext.selectedCompanyId;
  if (!selectedCompanyId) {
    return (
      <div>
        <PageHeader
          breadcrumb="Administration"
          title="Team & RBAC"
          description="Manage users, roles, and access status inside a company tenant."
          actions={
            ctx.role === "SUPER_ADMIN" ? (
              <TenantSelector
                tenants={tenantContext.tenantOptions}
                selectedCompanyId={null}
                basePath="/console/team"
              />
            ) : undefined
          }
        />
        <ErrorBanner
          title="Tenant Required"
          message="Select a tenant to view and manage its team."
        />
      </div>
    );
  }
  const targetCompanyId = ctx.role === "SUPER_ADMIN" ? selectedCompanyId : undefined;
  const canManage = hasPermission(ctx.role, "team:users:manage");
  const [members, invitations] = await Promise.all([
    listTeamMembers(ctx, targetCompanyId),
    canManage ? listTeamInvitations(ctx, targetCompanyId) : Promise.resolve([]),
  ]);

  return (
    <>
      {ctx.role === "SUPER_ADMIN" && (
        <div className="mb-4 flex justify-end">
          <TenantSelector
            tenants={tenantContext.tenantOptions}
            selectedCompanyId={selectedCompanyId}
            basePath="/console/team"
          />
        </div>
      )}
      <TeamManager
        initialMembers={members.map((m) => ({
          ...m,
          lastLoginAt: m.lastLoginAt ? m.lastLoginAt.toISOString() : null,
          createdAt: m.createdAt.toISOString(),
        }))}
        initialInvitations={invitations.map((invitation) => ({
          ...invitation,
          expiresAt: invitation.expiresAt.toISOString(),
          createdAt: invitation.createdAt.toISOString(),
        }))}
        canManage={canManage}
        currentUserId={ctx.userId}
        companyId={selectedCompanyId}
        isSuperAdmin={ctx.role === "SUPER_ADMIN"}
      />
    </>
  );
}
