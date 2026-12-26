import Link from "next/link";
import { Building2, KeyRound, Shield, Users } from "lucide-react";
import { redirect } from "next/navigation";
import { runInTenantTransaction } from "@/server/db/prisma";
import { getAuthContextFromCookies } from "@/server/security/session";
import { getPermissionsForRole } from "@/server/security/rbac";
import { PageHeader } from "@/components/layout/page-header";
import { StatTile } from "@/components/patterns/stat-tile";
import {
  Panel,
  PanelContent,
  PanelDescription,
  PanelHeader,
  PanelTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SystemHealthPanel } from "@/app/console/system-health-panel";

export const dynamic = "force-dynamic";

export default async function ConsoleOverviewPage() {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) {
    redirect("/login");
  }

  const permissions = getPermissionsForRole(ctx.role);
  const [teamCount, auditCount] = ctx.companyId
    ? await runInTenantTransaction(ctx.companyId, ctx.role === "SUPER_ADMIN", async (tx) =>
        Promise.all([
          tx.user.count({ where: { companyId: ctx.companyId } }),
          tx.auditLog.count({ where: { companyId: ctx.companyId } }),
        ])
      )
    : [0, 0];

  return (
    <div>
      <PageHeader
        breadcrumb="Platform / Stage 1 Foundation"
        title="System Overview"
        description="Authenticated tenant boundary, access control status, and live infrastructure diagnostics."
        actions={
          permissions.includes("team:users:read") ? (
            <Button asChild size="sm">
              <Link href="/console/team">Manage Team</Link>
            </Button>
          ) : undefined
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Tenant Workspace"
          value={ctx.companySlug ?? "platform"}
          subtext={ctx.companyName ?? "Super Admin Scope"}
          icon={Building2}
        />
        <StatTile
          label="Active Role"
          value={ctx.role}
          subtext={`${permissions.length} granted permissions`}
          icon={Shield}
        />
        <StatTile
          label="Team Members"
          value={String(teamCount)}
          subtext="Scoped strictly to active tenant"
          icon={Users}
        />
        <StatTile
          label="Audit Events"
          value={String(auditCount)}
          subtext="Immutable tenant security records"
          icon={KeyRound}
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <SystemHealthPanel />

        <Panel>
          <PanelHeader>
            <div>
              <PanelTitle>Granted RBAC Permissions</PanelTitle>
              <PanelDescription>
                Server-enforced capabilities assigned to your role ({ctx.role}).
              </PanelDescription>
            </div>
          </PanelHeader>
          <PanelContent>
            <div className="flex flex-wrap gap-2">
              {permissions.map((perm) => (
                <Badge key={perm} variant="neutral" className="font-mono">
                  {perm}
                </Badge>
              ))}
            </div>
          </PanelContent>
        </Panel>
      </div>
    </div>
  );
}
