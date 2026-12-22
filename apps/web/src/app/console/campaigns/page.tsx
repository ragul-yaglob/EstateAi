import { redirect } from "next/navigation";
import { getAuthContextFromCookies } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import { runInTenantTransaction } from "@/server/db/prisma";
import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { CampaignsWorkspace } from "@/app/console/campaigns/campaigns-workspace";

export const dynamic = "force-dynamic";

export default async function CampaignsPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) {
    redirect("/login");
  }

  if (!hasPermission(ctx.role, "campaigns:manage")) {
    return (
      <div>
        <PageHeader breadcrumb="Automation & Channels" title="Campaigns" />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${ctx.role}) cannot manage campaigns.`}
        />
      </div>
    );
  }

  const sp = await searchParams;
  const isSuperAdmin = ctx.role === "SUPER_ADMIN";
  const companyId = isSuperAdmin ? (sp.companyId ?? ctx.companyId ?? "") : (ctx.companyId ?? "");

  const company = await runInTenantTransaction(companyId, isSuperAdmin, async (tx) => {
    return tx.company.findUnique({
      where: { id: companyId },
      select: { name: true, timezone: true },
    });
  });

  return (
    <CampaignsWorkspace
      companyId={companyId}
      companyName={company?.name ?? ctx.companyName ?? "EstateAI Tenant"}
      defaultTimezone={company?.timezone ?? "Asia/Kolkata"}
      role={ctx.role}
      isSuperAdmin={isSuperAdmin}
    />
  );
}
