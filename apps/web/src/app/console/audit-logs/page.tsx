import { redirect } from "next/navigation";
import { getAuthContextFromCookies } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import { listAuditLogs } from "@/server/services/audit.service";
import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { AuditLogViewer } from "@/app/console/audit-logs/audit-log-viewer";

export const dynamic = "force-dynamic";

export default async function AuditLogsPage() {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) {
    redirect("/login");
  }

  if (!hasPermission(ctx.role, "audit_logs:read")) {
    return (
      <div>
        <PageHeader
          breadcrumb="Administration"
          title="Audit Logs"
          description="Immutable security and tenant mutation trail."
        />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${ctx.role}) cannot access tenant security audit logs.`}
        />
      </div>
    );
  }

  const initial = await listAuditLogs(ctx, { page: 1, pageSize: 25 });

  return (
    <AuditLogViewer
      initialItems={initial.items.map((item) => ({
        id: item.id,
        action: item.action,
        resourceType: item.resourceType,
        resourceId: item.resourceId,
        ipAddress: item.ipAddress,
        createdAt: item.createdAt.toISOString(),
        actorUser: item.actorUser,
      }))}
      initialTotal={initial.total}
    />
  );
}
