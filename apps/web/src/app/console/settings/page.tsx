import { redirect } from "next/navigation";
import { prisma } from "@/server/db/prisma";
import { getAuthContextFromCookies } from "@/server/security/session";
import { hasPermission } from "@/server/security/rbac";
import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { CompanySettingsForm } from "@/app/console/settings/company-settings-form";

export const dynamic = "force-dynamic";

export default async function CompanySettingsPage() {
  const ctx = await getAuthContextFromCookies();
  if (!ctx) {
    redirect("/login");
  }

  if (!hasPermission(ctx.role, "company:settings:write") || !ctx.companyId) {
    return (
      <div>
        <PageHeader
          breadcrumb="Administration"
          title="Company Settings"
          description="Workspace configuration, locale, and tenant metadata."
        />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${ctx.role}) cannot modify company settings.`}
        />
      </div>
    );
  }

  const company = await prisma.company.findUnique({
    where: { id: ctx.companyId },
    select: {
      id: true,
      name: true,
      slug: true,
      status: true,
      planTier: true,
      timezone: true,
      currency: true,
    },
  });

  if (!company) {
    return (
      <ErrorBanner title="Tenant Not Found" message="Unable to load company configuration." />
    );
  }

  return <CompanySettingsForm company={company} />;
}
