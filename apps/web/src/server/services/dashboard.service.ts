import { Prisma } from "@prisma/client";
import { runInTenantTransaction } from "@/server/db/prisma";
import { AuthContext, assertSameTenant, requirePermission } from "@/server/security/rbac";
import { DashboardQueryInput, resolveDateRange } from "@/server/validation/dashboard";

export interface DashboardPayload {
  scope: {
    companyId: string;
    roleScope: "COMPANY" | "OWN_METRICS";
    range: {
      preset: string;
      start: string;
      end: string;
      label: string;
    };
  };
  executive: {
    totalLeads: number;
    newLeads: number;
    qualifiedLeads: number;
    convertedLeads: number;
    lostLeads: number;
    conversionRate: number;
    totalCustomers: number;
    activeProperties: number;
  };
  leadAnalytics: {
    acquisitionTrends: Array<{ date: string; acquired: number; converted: number }>;
    statusDistribution: Array<{ status: string; count: number }>;
    sourceBreakdown: Array<{ source: string; count: number }>;
    qualificationStats: {
      qualifiedCount: number;
      siteVisitCount: number;
      qualificationRate: number;
    };
  };
  automations: {
    whatsapp: {
      integrationStatus: string;
      provider: string | null;
      messagesSent: number;
      messagesDelivered: number;
      messagesFailed: number;
      customerReplies: number;
      activeConversations: number;
      aiHandledConversations: number;
      humanHandovers: number;
    };
    email: {
      integrationStatus: string;
      provider: string | null;
      emailsSent: number;
      emailsDelivered: number;
      emailsFailed: number;
      emailsBounced: number;
      repliesReceived: number;
      activeConversations: number;
      opens: number | null;
      clicks: number | null;
      openRate: number | null;
      clickRate: number | null;
      providerTelemetryAvailable: boolean;
    };
    voice: {
      integrationStatus: string;
      provider: string | null;
      callsInitiated: number;
      callsAnswered: number;
      callsMissed: number;
      callsFailed: number;
      inboundCalls: number;
      outboundCalls: number;
      totalDurationSeconds: number;
      avgDurationSeconds: number;
      qualifiedFromCalls: number;
    };
  };
  salesPerformance: Array<{
    userId: string;
    fullName: string;
    role: string;
    leadsAssigned: number;
    qualifiedLeads: number;
    convertedLeads: number;
    conversionRate: number;
  }>;
  recentActivity: {
    items: Array<{
      id: string;
      type: string;
      title: string;
      subtitle: string;
      status: string;
      timestamp: string;
    }>;
    page: number;
    pageSize: number;
    total: number;
  };
  followUps: {
    dueToday: number;
    overdue: number;
    upcoming: number;
    completed: number;
    items: Array<{
      id: string;
      title: string;
      leadName: string;
      assigneeName: string | null;
      dueAt: string;
      status: string;
      isOverdue: boolean;
    }>;
  };
  propertyOverview: {
    activeProperties: number;
    availableProperties: number;
    soldProperties: number;
    propertiesReceivingEnquiries: number;
    interestTrends: Array<{ date: string; enquiries: number }>;
    topProperties: Array<{
      id: string;
      title: string;
      location: string;
      propertyType: string;
      status: string;
      enquiryCount: number;
    }>;
  };
  operationsSummary: {
    appointments: {
      scheduled: number;
      confirmed: number;
      completed: number;
      cancelledOrNoShow: number;
      upcomingSiteVisits: number;
    };
    automation: {
      activeWorkflows: number;
      pendingApprovals: number;
      totalCampaigns: number;
      completedCampaigns: number;
    } | null;
  };
}

function enumerateIsoDays(start: Date, end: Date): string[] {
  const days: string[] = [];
  const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
  const limit = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()));

  while (cursor <= limit && days.length < 367) {
    days.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

function toPct(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Number(((numerator / denominator) * 100).toFixed(1));
}

export async function getDashboardMetrics(
  ctx: AuthContext,
  query: DashboardQueryInput
): Promise<DashboardPayload> {
  requirePermission(ctx, "reports:read");
  const companyId = assertSameTenant(ctx, query.companyId ?? ctx.companyId);
  const range = resolveDateRange(query);
  const isSalesRepScope = ctx.role === "SALES_REP";
  const scopedUserId = isSalesRepScope ? ctx.userId : null;

  return runInTenantTransaction(companyId, ctx.role === "SUPER_ADMIN", async (tx) => {
    const assigneeFilterSql = scopedUserId
      ? Prisma.sql`AND l.assigned_to_user_id = ${scopedUserId}::uuid`
      : Prisma.empty;

    const followUpAssigneeFilterSql = scopedUserId
      ? Prisma.sql`AND f.assigned_to_user_id = ${scopedUserId}::uuid`
      : Prisma.empty;
    const communicationAssigneeFilterSql = scopedUserId
      ? Prisma.sql`AND l.assigned_to_user_id = ${scopedUserId}::uuid`
      : Prisma.empty;
    const automationAssigneeFilterSql = scopedUserId
      ? Prisma.sql`AND ae.aggregate_type = 'lead' AND EXISTS (
          SELECT 1
          FROM leads scoped_lead
          WHERE scoped_lead.company_id = ${companyId}::uuid
            AND scoped_lead.id::text = ae.aggregate_id
            AND scoped_lead.assigned_to_user_id = ${scopedUserId}::uuid
            AND scoped_lead.archived_at IS NULL
        )`
      : Prisma.empty;

    const [
      leadAggRows,
      totalCustomers,
      propertyAggRows,
      trendRows,
      conversionTrendRows,
      statusRows,
      sourceRows,
      integrationRows,
      commAggRows,
      voiceAggRows,
      salesPerfRows,
      followUpAggRows,
      followUpItemsRows,
      propertyInterestTrendRows,
      topPropertiesRows,
      recentActivityRows,
      recentActivityCountRows,
      waConvAggRows,
      appointmentAggRows,
      automationAggRows,
    ] = await Promise.all([
      // 1. Lead Executive & Qualification Counts in Range
      tx.$queryRaw<
        Array<{
          total_leads: number;
          new_leads: number;
          qualified_leads: number;
          site_visit_leads: number;
          converted_leads: number;
          lost_leads: number;
        }>
      >`
        SELECT
          COUNT(*)::int AS total_leads,
          COUNT(*) FILTER (WHERE l.status = 'NEW')::int AS new_leads,
          COUNT(*) FILTER (WHERE l.status IN ('QUALIFIED', 'SITE_VISIT', 'NEGOTIATION', 'CONVERTED'))::int AS qualified_leads,
          COUNT(*) FILTER (WHERE l.status = 'SITE_VISIT')::int AS site_visit_leads,
          COUNT(*) FILTER (WHERE l.status = 'CONVERTED')::int AS converted_leads,
          COUNT(*) FILTER (WHERE l.status = 'LOST')::int AS lost_leads
        FROM leads l
        WHERE l.company_id = ${companyId}::uuid
          AND l.archived_at IS NULL
          AND l.created_at >= ${range.start}
          AND l.created_at <= ${range.end}
          ${assigneeFilterSql}
      `,

      // 2. Total Customers (created up to range.end, non-archived)
      tx.customer.count({
        where: {
          companyId,
          archivedAt: null,
          createdAt: { lte: range.end },
          ...(scopedUserId
            ? { leads: { some: { assignedToUserId: scopedUserId } } }
            : {}),
        },
      }),

      // 3. Property Status Counts
      tx.$queryRaw<
        Array<{
          active_properties: number;
          available_properties: number;
          sold_properties: number;
          enquired_properties: number;
        }>
      >`
        SELECT
          COUNT(*) FILTER (WHERE p.status <> 'INACTIVE')::int AS active_properties,
          COUNT(*) FILTER (WHERE p.status = 'AVAILABLE')::int AS available_properties,
          COUNT(*) FILTER (WHERE p.status = 'SOLD')::int AS sold_properties,
          COUNT(*) FILTER (WHERE p.enquiry_count > 0)::int AS enquired_properties
        FROM properties p
        WHERE p.company_id = ${companyId}::uuid
      `,

      // 4. Daily Lead Acquisition Trend
      tx.$queryRaw<Array<{ day: string; count: number }>>`
        SELECT
          TO_CHAR(DATE_TRUNC('day', l.created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
          COUNT(*)::int AS count
        FROM leads l
        WHERE l.company_id = ${companyId}::uuid
          AND l.archived_at IS NULL
          AND l.created_at >= ${range.start}
          AND l.created_at <= ${range.end}
          ${assigneeFilterSql}
        GROUP BY 1
        ORDER BY 1 ASC
      `,

      // 5. Daily Lead Conversion Trend
      tx.$queryRaw<Array<{ day: string; count: number }>>`
        SELECT
          TO_CHAR(DATE_TRUNC('day', COALESCE(l.converted_at, l.updated_at) AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
          COUNT(*)::int AS count
        FROM leads l
        WHERE l.company_id = ${companyId}::uuid
          AND l.archived_at IS NULL
          AND l.status = 'CONVERTED'
          AND COALESCE(l.converted_at, l.updated_at) >= ${range.start}
          AND COALESCE(l.converted_at, l.updated_at) <= ${range.end}
          ${assigneeFilterSql}
        GROUP BY 1
        ORDER BY 1 ASC
      `,

      // 6. Status Distribution
      tx.$queryRaw<Array<{ status: string; count: number }>>`
        SELECT l.status::text AS status, COUNT(*)::int AS count
        FROM leads l
        WHERE l.company_id = ${companyId}::uuid
          AND l.archived_at IS NULL
          AND l.created_at >= ${range.start}
          AND l.created_at <= ${range.end}
          ${assigneeFilterSql}
        GROUP BY l.status
        ORDER BY count DESC
      `,

      // 7. Source Breakdown
      tx.$queryRaw<Array<{ source: string; count: number }>>`
        SELECT l.source::text AS source, COUNT(*)::int AS count
        FROM leads l
        WHERE l.company_id = ${companyId}::uuid
          AND l.archived_at IS NULL
          AND l.created_at >= ${range.start}
          AND l.created_at <= ${range.end}
          ${assigneeFilterSql}
        GROUP BY l.source
        ORDER BY count DESC
      `,

      // 8. Integration Connection States
      tx.integration.findMany({
        where: { companyId },
        select: { channel: true, provider: true, status: true, configJson: true },
      }),

      // 9. WhatsApp & Email Aggregations
      tx.$queryRaw<
        Array<{
          channel: string;
          sent_count: number;
          delivered_count: number;
          failed_count: number;
          bounced_count: number;
          reply_count: number;
          open_count: number;
          click_count: number;
          active_conversations: number;
        }>
      >`
        SELECT
          c.channel::text AS channel,
          COUNT(*) FILTER (WHERE c.direction = 'OUTBOUND' AND c.status IN ('SENT', 'DELIVERED', 'READ', 'OPENED', 'CLICKED', 'BOUNCED'))::int AS sent_count,
          COUNT(*) FILTER (WHERE c.direction = 'OUTBOUND' AND c.status IN ('DELIVERED', 'READ', 'OPENED', 'CLICKED'))::int AS delivered_count,
          COUNT(*) FILTER (WHERE c.status = 'FAILED')::int AS failed_count,
          COUNT(*) FILTER (WHERE c.status = 'BOUNCED')::int AS bounced_count,
          COUNT(*) FILTER (WHERE c.direction = 'INBOUND' OR c.status = 'REPLIED')::int AS reply_count,
          COUNT(*) FILTER (WHERE c.opened_at IS NOT NULL OR c.status = 'OPENED')::int AS open_count,
          COUNT(*) FILTER (WHERE c.clicked_at IS NOT NULL OR c.status = 'CLICKED')::int AS click_count,
          COUNT(DISTINCT c.lead_id) FILTER (WHERE c.lead_id IS NOT NULL)::int AS active_conversations
        FROM communication_logs c
        LEFT JOIN leads l
          ON l.id = c.lead_id
          AND l.company_id = c.company_id
        WHERE c.company_id = ${companyId}::uuid
          AND c.created_at >= ${range.start}
          AND c.created_at <= ${range.end}
          ${assigneeFilterSql}
        GROUP BY c.channel
      `,

      // 10. AI Voice Call Aggregations
      tx.$queryRaw<
        Array<{
          calls_initiated: number;
          calls_answered: number;
          calls_missed: number;
          calls_failed: number;
          inbound_calls: number;
          outbound_calls: number;
          total_duration_seconds: number;
          qualified_from_calls: number;
        }>
      >`
        SELECT
          COUNT(*)::int AS calls_initiated,
          COUNT(*) FILTER (WHERE v.status IN ('ANSWERED', 'COMPLETED'))::int AS calls_answered,
          COUNT(*) FILTER (WHERE v.status IN ('NO_ANSWER', 'BUSY'))::int AS calls_missed,
          COUNT(*) FILTER (WHERE v.status = 'FAILED')::int AS calls_failed,
          COUNT(*) FILTER (WHERE v.direction = 'INBOUND')::int AS inbound_calls,
          COUNT(*) FILTER (WHERE v.direction = 'OUTBOUND')::int AS outbound_calls,
          COALESCE(SUM(v.duration_seconds), 0)::int AS total_duration_seconds,
          COUNT(*) FILTER (WHERE v.qualified_from_call = true)::int AS qualified_from_calls
        FROM voice_call_logs v
        WHERE v.company_id = ${companyId}::uuid
          AND v.created_at >= ${range.start}
          AND v.created_at <= ${range.end}
          ${scopedUserId ? Prisma.sql`AND v.assigned_to_user_id = ${scopedUserId}::uuid` : Prisma.empty}
      `,

      // 11. Sales Representative Performance
      tx.$queryRaw<
        Array<{
          user_id: string;
          full_name: string;
          role: string;
          leads_assigned: number;
          qualified_leads: number;
          converted_leads: number;
        }>
      >`
        SELECT
          u.id::text AS user_id,
          u.full_name,
          u.role::text AS role,
          COUNT(l.id)::int AS leads_assigned,
          COUNT(l.id) FILTER (WHERE l.status IN ('QUALIFIED', 'SITE_VISIT', 'NEGOTIATION', 'CONVERTED'))::int AS qualified_leads,
          COUNT(l.id) FILTER (WHERE l.status = 'CONVERTED')::int AS converted_leads
        FROM users u
        LEFT JOIN leads l
          ON l.assigned_to_user_id = u.id
          AND l.company_id = ${companyId}::uuid
          AND l.archived_at IS NULL
          AND l.created_at >= ${range.start}
          AND l.created_at <= ${range.end}
        WHERE u.company_id = ${companyId}::uuid
          AND u.status = 'ACTIVE'
          ${scopedUserId ? Prisma.sql`AND u.id = ${scopedUserId}::uuid` : Prisma.sql`AND u.role IN ('SALES_REP', 'SALES_MANAGER', 'COMPANY_ADMIN', 'COMPANY_OWNER')`}
        GROUP BY u.id, u.full_name, u.role
        ORDER BY converted_leads DESC, leads_assigned DESC, u.full_name ASC
        LIMIT 20
      `,

      // 12. Follow-Up Summary Counts
      tx.$queryRaw<
        Array<{
          due_today: number;
          overdue: number;
          upcoming: number;
          completed: number;
        }>
      >`
        SELECT
          COUNT(*) FILTER (WHERE f.status = 'PENDING' AND f.due_at >= ${range.todayStart} AND f.due_at <= ${range.todayEnd})::int AS due_today,
          COUNT(*) FILTER (WHERE f.status = 'PENDING' AND f.due_at < ${range.todayStart})::int AS overdue,
          COUNT(*) FILTER (WHERE f.status = 'PENDING' AND f.due_at > ${range.todayEnd})::int AS upcoming,
          COUNT(*) FILTER (WHERE f.status = 'COMPLETED' AND COALESCE(f.completed_at, f.updated_at) >= ${range.start} AND COALESCE(f.completed_at, f.updated_at) <= ${range.end})::int AS completed
        FROM follow_ups f
        WHERE f.company_id = ${companyId}::uuid
          ${followUpAssigneeFilterSql}
      `,

      // 13. Top 10 Pending / Overdue Follow-ups
      tx.$queryRaw<
        Array<{
          id: string;
          title: string;
          lead_name: string;
          assignee_name: string | null;
          due_at: Date;
          status: string;
          is_overdue: boolean;
        }>
      >`
        SELECT
          f.id::text AS id,
          f.title,
          l.full_name AS lead_name,
          u.full_name AS assignee_name,
          f.due_at,
          f.status::text AS status,
          (f.status = 'PENDING' AND f.due_at < ${range.todayStart}) AS is_overdue
        FROM follow_ups f
        INNER JOIN leads l ON l.id = f.lead_id
        LEFT JOIN users u ON u.id = f.assigned_to_user_id
        WHERE f.company_id = ${companyId}::uuid
          AND f.status = 'PENDING'
          ${followUpAssigneeFilterSql}
        ORDER BY f.due_at ASC
        LIMIT 10
      `,

      // 14. Property Interest Trends (leads linked to properties by day)
      tx.$queryRaw<Array<{ day: string; count: number }>>`
        SELECT
          TO_CHAR(DATE_TRUNC('day', l.created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
          COUNT(*)::int AS count
        FROM leads l
        WHERE l.company_id = ${companyId}::uuid
          AND l.interested_property_id IS NOT NULL
          AND l.created_at >= ${range.start}
          AND l.created_at <= ${range.end}
          ${assigneeFilterSql}
        GROUP BY 1
        ORDER BY 1 ASC
      `,

      // 15. Top Properties by Enquiry Count
      tx.property.findMany({
        where: { companyId, status: { not: "INACTIVE" } },
        orderBy: [{ enquiryCount: "desc" }, { createdAt: "desc" }],
        take: 8,
        select: {
          id: true,
          title: true,
          location: true,
          propertyType: true,
          status: true,
          enquiryCount: true,
        },
      }),

      // 16. Paginated Recent Activity Feed (SQL UNION, bounded)
      tx.$queryRaw<
        Array<{
          id: string;
          type: string;
          title: string;
          subtitle: string;
          status: string;
          ts: Date;
        }>
      >`
        SELECT id, type, title, subtitle, status, ts FROM (
          SELECT
            l.id::text AS id,
            'LEAD' AS type,
            l.full_name AS title,
            ('Lead source: ' || l.source::text) AS subtitle,
            l.status::text AS status,
            l.created_at AS ts
          FROM leads l
          WHERE l.company_id = ${companyId}::uuid
            AND l.archived_at IS NULL
            AND l.created_at >= ${range.start}
            AND l.created_at <= ${range.end}
            ${assigneeFilterSql}

          UNION ALL

          SELECT
            c.id::text AS id,
            'REPLY' AS type,
            COALESCE(l.full_name, 'Customer') AS title,
            ('Inbound ' || c.channel::text || ' reply') AS subtitle,
            c.status::text AS status,
            c.created_at AS ts
          FROM communication_logs c
          LEFT JOIN leads l ON l.id = c.lead_id
          WHERE c.company_id = ${companyId}::uuid
            AND c.direction = 'INBOUND'
            AND c.created_at >= ${range.start}
            AND c.created_at <= ${range.end}
            ${communicationAssigneeFilterSql}

          UNION ALL

          SELECT
            ae.id::text AS id,
            'AUTOMATION' AS type,
            ae.event_type AS title,
            (ae.aggregate_type || ':' || LEFT(ae.aggregate_id, 8)) AS subtitle,
            ae.status::text AS status,
            ae.created_at AS ts
          FROM automation_events ae
          WHERE ae.company_id = ${companyId}::uuid
            AND ae.created_at >= ${range.start}
            AND ae.created_at <= ${range.end}
            ${automationAssigneeFilterSql}
        ) activity_union
        ORDER BY ts DESC
        LIMIT ${query.activityPageSize}
        OFFSET ${(query.activityPage - 1) * query.activityPageSize}
      `,

      // 17. Total Recent Activity Count
      tx.$queryRaw<Array<{ total: number }>>`
        SELECT (
          (SELECT COUNT(*)::int FROM leads l WHERE l.company_id = ${companyId}::uuid AND l.archived_at IS NULL AND l.created_at >= ${range.start} AND l.created_at <= ${range.end} ${assigneeFilterSql}) +
          (SELECT COUNT(*)::int FROM communication_logs c LEFT JOIN leads l ON l.id = c.lead_id WHERE c.company_id = ${companyId}::uuid AND c.direction = 'INBOUND' AND c.created_at >= ${range.start} AND c.created_at <= ${range.end} ${communicationAssigneeFilterSql}) +
          (SELECT COUNT(*)::int FROM automation_events ae WHERE ae.company_id = ${companyId}::uuid AND ae.created_at >= ${range.start} AND ae.created_at <= ${range.end} ${automationAssigneeFilterSql})
        )::int AS total
      `,

      // 18. Channel Conversation AI & Human Handover Counts
      tx.$queryRaw<
        Array<{
          channel: string;
          active_conversations: number;
          ai_handled_conversations: number;
          human_handovers: number;
        }>
      >`
        SELECT
          conv.channel::text AS channel,
          COUNT(*) FILTER (WHERE conv.status IN ('OPEN', 'AI_HANDLING', 'HUMAN_HANDOVER'))::int AS active_conversations,
          COUNT(*) FILTER (
            WHERE conv.status = 'AI_HANDLING'
              OR conv.ai_enabled = true
              OR EXISTS (
                SELECT 1 FROM communication_logs cl
                WHERE cl.conversation_id = conv.id AND cl.is_ai_generated = true
              )
          )::int AS ai_handled_conversations,
          COUNT(*) FILTER (WHERE conv.status = 'HUMAN_HANDOVER')::int AS human_handovers
        FROM conversations conv
        WHERE conv.company_id = ${companyId}::uuid
          AND COALESCE(conv.last_message_at, conv.created_at) >= ${range.start}
          AND COALESCE(conv.last_message_at, conv.created_at) <= ${range.end}
          ${scopedUserId ? Prisma.sql`AND conv.assigned_to_user_id = ${scopedUserId}::uuid` : Prisma.empty}
        GROUP BY conv.channel
      `,
      tx.$queryRaw<
        Array<{
          scheduled_count: number;
          confirmed_count: number;
          completed_count: number;
          cancelled_no_show_count: number;
          upcoming_site_visits: number;
        }>
      >`
        SELECT
          COUNT(*) FILTER (WHERE status = 'SCHEDULED')::int AS scheduled_count,
          COUNT(*) FILTER (WHERE status = 'CONFIRMED')::int AS confirmed_count,
          COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed_count,
          COUNT(*) FILTER (WHERE status IN ('CANCELLED', 'NO_SHOW'))::int AS cancelled_no_show_count,
          COUNT(*) FILTER (
            WHERE appointment_type = 'PROPERTY_SITE_VISIT'
              AND status IN ('SCHEDULED', 'CONFIRMED')
              AND starts_at >= NOW()
          )::int AS upcoming_site_visits
        FROM appointments
        WHERE company_id = ${companyId}::uuid
          AND starts_at >= ${range.start}
          AND starts_at <= ${range.end}
          ${scopedUserId ? Prisma.sql`AND assigned_to_user_id = ${scopedUserId}::uuid` : Prisma.empty}
      `,
      isSalesRepScope
        ? Promise.resolve([])
        : tx.$queryRaw<
            Array<{
              active_workflows: number;
              pending_approvals: number;
              total_campaigns: number;
              completed_campaigns: number;
            }>
          >`
            SELECT
              (SELECT COUNT(*)::int FROM workflows WHERE company_id = ${companyId}::uuid AND status = 'ACTIVE') AS active_workflows,
              (SELECT COUNT(*)::int FROM workflow_approvals WHERE company_id = ${companyId}::uuid AND status = 'PENDING') AS pending_approvals,
              (SELECT COUNT(*)::int FROM campaigns WHERE company_id = ${companyId}::uuid) AS total_campaigns,
              (SELECT COUNT(*)::int FROM campaigns WHERE company_id = ${companyId}::uuid AND status = 'COMPLETED') AS completed_campaigns
          `,
    ]);

    const leadAgg = leadAggRows[0] ?? {
      total_leads: 0,
      new_leads: 0,
      qualified_leads: 0,
      site_visit_leads: 0,
      converted_leads: 0,
      lost_leads: 0,
    };

    const propAgg = propertyAggRows[0] ?? {
      active_properties: 0,
      available_properties: 0,
      sold_properties: 0,
      enquired_properties: 0,
    };

    const acqMap = new Map(trendRows.map((r) => [r.day, r.count]));
    const convMap = new Map(conversionTrendRows.map((r) => [r.day, r.count]));
    const propInterestMap = new Map(propertyInterestTrendRows.map((r) => [r.day, r.count]));
    const days = enumerateIsoDays(range.start, range.end);

    const integrationMap = new Map(integrationRows.map((i) => [i.channel, i]));
    const commMap = new Map(commAggRows.map((c) => [c.channel, c]));

    const waInteg = integrationMap.get("WHATSAPP");
    const waComm = commMap.get("WHATSAPP");
    const convChannelMap = new Map(
      waConvAggRows.map((row) => [row.channel ?? "WHATSAPP", row])
    );
    const waConvAgg = convChannelMap.get("WHATSAPP") ?? {
      active_conversations: 0,
      ai_handled_conversations: 0,
      human_handovers: 0,
    };
    const emailConvAgg = convChannelMap.get("EMAIL") ?? {
      active_conversations: 0,
      ai_handled_conversations: 0,
      human_handovers: 0,
    };

    const emailInteg = integrationMap.get("EMAIL");
    const emailComm = commMap.get("EMAIL");
    const emailCfg = (emailInteg?.configJson ?? {}) as { trackOpensClicks?: boolean };
    const hasEmailTelemetry =
      emailInteg?.status === "CONNECTED" && Boolean(emailCfg.trackOpensClicks);

    const voiceInteg = integrationMap.get("VOICE");
    const voiceAgg = voiceAggRows[0] ?? {
      calls_initiated: 0,
      calls_answered: 0,
      calls_missed: 0,
      calls_failed: 0,
      inbound_calls: 0,
      outbound_calls: 0,
      total_duration_seconds: 0,
      qualified_from_calls: 0,
    };

    const followUpAgg = followUpAggRows[0] ?? {
      due_today: 0,
      overdue: 0,
      upcoming: 0,
      completed: 0,
    };

    return {
      scope: {
        companyId,
        roleScope: isSalesRepScope ? "OWN_METRICS" : "COMPANY",
        range: {
          preset: range.preset,
          start: range.start.toISOString(),
          end: range.end.toISOString(),
          label: range.label,
        },
      },
      executive: {
        totalLeads: leadAgg.total_leads,
        newLeads: leadAgg.new_leads,
        qualifiedLeads: leadAgg.qualified_leads,
        convertedLeads: leadAgg.converted_leads,
        lostLeads: leadAgg.lost_leads,
        conversionRate: toPct(leadAgg.converted_leads, leadAgg.total_leads),
        totalCustomers,
        activeProperties: propAgg.active_properties,
      },
      leadAnalytics: {
        acquisitionTrends: days.map((day) => ({
          date: day,
          acquired: acqMap.get(day) ?? 0,
          converted: convMap.get(day) ?? 0,
        })),
        statusDistribution: statusRows,
        sourceBreakdown: sourceRows,
        qualificationStats: {
          qualifiedCount: leadAgg.qualified_leads,
          siteVisitCount: leadAgg.site_visit_leads,
          qualificationRate: toPct(leadAgg.qualified_leads, leadAgg.total_leads),
        },
      },
      automations: {
        whatsapp: {
          integrationStatus: waInteg?.status ?? "NOT_CONFIGURED",
          provider: waInteg?.provider ?? null,
          messagesSent: waComm?.sent_count ?? 0,
          messagesDelivered: waComm?.delivered_count ?? 0,
          messagesFailed: waComm?.failed_count ?? 0,
          customerReplies: waComm?.reply_count ?? 0,
          activeConversations: Math.max(
            waComm?.active_conversations ?? 0,
            waConvAgg.active_conversations
          ),
          aiHandledConversations: waConvAgg.ai_handled_conversations,
          humanHandovers: waConvAgg.human_handovers,
        },
        email: {
          integrationStatus: emailInteg?.status ?? "NOT_CONFIGURED",
          provider: emailInteg?.provider ?? null,
          emailsSent: emailComm?.sent_count ?? 0,
          emailsDelivered: emailComm?.delivered_count ?? 0,
          emailsFailed: emailComm?.failed_count ?? 0,
          emailsBounced: emailComm?.bounced_count ?? 0,
          repliesReceived: emailComm?.reply_count ?? 0,
          activeConversations: Math.max(
            emailComm?.active_conversations ?? 0,
            emailConvAgg.active_conversations
          ),
          opens: hasEmailTelemetry ? (emailComm?.open_count ?? 0) : null,
          clicks: hasEmailTelemetry ? (emailComm?.click_count ?? 0) : null,
          openRate: hasEmailTelemetry
            ? toPct(emailComm?.open_count ?? 0, emailComm?.sent_count ?? 0)
            : null,
          clickRate: hasEmailTelemetry
            ? toPct(emailComm?.click_count ?? 0, emailComm?.sent_count ?? 0)
            : null,
          providerTelemetryAvailable: hasEmailTelemetry,
        },
        voice: {
          integrationStatus: voiceInteg?.status ?? "NOT_CONFIGURED",
          provider: voiceInteg?.provider ?? null,
          callsInitiated: voiceAgg.calls_initiated,
          callsAnswered: voiceAgg.calls_answered,
          callsMissed: voiceAgg.calls_missed ?? 0,
          callsFailed: voiceAgg.calls_failed,
          inboundCalls: voiceAgg.inbound_calls ?? 0,
          outboundCalls: voiceAgg.outbound_calls ?? 0,
          totalDurationSeconds: voiceAgg.total_duration_seconds,
          avgDurationSeconds:
            voiceAgg.calls_answered > 0
              ? Math.round(voiceAgg.total_duration_seconds / voiceAgg.calls_answered)
              : 0,
          qualifiedFromCalls: voiceAgg.qualified_from_calls,
        },
      },
      salesPerformance: salesPerfRows.map((row) => ({
        userId: row.user_id,
        fullName: row.full_name,
        role: row.role,
        leadsAssigned: row.leads_assigned,
        qualifiedLeads: row.qualified_leads,
        convertedLeads: row.converted_leads,
        conversionRate: toPct(row.converted_leads, row.leads_assigned),
      })),
      recentActivity: {
        items: recentActivityRows.map((item) => ({
          id: item.id,
          type: item.type,
          title: item.title,
          subtitle: item.subtitle,
          status: item.status,
          timestamp: item.ts.toISOString(),
        })),
        page: query.activityPage,
        pageSize: query.activityPageSize,
        total: recentActivityCountRows[0]?.total ?? 0,
      },
      followUps: {
        dueToday: followUpAgg.due_today,
        overdue: followUpAgg.overdue,
        upcoming: followUpAgg.upcoming,
        completed: followUpAgg.completed,
        items: followUpItemsRows.map((f) => ({
          id: f.id,
          title: f.title,
          leadName: f.lead_name,
          assigneeName: f.assignee_name,
          dueAt: f.due_at.toISOString(),
          status: f.status,
          isOverdue: f.is_overdue,
        })),
      },
      propertyOverview: {
        activeProperties: propAgg.active_properties,
        availableProperties: propAgg.available_properties,
        soldProperties: propAgg.sold_properties,
        propertiesReceivingEnquiries: propAgg.enquired_properties,
        interestTrends: days.map((day) => ({
          date: day,
          enquiries: propInterestMap.get(day) ?? 0,
        })),
        topProperties: topPropertiesRows,
      },
      operationsSummary: {
        appointments: {
          scheduled: appointmentAggRows[0]?.scheduled_count ?? 0,
          confirmed: appointmentAggRows[0]?.confirmed_count ?? 0,
          completed: appointmentAggRows[0]?.completed_count ?? 0,
          cancelledOrNoShow: appointmentAggRows[0]?.cancelled_no_show_count ?? 0,
          upcomingSiteVisits: appointmentAggRows[0]?.upcoming_site_visits ?? 0,
        },
        automation: isSalesRepScope
          ? null
          : {
              activeWorkflows: automationAggRows[0]?.active_workflows ?? 0,
              pendingApprovals: automationAggRows[0]?.pending_approvals ?? 0,
              totalCampaigns: automationAggRows[0]?.total_campaigns ?? 0,
              completedCampaigns: automationAggRows[0]?.completed_campaigns ?? 0,
            },
      },
    };
  });
}
