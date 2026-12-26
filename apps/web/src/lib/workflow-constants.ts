export const WORKFLOW_STATUS_VALUES = ["DRAFT", "ACTIVE", "PAUSED", "ARCHIVED"] as const;
export type WorkflowStatusValue = (typeof WORKFLOW_STATUS_VALUES)[number];

export const WORKFLOW_RUN_STATUS_VALUES = [
  "PENDING",
  "RUNNING",
  "WAITING",
  "WAITING_APPROVAL",
  "NEEDS_RECONCILIATION",
  "COMPLETED",
  "FAILED",
  "EXPIRED",
  "CANCELLED",
] as const;
export type WorkflowRunStatusValue = (typeof WORKFLOW_RUN_STATUS_VALUES)[number];

export const WORKFLOW_STEP_STATUS_VALUES = [
  "PENDING",
  "RUNNING",
  "SUCCEEDED",
  "SKIPPED_COMPLIANCE",
  "WAITING",
  "WAITING_APPROVAL",
  "EXPIRED",
  "REJECTED",
  "UNKNOWN_RECONCILE",
  "FAILED",
] as const;

export const WORKFLOW_APPROVAL_STATUS_VALUES = [
  "PENDING",
  "APPROVED",
  "REJECTED",
  "EXPIRED",
] as const;

export const WORKFLOW_TRIGGER_TYPES = [
  "lead.created",
  "lead.status_changed",
  "lead.assigned",
  "whatsapp.message_received",
  "email.replied",
  "email.opened",
  "voice.call_completed",
  "voice.call_missed",
  "voice.handover_requested",
  "property.interest_added",
  "follow_up.due",
  "follow_up.overdue",
  "campaign.approval_requested",
  "manual.trigger",
] as const;
export type WorkflowTriggerType = (typeof WORKFLOW_TRIGGER_TYPES)[number];

export const WORKFLOW_NODE_TYPES = [
  "TRIGGER",
  "CONDITION",
  "DELAY",
  "WAIT_FOR_RESPONSE",
  "CRM_UPDATE_STATUS",
  "CRM_ASSIGN_SALES_REP",
  "CRM_CREATE_FOLLOW_UP",
  "CRM_ADD_NOTE",
  "CRM_RECOMMEND_PROPERTIES",
  "CRM_NOTIFY_USER",
  "WHATSAPP_SEND_TEMPLATE",
  "WHATSAPP_SEND_MESSAGE",
  "EMAIL_SEND_TEMPLATE",
  "EMAIL_DRAFT_OR_SEND",
  "VOICE_START_OUTBOUND_CALL",
  "AI_RUN_AGENT",
  "AI_SCORE_LEAD",
  "CAMPAIGN_APPROVAL",
  "CAMPAIGN_SCHEDULE",
  "CAMPAIGN_EXECUTE_SIMULATED",
] as const;
export type WorkflowNodeType = (typeof WORKFLOW_NODE_TYPES)[number];

export const WORKFLOW_CONDITION_FIELDS = [
  "lead.status",
  "lead.source",
  "lead.priority",
  "lead.intent",
  "lead.budgetMax",
  "lead.budgetMin",
  "lead.preferredLocation",
  "lead.preferredBhk",
  "lead.assignedToUserId",
  "consent.whatsappOptIn",
  "consent.emailOptIn",
  "consent.voiceOptIn",
  "engagement.customerResponded",
  "engagement.voiceAnswered",
  "engagement.voiceQualified",
  "property.matchingAvailableCount",
] as const;
export type WorkflowConditionField = (typeof WORKFLOW_CONDITION_FIELDS)[number];

export const WORKFLOW_CONDITION_OPERATORS = [
  "equals",
  "not_equals",
  "gt",
  "gte",
  "lt",
  "lte",
  "contains",
  "in",
  "is_true",
  "is_false",
  "is_empty",
  "is_not_empty",
] as const;
export type WorkflowConditionOperator = (typeof WORKFLOW_CONDITION_OPERATORS)[number];

export const WORKFLOW_EDGE_HANDLES = [
  "default",
  "true",
  "false",
  "responded",
  "timed_out",
] as const;
export type WorkflowEdgeHandle = (typeof WORKFLOW_EDGE_HANDLES)[number];

export const APPROVAL_GATED_ACTION_TYPES = new Set<WorkflowNodeType>([
  "WHATSAPP_SEND_MESSAGE",
  "WHATSAPP_SEND_TEMPLATE",
  "EMAIL_DRAFT_OR_SEND",
  "EMAIL_SEND_TEMPLATE",
  "VOICE_START_OUTBOUND_CALL",
  "AI_RUN_AGENT",
  "CAMPAIGN_APPROVAL",
]);

export interface WorkflowPresetBlueprint {
  key: string;
  name: string;
  description: string;
  triggerType: WorkflowTriggerType;
  nodes: Array<{
    id: string;
    type: WorkflowNodeType;
    label: string;
    position: { x: number; y: number };
    config: Record<string, unknown>;
  }>;
  edges: Array<{
    id: string;
    source: string;
    target: string;
    sourceHandle: WorkflowEdgeHandle;
    label?: string;
  }>;
}

export const WORKFLOW_PRESET_BLUEPRINTS: WorkflowPresetBlueprint[] = [
  {
    key: "new-lead-multichannel",
    name: "New Lead Multi-Channel Qualification & Site Visit Sequence",
    description:
      "Send WhatsApp welcome, wait for response, escalate to AI voice call if silent, recommend matching available DB properties, email details (approval gated), and schedule site visit.",
    triggerType: "lead.created",
    nodes: [
      {
        id: "trig_new_lead",
        type: "TRIGGER",
        label: "New Lead Created",
        position: { x: 80, y: 180 },
        config: { eventType: "lead.created" },
      },
      {
        id: "wa_welcome",
        type: "WHATSAPP_SEND_TEMPLATE",
        label: "Send WhatsApp Welcome",
        position: { x: 340, y: 180 },
        config: {
          templatePurpose: "WELCOME",
          requireHumanApproval: false,
          approvalExpiryHours: 24,
        },
      },
      {
        id: "wait_wa_reply",
        type: "WAIT_FOR_RESPONSE",
        label: "Wait for Customer Reply",
        position: { x: 600, y: 180 },
        config: {
          channel: "WHATSAPP",
          timeoutMinutes: 60,
        },
      },
      {
        id: "voice_followup",
        type: "VOICE_START_OUTBOUND_CALL",
        label: "Initiate AI Voice Call (If No Response)",
        position: { x: 880, y: 290 },
        config: {
          language: "en",
          requireHumanApproval: false,
          approvalExpiryHours: 24,
        },
      },
      {
        id: "rec_props",
        type: "CRM_RECOMMEND_PROPERTIES",
        label: "Match Available DB Properties",
        position: { x: 880, y: 80 },
        config: { maxMatches: 3 },
      },
      {
        id: "email_props",
        type: "EMAIL_DRAFT_OR_SEND",
        label: "Email Property Recommendations",
        position: { x: 1160, y: 180 },
        config: {
          subject: "Curated Property Matches for {{fullName}}",
          bodyText: "Hello {{fullName}}, here are verified available properties matching your requirements.",
          isAiGenerated: true,
          requireHumanApproval: true,
          approvalExpiryHours: 48,
        },
      },
      {
        id: "crm_visit",
        type: "CRM_CREATE_FOLLOW_UP",
        label: "Schedule Site Visit Follow-up",
        position: { x: 1440, y: 180 },
        config: {
          title: "Confirm Site Visit & Property Walkthrough",
          followUpType: "SITE_VISIT",
          priority: "HIGH",
          dueHoursFromNow: 24,
        },
      },
      {
        id: "crm_status",
        type: "CRM_UPDATE_STATUS",
        label: "Update Lead Status -> Interested",
        position: { x: 1700, y: 180 },
        config: { status: "INTERESTED" },
      },
    ],
    edges: [
      { id: "e1", source: "trig_new_lead", target: "wa_welcome", sourceHandle: "default" },
      { id: "e2", source: "wa_welcome", target: "wait_wa_reply", sourceHandle: "default" },
      { id: "e3", source: "wait_wa_reply", target: "rec_props", sourceHandle: "responded", label: "Responded" },
      { id: "e4", source: "wait_wa_reply", target: "voice_followup", sourceHandle: "timed_out", label: "No Response" },
      { id: "e5", source: "rec_props", target: "email_props", sourceHandle: "default" },
      { id: "e6", source: "voice_followup", target: "email_props", sourceHandle: "default" },
      { id: "e7", source: "email_props", target: "crm_visit", sourceHandle: "default" },
      { id: "e8", source: "crm_visit", target: "crm_status", sourceHandle: "default" },
    ],
  },
  {
    key: "site-visit-confirmation",
    name: "Site Visit Scheduled Confirmation & Reminder",
    description:
      "When a lead transitions to Site Visit Scheduled, check budget/inventory fit, notify sales representative, and send approved confirmation message.",
    triggerType: "lead.status_changed",
    nodes: [
      {
        id: "trig_visit",
        type: "TRIGGER",
        label: "Lead Status Changed -> Site Visit",
        position: { x: 80, y: 160 },
        config: { eventType: "lead.status_changed", toStatus: "SITE_VISIT" },
      },
      {
        id: "cond_budget",
        type: "CONDITION",
        label: "Matching Property Inventory Exists?",
        position: { x: 360, y: 160 },
        config: {
          combinator: "ALL",
          rules: [{ field: "property.matchingAvailableCount", operator: "gte", value: 1 }],
        },
      },
      {
        id: "notify_rep",
        type: "CRM_NOTIFY_USER",
        label: "Notify Assigned Sales Rep",
        position: { x: 660, y: 90 },
        config: { message: "Site visit confirmed with matching inventory ready." },
      },
      {
        id: "note_missing",
        type: "CRM_ADD_NOTE",
        label: "Add Inventory Review Note",
        position: { x: 660, y: 240 },
        config: { note: "No matching available inventory found for current budget; sales manager review needed." },
      },
    ],
    edges: [
      { id: "sv1", source: "trig_visit", target: "cond_budget", sourceHandle: "default" },
      { id: "sv2", source: "cond_budget", target: "notify_rep", sourceHandle: "true", label: "Yes" },
      { id: "sv3", source: "cond_budget", target: "note_missing", sourceHandle: "false", label: "No" },
    ],
  },
  {
    key: "campaign-lead-follow-up",
    name: "Campaign Lead Follow-up Task",
    description:
      "Create a CRM follow-up task for qualified leads through Stage 7. This workflow does not send communications.",
    triggerType: "lead.status_changed",
    nodes: [
      {
        id: "trig_qualified_campaign_lead",
        type: "TRIGGER",
        label: "Lead Becomes Qualified",
        position: { x: 80, y: 180 },
        config: { eventType: "lead.status_changed", toStatus: "QUALIFIED" },
      },
      {
        id: "create_campaign_follow_up",
        type: "CRM_CREATE_FOLLOW_UP",
        label: "Create Campaign Follow-up Task",
        position: { x: 400, y: 180 },
        config: {
          title: "Review AI-assisted campaign engagement",
          followUpType: "CALL",
          priority: "MEDIUM",
          dueHoursFromNow: 24,
        },
      },
    ],
    edges: [
      {
        id: "campaign-follow-up-1",
        source: "trig_qualified_campaign_lead",
        target: "create_campaign_follow_up",
        sourceHandle: "default",
      },
    ],
  },
  {
    key: "campaign-approval-and-scheduling",
    name: "Campaign Approval, Scheduling & Simulated Execution",
    description:
      "Route campaign approval through Stage 7, wait until the campaign schedule, then execute only simulated deliveries.",
    triggerType: "campaign.approval_requested",
    nodes: [
      {
        id: "trig_campaign",
        type: "TRIGGER",
        label: "Campaign Approval Requested",
        position: { x: 80, y: 180 },
        config: { eventType: "campaign.approval_requested" },
      },
      {
        id: "approve_campaign",
        type: "CAMPAIGN_APPROVAL",
        label: "Approve Campaign",
        position: { x: 360, y: 180 },
        config: { approvalExpiryHours: 72 },
      },
      {
        id: "schedule_campaign",
        type: "CAMPAIGN_SCHEDULE",
        label: "Schedule Campaign",
        position: { x: 660, y: 180 },
        config: {},
      },
      {
        id: "execute_campaign",
        type: "CAMPAIGN_EXECUTE_SIMULATED",
        label: "Execute Simulated Campaign",
        position: { x: 960, y: 180 },
        config: { batchSize: 50 },
      },
    ],
    edges: [
      { id: "campaign-1", source: "trig_campaign", target: "approve_campaign", sourceHandle: "default" },
      { id: "campaign-2", source: "approve_campaign", target: "schedule_campaign", sourceHandle: "default" },
      { id: "campaign-3", source: "schedule_campaign", target: "execute_campaign", sourceHandle: "default" },
    ],
  },
];
