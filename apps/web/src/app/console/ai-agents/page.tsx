import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { runInTenantTransaction } from "@/server/db/prisma";
import { hasPermission } from "@/server/security/rbac";
import { resolveCrmPageContext } from "@/server/services/crm-page-context";
import {
  getAiCapabilities,
  listAgentRuns,
  listAiAgentOverview,
  listKnowledgeDocuments,
  listLeadScores,
} from "@/server/services/ai-agent.service";
import { listWorkflowApprovals } from "@/server/services/workflow.service";
import {
  agentRunsQuerySchema,
  knowledgeQuerySchema,
} from "@/server/validation/ai-agents";
import { AiAgentsWorkspace } from "./ai-agents-workspace";
import type {
  AgentDirectoryItem,
  AgentOverviewMetrics,
  AgentRunListItem,
  AiApprovalQueueItem,
  AiCapabilitiesData,
  KnowledgeDocItem,
  LeadScoreRecord,
  LeadSelectorOption,
} from "./ai-agents-types";

export const dynamic = "force-dynamic";

export default async function AiAgentsPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const sp = await searchParams;
  const resolved = await resolveCrmPageContext(sp.companyId);

  if (resolved.accessDenied || !hasPermission(resolved.data.ctx.role, "ai_agents:assist")) {
    const roleLabel = resolved.accessDenied ? resolved.role : resolved.data.ctx.role;
    return (
      <div>
        <PageHeader breadcrumb="Automation & Channels" title="AI Agents Console" />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${roleLabel}) does not have permission to access AI Agents.`}
        />
      </div>
    );
  }

  const { data: pageCtx } = resolved;
  const scopedCompanyParam = pageCtx.isSuperAdmin ? pageCtx.companyId : undefined;
  const canManageAgents = hasPermission(pageCtx.ctx.role, "ai_agents:manage");
  const canQueryInsights = hasPermission(pageCtx.ctx.role, "ai_agents:insights");
  const canManageWorkflowApprovals = hasPermission(pageCtx.ctx.role, "workflows:manage");

  const [overview, capabilities, docsRes, runsRes, scores, approvalsRaw, leadOptions] =
    await Promise.all([
      listAiAgentOverview(pageCtx.ctx, scopedCompanyParam),
      getAiCapabilities(pageCtx.ctx, scopedCompanyParam),
      listKnowledgeDocuments(
        pageCtx.ctx,
        knowledgeQuerySchema.parse({ companyId: scopedCompanyParam, page: 1, pageSize: 20 })
      ),
      listAgentRuns(
        pageCtx.ctx,
        agentRunsQuerySchema.parse({ companyId: scopedCompanyParam, page: 1, pageSize: 20 })
      ),
      listLeadScores(pageCtx.ctx, { companyId: scopedCompanyParam }),
      canManageWorkflowApprovals
        ? listWorkflowApprovals(pageCtx.ctx, { companyId: scopedCompanyParam })
        : Promise.resolve([]),
      runInTenantTransaction(pageCtx.companyId, pageCtx.isSuperAdmin, async (tx) =>
        tx.lead.findMany({
          where: {
            companyId: pageCtx.companyId,
            archivedAt: null,
            ...(pageCtx.ctx.role === "SALES_REP"
              ? { assignedToUserId: pageCtx.ctx.userId }
              : {}),
          },
          orderBy: { updatedAt: "desc" },
          take: 40,
          select: {
            id: true,
            fullName: true,
            status: true,
            preferredLocation: true,
          },
        })
      ),
    ]);

  const serialize = <T,>(value: unknown): T => JSON.parse(JSON.stringify(value)) as T;
  const aiApprovals = serialize<AiApprovalQueueItem[]>(approvalsRaw).filter(
    (a) =>
      a.actionType === "AI_RUN_AGENT" ||
      Boolean((a.draftedPayloadJson as Record<string, unknown>)?.isAiGenerated)
  );

  return (
    <AiAgentsWorkspace
      companyId={pageCtx.companyId}
      isSuperAdmin={pageCtx.isSuperAdmin}
      userRole={pageCtx.ctx.role}
      canManageAgents={canManageAgents}
      canQueryInsights={canQueryInsights}
      canManageWorkflowApprovals={canManageWorkflowApprovals}
      tenantOptions={pageCtx.tenantOptions}
      initialAgents={serialize<AgentDirectoryItem[]>(overview.agents)}
      toolAllowlist={overview.toolAllowlist}
      initialMetrics={serialize<AgentOverviewMetrics>(overview.metrics)}
      capabilities={serialize<AiCapabilitiesData>(capabilities)}
      initialDocs={serialize<KnowledgeDocItem[]>(docsRes.items)}
      initialRuns={serialize<AgentRunListItem[]>(runsRes.items)}
      initialRunsTotal={runsRes.total}
      initialApprovals={aiApprovals}
      initialScores={serialize<LeadScoreRecord[]>(scores)}
      leadOptions={serialize<LeadSelectorOption[]>(leadOptions)}
    />
  );
}
