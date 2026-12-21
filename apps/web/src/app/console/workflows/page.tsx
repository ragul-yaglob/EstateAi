import { PageHeader } from "@/components/layout/page-header";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { WORKFLOW_PRESET_BLUEPRINTS } from "@/lib/workflow-constants";
import { hasPermission } from "@/server/security/rbac";
import { resolveCrmPageContext } from "@/server/services/crm-page-context";
import {
  getWorkflowOverviewMetrics,
  listWorkflowApprovals,
  listWorkflowBuilderCatalog,
  listWorkflowEventsAndDispatches,
  listWorkflowRuns,
  listWorkflows,
} from "@/server/services/workflow.service";
import { getWorkflowWorkerHealth } from "@/server/workflows/worker-health";
import {
  workflowListQuerySchema,
  workflowRunsQuerySchema,
} from "@/server/validation/workflow";
import { WorkflowWorkspace } from "./workflow-workspace";
import type {
  AutomationEventItem,
  WorkerHealthStatus,
  WorkflowActionDispatchItem,
  WorkflowApprovalItem,
  WorkflowBuilderCatalog,
  WorkflowListItem,
  WorkflowOverviewMetrics,
  WorkflowRunItem,
} from "./workflow-types";

export const dynamic = "force-dynamic";

export default async function WorkflowsPage({
  searchParams,
}: {
  searchParams: Promise<{ companyId?: string }>;
}) {
  const sp = await searchParams;
  const resolved = await resolveCrmPageContext(sp.companyId);

  if (resolved.accessDenied || !hasPermission(resolved.data.ctx.role, "workflows:manage")) {
    const roleLabel = resolved.accessDenied ? resolved.role : resolved.data.ctx.role;
    return (
      <div>
        <PageHeader breadcrumb="Automation & Channels" title="Unified Workflow Builder" />
        <ErrorBanner
          title="Access Restricted"
          message={`Your role (${roleLabel}) requires 'workflows:manage' permission to manage automation workflows.`}
        />
      </div>
    );
  }

  const { data: pageCtx } = resolved;
  const scopedCompanyParam = pageCtx.isSuperAdmin ? pageCtx.companyId : undefined;

  const [metrics, workflowsRes, runsRes, approvals, eventsRes, workerHealth, catalog] =
    await Promise.all([
      getWorkflowOverviewMetrics(pageCtx.ctx, scopedCompanyParam),
      listWorkflows(
        pageCtx.ctx,
        workflowListQuerySchema.parse({ companyId: scopedCompanyParam, page: 1, pageSize: 25 })
      ),
      listWorkflowRuns(
        pageCtx.ctx,
        workflowRunsQuerySchema.parse({
          companyId: scopedCompanyParam,
          includeDryRuns: "true",
          page: 1,
          pageSize: 25,
        })
      ),
      listWorkflowApprovals(pageCtx.ctx, {
        companyId: scopedCompanyParam,
        status: "PENDING",
      }),
      listWorkflowEventsAndDispatches(pageCtx.ctx, {
        companyId: scopedCompanyParam,
        page: 1,
        pageSize: 25,
      }),
      getWorkflowWorkerHealth(pageCtx.companyId, pageCtx.isSuperAdmin),
      listWorkflowBuilderCatalog(pageCtx.ctx, scopedCompanyParam),
    ]);

  // Serialize Dates safely before crossing RSC -> Client boundary
  const serialize = <T,>(value: unknown): T => JSON.parse(JSON.stringify(value)) as T;

  return (
    <WorkflowWorkspace
      companyId={pageCtx.companyId}
      isSuperAdmin={pageCtx.isSuperAdmin}
      tenantOptions={pageCtx.tenantOptions}
      initialMetrics={serialize<WorkflowOverviewMetrics>(metrics)}
      initialWorkflows={serialize<WorkflowListItem[]>(workflowsRes.items)}
      presets={serialize(WORKFLOW_PRESET_BLUEPRINTS)}
      initialRuns={serialize<WorkflowRunItem[]>(runsRes.items)}
      initialApprovals={serialize<WorkflowApprovalItem[]>(approvals)}
      initialEvents={serialize<AutomationEventItem[]>(eventsRes.events)}
      initialDispatches={serialize<WorkflowActionDispatchItem[]>(eventsRes.dispatches)}
      initialWorkerHealth={serialize<WorkerHealthStatus>(workerHealth)}
      catalog={serialize<WorkflowBuilderCatalog>(catalog)}
    />
  );
}
