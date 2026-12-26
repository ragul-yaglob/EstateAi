import { redirect } from "next/navigation";
import { getAuthContextFromCookies } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import { CampaignReportWorkspace } from "@/app/console/campaigns/[campaignId]/report/campaign-report-workspace";

export const dynamic = "force-dynamic";

export default async function CampaignReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ campaignId: string }>;
  searchParams: Promise<{ companyId?: string }>;
}) {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) redirect("/login");
  if (!hasPermission(ctx.role, "campaigns:manage") || !hasPermission(ctx.role, "reports:read")) {
    redirect("/console");
  }

  const [{ campaignId }, sp] = await Promise.all([params, searchParams]);
  const companyId =
    ctx.role === "SUPER_ADMIN" ? (sp.companyId ?? ctx.companyId ?? "") : (ctx.companyId ?? "");

  return (
    <CampaignReportWorkspace
      campaignId={campaignId}
      companyId={companyId}
      isSuperAdmin={ctx.role === "SUPER_ADMIN"}
    />
  );
}
