import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { resolveCrmPageContext } from "@/server/services/crm-page-context";
import { getLeadById } from "@/server/services/lead.service";
import { ServiceError } from "@/server/http/api-response";
import { LeadDetailView } from "@/app/console/crm/leads/[leadId]/lead-detail-view";

export const dynamic = "force-dynamic";

export default async function LeadDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ leadId: string }>;
  searchParams: Promise<{ companyId?: string }>;
}) {
  const { leadId } = await params;
  const sp = await searchParams;
  const resolved = await resolveCrmPageContext(sp.companyId);

  if (resolved.accessDenied) {
    return (
      <div>
        <PageHeader breadcrumb="CRM / Leads" title="Lead Profile" />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${resolved.role}) cannot access this lead.`}
        />
      </div>
    );
  }

  const { data: pageCtx } = resolved;

  let lead;
  try {
    lead = await getLeadById(
      pageCtx.ctx,
      leadId,
      pageCtx.isSuperAdmin ? pageCtx.companyId : undefined
    );
  } catch (err) {
    if (err instanceof ServiceError && err.statusCode === 404) {
      notFound();
    }
    throw err;
  }

  return (
    <LeadDetailView
      initialLead={{
        id: lead.id,
        fullName: lead.fullName,
        email: lead.email,
        phone: lead.phone,
        source: lead.source,
        status: lead.status,
        priority: lead.priority,
        intent: lead.intent,
        budgetMin: lead.budgetMin ? lead.budgetMin.toString() : null,
        budgetMax: lead.budgetMax ? lead.budgetMax.toString() : null,
        preferredLocation: lead.preferredLocation,
        preferredPropertyType: lead.preferredPropertyType,
        preferredBhk: lead.preferredBhk,
        nextAction: lead.nextAction,
        nextFollowUpAt: lead.nextFollowUpAt ? lead.nextFollowUpAt.toISOString() : null,
        notes: lead.notes,
        archivedAt: lead.archivedAt ? lead.archivedAt.toISOString() : null,
        createdAt: lead.createdAt.toISOString(),
        assignedToUser: lead.assignedToUser,
        customer: lead.customer,
        propertyInterests: lead.propertyInterests.map((pi) => ({
          id: pi.id,
          notes: pi.notes,
          createdAt: pi.createdAt.toISOString(),
          property: {
            ...pi.property,
            price: pi.property.price ? pi.property.price.toString() : null,
          },
        })),
        followUps: lead.followUps.map((f) => ({
          id: f.id,
          title: f.title,
          followUpType: f.followUpType,
          priority: f.priority,
          status: f.status,
          dueAt: f.dueAt.toISOString(),
          completedAt: f.completedAt ? f.completedAt.toISOString() : null,
          outcome: f.outcome,
          assignedToUser: f.assignedToUser,
        })),
        activities: lead.activities.map((a) => ({
          id: a.id,
          activityType: a.activityType,
          summary: a.summary,
          createdAt: a.createdAt.toISOString(),
          actorUser: a.actorUser,
        })),
        communicationLogs: lead.communicationLogs.map((c) => ({
          id: c.id,
          channel: c.channel,
          direction: c.direction,
          status: c.status,
          createdAt: c.createdAt.toISOString(),
        })),
        voiceCallLogs: lead.voiceCallLogs.map((v) => ({
          id: v.id,
          status: v.status,
          durationSeconds: v.durationSeconds,
          qualifiedFromCall: v.qualifiedFromCall,
          createdAt: v.createdAt.toISOString(),
        })),
      }}
      companyId={pageCtx.companyId}
      isSuperAdmin={pageCtx.isSuperAdmin}
      canReassign={pageCtx.canReassign}
      salesTeam={pageCtx.salesTeam}
      properties={pageCtx.properties}
    />
  );
}
