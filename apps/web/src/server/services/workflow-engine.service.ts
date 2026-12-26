import crypto from "node:crypto";
import {
  CommunicationChannel,
  FollowUpType,
  LeadPriority,
  LeadStatus,
  Prisma,
  WorkflowRunStatus,
  WorkflowStepStatus,
} from "@prisma/client";
import { prisma, runInTenantTransaction } from "@/server/db/prisma";
import { ServiceError } from "@/server/http/api-response";
import { writeAuditLog } from "@/server/services/audit.service";
import { createRoleNotifications } from "@/server/services/notification.service";
import { hasHeaderInjection } from "@/server/validation/email";
import {
  APPROVAL_GATED_ACTION_TYPES,
  WorkflowNodeType,
} from "@/lib/workflow-constants";
import {
  WorkflowEdgeInput,
  WorkflowNodeInput,
} from "@/server/validation/workflow";
import {
  WorkflowEvaluationContext,
  WorkflowLeadSnapshot,
  evaluateConditionNodeConfig,
  findMatchingAvailableProperties,
  renderWorkflowText,
} from "@/server/workflows/evaluator";
import {
  EmailProviderAdapter,
  createEmailProvider,
} from "@/server/email/provider";
import {
  WhatsAppProviderAdapter,
  createWhatsAppProvider,
} from "@/server/whatsapp/provider";
import {
  VoiceProviderAdapter,
  VoiceProviderConfigJson,
  createVoiceProvider,
} from "@/server/voice/provider";
import {
  WorkingHoursSchedule,
  buildVoicePhoneCandidates,
  getPlatformVoiceControl,
  getStartOfTenantDayUtc,
  isWithinTenantSchedule,
} from "@/server/services/voice.service";
import { emitAutomationEvent, type EmitAutomationEventParams } from "@/server/workflows/events";
import {
  buildLeadStatusTimestampPatch,
  isValidLeadStatusTransition,
  syncLeadFollowUpSummary,
} from "@/server/services/crm-helpers";

export { emitAutomationEvent, type EmitAutomationEventParams };

const DEFAULT_LEASE_MS = 90_000;
const DEFAULT_EXECUTION_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000;

export interface ProviderOverrides {
  whatsapp?: WhatsAppProviderAdapter;
  email?: EmailProviderAdapter;
  voice?: VoiceProviderAdapter;
}

export interface ComplianceCheckResult {
  allowed: boolean;
  code?: string;
  reason?: string;
  metadata?: Record<string, unknown>;
}

export interface DryRunStepTrace {
  nodeId: string;
  nodeType: string;
  nodeLabel: string;
  status: "SUCCEEDED" | "SKIPPED_COMPLIANCE" | "WOULD_WAIT" | "WOULD_REQUIRE_APPROVAL";
  complianceReason?: string;
  simulatedOutput: Record<string, unknown>;
}

function toLeadSnapshot(
  lead: {
    id: string;
    companyId: string;
    fullName: string;
    email: string | null;
    phone: string | null;
    source: string;
    status: string;
    priority: string;
    intent: string;
    budgetMin: Prisma.Decimal | null;
    budgetMax: Prisma.Decimal | null;
    preferredLocation: string | null;
    preferredPropertyType: string | null;
    preferredBhk: number | null;
    assignedToUserId: string | null;
    whatsappOptIn: boolean;
    emailOptIn: boolean;
    voiceOptIn: boolean;
  } | null
): WorkflowLeadSnapshot | null {
  if (!lead) return null;
  return {
    id: lead.id,
    companyId: lead.companyId,
    fullName: lead.fullName,
    email: lead.email,
    phone: lead.phone,
    source: lead.source,
    status: lead.status,
    priority: lead.priority,
    intent: lead.intent,
    budgetMin: lead.budgetMin ? Number(lead.budgetMin) : null,
    budgetMax: lead.budgetMax ? Number(lead.budgetMax) : null,
    preferredLocation: lead.preferredLocation,
    preferredPropertyType: lead.preferredPropertyType,
    preferredBhk: lead.preferredBhk,
    assignedToUserId: lead.assignedToUserId,
    whatsappOptIn: lead.whatsappOptIn,
    emailOptIn: lead.emailOptIn,
    voiceOptIn: lead.voiceOptIn,
  };
}

/**
 * Execution-time compliance check for WhatsApp, Email, and AI Voice.
 * Re-validates all live consent, DND, suppression, working hours, limits, and kill-switch gates.
 * Human approvals NEVER override failing compliance checks.
 */
export async function revalidateChannelCompliance(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string;
    leadId: string | null;
    channel: CommunicationChannel;
    nodeType: WorkflowNodeType;
    config: Record<string, unknown>;
  },
  overrides?: ProviderOverrides
): Promise<ComplianceCheckResult> {
  if (!params.leadId) {
    return {
      allowed: false,
      code: "LEAD_REQUIRED",
      reason: "Workflow communication step requires a linked CRM lead.",
    };
  }

  const lead = await tx.lead.findFirst({
    where: { id: params.leadId, companyId: params.companyId, archivedAt: null },
  });
  if (!lead) {
    return {
      allowed: false,
      code: "LEAD_NOT_FOUND",
      reason: "Linked CRM lead no longer exists or was archived.",
    };
  }

  if (params.channel === "WHATSAPP") {
    if (!lead.whatsappOptIn) {
      return {
        allowed: false,
        code: "WHATSAPP_OPTED_OUT",
        reason: "Blocked: lead.whatsappOptIn is false (customer opted out).",
      };
    }
    if (!lead.phone) {
      return {
        allowed: false,
        code: "MISSING_PHONE",
        reason: "Blocked: lead has no phone number for WhatsApp delivery.",
      };
    }
    const conv = await tx.conversation.findFirst({
      where: {
        companyId: params.companyId,
        leadId: lead.id,
        channel: "WHATSAPP",
      },
      orderBy: { lastMessageAt: "desc" },
    });
    if (conv?.status === "OPTED_OUT") {
      return {
        allowed: false,
        code: "WHATSAPP_CONVERSATION_OPTED_OUT",
        reason: "Blocked: WhatsApp conversation is marked OPTED_OUT.",
      };
    }

    if (params.nodeType === "WHATSAPP_SEND_MESSAGE") {
      const lastCustomerAt = conv?.lastCustomerMessageAt?.getTime() ?? 0;
      const within24h = Date.now() - lastCustomerAt <= 24 * 60 * 60 * 1000;
      if (!within24h) {
        return {
          allowed: false,
          code: "WHATSAPP_24H_WINDOW_CLOSED",
          reason: "Blocked: 24-hour WhatsApp customer reply window is closed; approved template required.",
        };
      }
    } else if (params.nodeType === "WHATSAPP_SEND_TEMPLATE") {
      const templateId =
        typeof params.config.templateId === "string" ? params.config.templateId : null;
      const purpose =
        typeof params.config.templatePurpose === "string" ? params.config.templatePurpose : null;
      const tpl = templateId
        ? await tx.whatsAppTemplate.findFirst({
            where: { id: templateId, companyId: params.companyId },
          })
        : await tx.whatsAppTemplate.findFirst({
            where: {
              companyId: params.companyId,
              status: "APPROVED",
              ...(purpose ? { purpose: purpose as never } : {}),
            },
            orderBy: { updatedAt: "desc" },
          });
      if (!tpl) {
        return {
          allowed: false,
          code: "WHATSAPP_TEMPLATE_NOT_FOUND",
          reason: "Blocked: no matching approved WhatsApp template exists for tenant.",
        };
      }
      if (tpl.status !== "APPROVED") {
        return {
          allowed: false,
          code: "WHATSAPP_TEMPLATE_NOT_APPROVED",
          reason: `Blocked: WhatsApp template '${tpl.name}' is ${tpl.status}, not APPROVED.`,
        };
      }
      return { allowed: true, metadata: { templateId: tpl.id, template: tpl } };
    }
    return { allowed: true };
  }

  if (params.channel === "EMAIL") {
    if (!lead.emailOptIn) {
      return {
        allowed: false,
        code: "EMAIL_UNSUBSCRIBED",
        reason: "Blocked: lead.emailOptIn is false (unsubscribed).",
      };
    }
    if (!lead.email) {
      return {
        allowed: false,
        code: "MISSING_EMAIL",
        reason: "Blocked: lead has no email address.",
      };
    }
    const normalizedEmail = lead.email.trim().toLowerCase();
    const suppressed = await tx.emailSuppression.findUnique({
      where: {
        companyId_email: { companyId: params.companyId, email: normalizedEmail },
      },
    });
    if (suppressed) {
      return {
        allowed: false,
        code: "EMAIL_SUPPRESSED",
        reason: `Blocked: recipient is on tenant email suppression list (${suppressed.reason}).`,
      };
    }

    if (params.nodeType === "EMAIL_SEND_TEMPLATE") {
      const templateId =
        typeof params.config.templateId === "string" ? params.config.templateId : null;
      const purpose =
        typeof params.config.templatePurpose === "string" ? params.config.templatePurpose : null;
      const tpl = templateId
        ? await tx.emailTemplate.findFirst({
            where: { id: templateId, companyId: params.companyId },
          })
        : await tx.emailTemplate.findFirst({
            where: {
              companyId: params.companyId,
              status: "APPROVED",
              ...(purpose ? { purpose: purpose as never } : {}),
            },
            orderBy: { updatedAt: "desc" },
          });
      if (!tpl) {
        return {
          allowed: false,
          code: "EMAIL_TEMPLATE_NOT_FOUND",
          reason: "Blocked: no approved email template found for tenant.",
        };
      }
      if (tpl.status !== "APPROVED") {
        return {
          allowed: false,
          code: "EMAIL_TEMPLATE_NOT_APPROVED",
          reason: `Blocked: Email template '${tpl.name}' is ${tpl.status}, not APPROVED.`,
        };
      }
      return { allowed: true, metadata: { templateId: tpl.id, template: tpl } };
    }
    return { allowed: true };
  }

  // VOICE compliance gates (Stage 6 mandatory safeguards)
  const emergency = await getPlatformVoiceControl();
  if (emergency.outboundCallingDisabled || emergency.allVoiceCallingDisabled) {
    return {
      allowed: false,
      code: "VOICE_EMERGENCY_DISABLED",
      reason: `Blocked by platform emergency voice disable switch${emergency.reason ? `: ${emergency.reason}` : "."}`,
    };
  }

  if (!lead.phone) {
    return {
      allowed: false,
      code: "MISSING_PHONE",
      reason: "Blocked: lead has no phone number for AI Voice call.",
    };
  }

  const [company, agentCfg, integ] = await Promise.all([
    tx.company.findUnique({
      where: { id: params.companyId },
      select: { timezone: true, name: true },
    }),
    tx.voiceAgentConfig.findUnique({ where: { companyId: params.companyId } }),
    tx.integration.findUnique({
      where: { companyId_channel: { companyId: params.companyId, channel: "VOICE" } },
    }),
  ]);

  const provider = overrides?.voice ?? createVoiceProvider(integ);
  if (!provider.isEnabled) {
    return {
      allowed: false,
      code: "PROVIDER_DISABLED_UNVERIFIED",
      reason: `Blocked: ${provider.mode} voice provider is disabled; SIMULATED is the only enabled voice provider.`,
    };
  }

  const { canonical, candidates } = buildVoicePhoneCandidates(lead.phone);
  const [tenantOptOut, globalDnd] = await Promise.all([
    tx.voiceOptOut.findFirst({
      where: { companyId: params.companyId, phone: { in: candidates } },
    }),
    prisma.globalVoiceDnd.findFirst({
      where: { phone: { in: candidates } },
      select: { id: true, reason: true },
    }),
  ]);
  if (tenantOptOut || globalDnd) {
    return {
      allowed: false,
      code: "VOICE_DND_BLOCKED",
      reason: globalDnd
        ? `Blocked by Global Do Not Call registry (${globalDnd.reason}).`
        : `Blocked by tenant voice DND/opt-out (${tenantOptOut?.reason}).`,
    };
  }

  if (!lead.voiceOptIn || !lead.voiceConsentEvidence) {
    return {
      allowed: false,
      code: "VOICE_CONSENT_REQUIRED",
      reason: "Blocked: lead.voiceOptIn is false or lacks recorded consent evidence.",
    };
  }

  const timezone = company?.timezone ?? "Asia/Kolkata";
  const schedule = (agentCfg?.callingScheduleJson ??
    agentCfg?.workingHoursJson ?? {
      enabled: true,
      startHour: 9,
      endHour: 19,
      weekdays: [1, 2, 3, 4, 5, 6],
    }) as Partial<WorkingHoursSchedule>;

  if (!isWithinTenantSchedule(timezone, schedule)) {
    return {
      allowed: false,
      code: "OUTSIDE_WORKING_HOURS",
      reason: `Blocked: outside tenant voice calling hours (${timezone}).`,
    };
  }

  const cooldownMinutes = agentCfg?.outboundCooldownMinutes ?? 180;
  const cooldownSince = new Date(Date.now() - cooldownMinutes * 60 * 1000);
  const recentCall = await tx.voiceCallLog.findFirst({
    where: {
      companyId: params.companyId,
      direction: "OUTBOUND",
      OR: [{ leadId: lead.id }, { toNumber: { in: candidates } }],
      AND: [
        {
          OR: [
            { status: { in: ["INITIATED", "IN_PROGRESS"] } },
            { createdAt: { gte: cooldownSince } },
          ],
        },
      ],
    },
    select: { id: true },
  });
  if (recentCall) {
    return {
      allowed: false,
      code: "DUPLICATE_CALL_BLOCKED",
      reason: "Blocked: duplicate outbound voice call inside cooldown window.",
    };
  }

  const dailyLimit = agentCfg?.dailyCallLimit ?? 50;
  const startOfToday = getStartOfTenantDayUtc(timezone);
  const todaysCalls = await tx.voiceCallLog.count({
    where: {
      companyId: params.companyId,
      direction: "OUTBOUND",
      createdAt: { gte: startOfToday },
    },
  });
  if (todaysCalls >= dailyLimit) {
    return {
      allowed: false,
      code: "VOICE_DAILY_LIMIT_REACHED",
      reason: `Blocked: tenant daily voice call limit (${dailyLimit}) reached.`,
    };
  }

  return {
    allowed: true,
    metadata: {
      canonicalPhone: canonical,
      fromNumber: (integ?.configJson as VoiceProviderConfigJson | null)?.callerIdNumber ?? null,
    },
  };
}

/**
 * Two-phase external side-effect dispatch:
 * 1) Persists INTENT_RECORDED in workflow_action_dispatches before calling provider.
 * 2) Passes stable idempotencyKey to provider adapter.
 * 3) Marks UNKNOWN_RECONCILE on ambiguous/uncertain failures and blocks blind resends.
 */
export async function executeSideEffectWithIntentLedger<
  TResult extends { ok: boolean; uncertain?: boolean; providerId?: string; errorMessage?: string },
>(params: {
  companyId: string;
  runId: string;
  stepLogId: string;
  nodeId: string;
  channel: CommunicationChannel;
  actionType: string;
  providerMode: string;
  providerIdempotencyKey: string;
  requestPayload: Record<string, unknown>;
  invokeProvider: () => Promise<TResult>;
}): Promise<{
  status: "SENT" | "FAILED" | "UNKNOWN_RECONCILE";
  dispatchId: string;
  replayed: boolean;
  result: TResult;
}> {
  const prePhase = await runInTenantTransaction(params.companyId, false, async (tx) => {
    const existing = await tx.workflowActionDispatch.findUnique({
      where: {
        companyId_providerIdempotencyKey: {
          companyId: params.companyId,
          providerIdempotencyKey: params.providerIdempotencyKey,
        },
      },
    });

    if (existing) {
      if (existing.dispatchStatus === "UNKNOWN_RECONCILE") {
        return {
          shortCircuit: {
            status: "UNKNOWN_RECONCILE" as const,
            dispatchId: existing.id,
            replayed: true,
            result: {
              ok: false,
              uncertain: true,
              errorMessage:
                "Delivery status is uncertain (UNKNOWN_RECONCILE). Reconciliation is required before resending.",
            } as TResult,
          },
          dispatchId: existing.id,
        };
      }
      if (existing.dispatchStatus === "SENT") {
        return {
          shortCircuit: {
            status: "SENT" as const,
            dispatchId: existing.id,
            replayed: true,
            result: {
              ok: true,
              providerId: existing.providerExternalId ?? undefined,
              ...(existing.responsePayloadJson as Record<string, unknown>),
            } as TResult,
          },
          dispatchId: existing.id,
        };
      }
      if (existing.dispatchStatus === "DISPATCHING") {
        await tx.workflowActionDispatch.update({
          where: { id: existing.id },
          data: {
            dispatchStatus: "UNKNOWN_RECONCILE",
            errorMessage: "Worker interrupted during DISPATCHING; reconciliation required before retry.",
          },
        });
        return {
          shortCircuit: {
            status: "UNKNOWN_RECONCILE" as const,
            dispatchId: existing.id,
            replayed: true,
            result: {
              ok: false,
              uncertain: true,
              errorMessage: "Previous dispatch was interrupted mid-flight; marked UNKNOWN_RECONCILE.",
            } as TResult,
          },
          dispatchId: existing.id,
        };
      }
    }

    const row = existing
      ? await tx.workflowActionDispatch.update({
          where: { id: existing.id },
          data: {
            stepLogId: params.stepLogId,
            dispatchStatus: "DISPATCHING",
            requestPayloadJson: params.requestPayload as Prisma.InputJsonValue,
            errorMessage: null,
          },
        })
      : await tx.workflowActionDispatch.create({
          data: {
            companyId: params.companyId,
            runId: params.runId,
            stepLogId: params.stepLogId,
            nodeId: params.nodeId,
            channel: params.channel,
            actionType: params.actionType,
            providerMode: params.providerMode,
            providerIdempotencyKey: params.providerIdempotencyKey,
            dispatchStatus: "DISPATCHING",
            requestPayloadJson: params.requestPayload as Prisma.InputJsonValue,
          },
        });

    return { shortCircuit: null, dispatchId: row.id };
  });

  if (prePhase.shortCircuit) {
    return prePhase.shortCircuit;
  }

  let callResult: TResult;
  try {
    callResult = await params.invokeProvider();
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Ambiguous provider transport error";
    await runInTenantTransaction(params.companyId, false, async (tx) => {
      await tx.workflowActionDispatch.update({
        where: { id: prePhase.dispatchId },
        data: {
          dispatchStatus: "UNKNOWN_RECONCILE",
          errorMessage: msg,
          responsePayloadJson: { uncertainException: msg },
        },
      });
    });
    return {
      status: "UNKNOWN_RECONCILE",
      dispatchId: prePhase.dispatchId,
      replayed: false,
      result: { ok: false, uncertain: true, errorMessage: msg } as TResult,
    };
  }

  if (callResult.uncertain) {
    await runInTenantTransaction(params.companyId, false, async (tx) => {
      await tx.workflowActionDispatch.update({
        where: { id: prePhase.dispatchId },
        data: {
          dispatchStatus: "UNKNOWN_RECONCILE",
          providerExternalId: callResult.providerId ?? null,
          responsePayloadJson: callResult as unknown as Prisma.InputJsonValue,
          errorMessage: callResult.errorMessage ?? "Uncertain provider delivery state.",
        },
      });
    });
    return {
      status: "UNKNOWN_RECONCILE",
      dispatchId: prePhase.dispatchId,
      replayed: false,
      result: callResult,
    };
  }

  if (callResult.ok) {
    await runInTenantTransaction(params.companyId, false, async (tx) => {
      await tx.workflowActionDispatch.update({
        where: { id: prePhase.dispatchId },
        data: {
          dispatchStatus: "SENT",
          providerExternalId: callResult.providerId ?? null,
          responsePayloadJson: callResult as unknown as Prisma.InputJsonValue,
        },
      });
    });
    return {
      status: "SENT",
      dispatchId: prePhase.dispatchId,
      replayed: false,
      result: callResult,
    };
  }

  await runInTenantTransaction(params.companyId, false, async (tx) => {
    await tx.workflowActionDispatch.update({
      where: { id: prePhase.dispatchId },
      data: {
        dispatchStatus: "FAILED",
        responsePayloadJson: callResult as unknown as Prisma.InputJsonValue,
        errorMessage: callResult.errorMessage ?? "Provider returned explicit failure.",
      },
    });
  });
  return {
    status: "FAILED",
    dispatchId: prePhase.dispatchId,
    replayed: false,
    result: callResult,
  };
}

/**
 * Isolated Dry-Run execution engine.
 * Strictly forbids external provider calls, approval side effects, and CRM mutations.
 */
export async function executeWorkflowDryRun(params: {
  companyId: string;
  actorUserId: string;
  workflowId: string;
  workflowVersionId: string;
  triggerType: string;
  nodes: WorkflowNodeInput[];
  edges: WorkflowEdgeInput[];
  leadId?: string | null;
  simulatedSignals?: {
    customerResponded?: boolean;
    voiceAnswered?: boolean;
    voiceQualified?: boolean;
  };
  persistPreviewRun?: boolean;
  ipAddress?: string | null;
}): Promise<{
  runId: string | null;
  traces: DryRunStepTrace[];
  finalStatus: "COMPLETED";
}> {
  const nodeMap = new Map(params.nodes.map((n) => [n.id, n]));
  const triggerNode = params.nodes.find((n) => n.type === "TRIGGER");
  if (!triggerNode) {
    throw new ServiceError("INVALID_WORKFLOW_GRAPH", "Workflow has no TRIGGER node.", 400);
  }

  const contextData = await runInTenantTransaction(params.companyId, false, async (tx) => {
    const leadRow = params.leadId
      ? await tx.lead.findFirst({
          where: { id: params.leadId, companyId: params.companyId, archivedAt: null },
        })
      : await tx.lead.findFirst({
          where: { companyId: params.companyId, archivedAt: null },
          orderBy: { createdAt: "desc" },
        });
    const lead = toLeadSnapshot(leadRow);
    const matchingProperties = await findMatchingAvailableProperties(tx, params.companyId, lead, 3);

    const traces: DryRunStepTrace[] = [];
    let currentNode: WorkflowNodeInput | undefined = triggerNode;
    let steps = 0;
    const maxSteps = 40;

    while (currentNode && steps < maxSteps) {
      steps++;
      let nextHandle = "default";

      if (currentNode.type === "TRIGGER") {
        traces.push({
          nodeId: currentNode.id,
          nodeType: currentNode.type,
          nodeLabel: currentNode.label,
          status: "SUCCEEDED",
          simulatedOutput: {
            mode: "SIMULATED_DRY_RUN",
            triggerType: params.triggerType,
            leadId: lead?.id ?? null,
          },
        });
      } else if (currentNode.type === "CONDITION") {
        const evalCtx: WorkflowEvaluationContext = {
          lead,
          engagement: {
            customerResponded: Boolean(params.simulatedSignals?.customerResponded),
            voiceAnswered: params.simulatedSignals?.voiceAnswered ?? true,
            voiceQualified: params.simulatedSignals?.voiceQualified ?? true,
          },
          matchingAvailableCount: matchingProperties.length,
        };
        const res = evaluateConditionNodeConfig(evalCtx, currentNode.config);
        nextHandle = res.passed ? "true" : "false";
        traces.push({
          nodeId: currentNode.id,
          nodeType: currentNode.type,
          nodeLabel: currentNode.label,
          status: "SUCCEEDED",
          simulatedOutput: {
            mode: "SIMULATED_DRY_RUN",
            branchTaken: nextHandle,
            ruleDetails: res.details,
          },
        });
      } else if (currentNode.type === "DELAY") {
        traces.push({
          nodeId: currentNode.id,
          nodeType: currentNode.type,
          nodeLabel: currentNode.label,
          status: "WOULD_WAIT",
          simulatedOutput: {
            mode: "SIMULATED_DRY_RUN",
            fastForwardedMinutes: Number(currentNode.config.delayMinutes ?? currentNode.config.minutes ?? 15),
          },
        });
      } else if (currentNode.type === "WAIT_FOR_RESPONSE") {
        const responded = Boolean(params.simulatedSignals?.customerResponded);
        nextHandle = responded ? "responded" : "timed_out";
        traces.push({
          nodeId: currentNode.id,
          nodeType: currentNode.type,
          nodeLabel: currentNode.label,
          status: "WOULD_WAIT",
          simulatedOutput: {
            mode: "SIMULATED_DRY_RUN",
            simulatedBranch: nextHandle,
            timeoutMinutes: Number(currentNode.config.timeoutMinutes ?? 60),
          },
        });
      } else if (
        currentNode.type === "WHATSAPP_SEND_MESSAGE" ||
        currentNode.type === "WHATSAPP_SEND_TEMPLATE" ||
        currentNode.type === "EMAIL_SEND_TEMPLATE" ||
        currentNode.type === "EMAIL_DRAFT_OR_SEND" ||
        currentNode.type === "VOICE_START_OUTBOUND_CALL"
      ) {
        const channel: CommunicationChannel = currentNode.type.startsWith("WHATSAPP")
          ? "WHATSAPP"
          : currentNode.type.startsWith("EMAIL")
            ? "EMAIL"
            : "VOICE";

        const compliance = lead
          ? await revalidateChannelCompliance(tx, {
              companyId: params.companyId,
              leadId: lead.id,
              channel,
              nodeType: currentNode.type,
              config: currentNode.config,
            })
          : { allowed: true };

        const requiresApproval = Boolean(currentNode.config.requireHumanApproval);

        if (!compliance.allowed) {
          traces.push({
            nodeId: currentNode.id,
            nodeType: currentNode.type,
            nodeLabel: currentNode.label,
            status: "SKIPPED_COMPLIANCE",
            complianceReason: compliance.reason,
            simulatedOutput: {
              mode: "SIMULATED_DRY_RUN",
              channel,
              externalCallExecuted: false,
              complianceCode: compliance.code,
            },
          });
        } else if (requiresApproval) {
          traces.push({
            nodeId: currentNode.id,
            nodeType: currentNode.type,
            nodeLabel: currentNode.label,
            status: "WOULD_REQUIRE_APPROVAL",
            simulatedOutput: {
              mode: "SIMULATED_DRY_RUN",
              channel,
              externalCallExecuted: false,
              approvalExpiryHours: Number(currentNode.config.approvalExpiryHours ?? 48),
            },
          });
        } else {
          traces.push({
            nodeId: currentNode.id,
            nodeType: currentNode.type,
            nodeLabel: currentNode.label,
            status: "SUCCEEDED",
            simulatedOutput: {
              mode: "SIMULATED_DRY_RUN",
              channel,
              externalCallExecuted: false,
              renderedPreview: renderWorkflowText(
                String(currentNode.config.bodyText ?? currentNode.config.text ?? currentNode.label),
                lead,
                matchingProperties
              ),
            },
          });
        }
      } else if (currentNode.type === "AI_SCORE_LEAD") {
        traces.push({
          nodeId: currentNode.id,
          nodeType: currentNode.type,
          nodeLabel: currentNode.label,
          status: "SUCCEEDED",
          simulatedOutput: {
            mode: "SIMULATED_DRY_RUN",
            scoringEngine: "DETERMINISTIC_V1",
            crmMutationSkipped: true,
            externalCallExecuted: false,
            leadId: lead?.id ?? null,
          },
        });
      } else if (currentNode.type === "AI_RUN_AGENT") {
        const channel: CommunicationChannel =
          currentNode.config.channel === "EMAIL" || currentNode.config.channel === "VOICE"
            ? (currentNode.config.channel as CommunicationChannel)
            : "WHATSAPP";
        const sendReply = Boolean(currentNode.config.sendReply);
        const compliance =
          sendReply && lead
            ? await revalidateChannelCompliance(tx, {
                companyId: params.companyId,
                leadId: lead.id,
                channel,
                nodeType:
                  channel === "EMAIL"
                    ? "EMAIL_DRAFT_OR_SEND"
                    : channel === "VOICE"
                      ? "VOICE_START_OUTBOUND_CALL"
                      : "WHATSAPP_SEND_MESSAGE",
                config: currentNode.config,
              })
            : { allowed: true };

        const requiresApproval = Boolean(currentNode.config.requireHumanApproval ?? true);
        if (sendReply && !compliance.allowed) {
          traces.push({
            nodeId: currentNode.id,
            nodeType: currentNode.type,
            nodeLabel: currentNode.label,
            status: "SKIPPED_COMPLIANCE",
            complianceReason: compliance.reason,
            simulatedOutput: {
              mode: "SIMULATED_DRY_RUN",
              channel,
              externalCallExecuted: false,
              complianceCode: compliance.code,
            },
          });
        } else if (requiresApproval) {
          traces.push({
            nodeId: currentNode.id,
            nodeType: currentNode.type,
            nodeLabel: currentNode.label,
            status: "WOULD_REQUIRE_APPROVAL",
            simulatedOutput: {
              mode: "SIMULATED_DRY_RUN",
              agentType: String(currentNode.config.agentType ?? "CUSTOMER_CONVERSATION"),
              channel,
              externalCallExecuted: false,
              approvalExpiryHours: Number(currentNode.config.approvalExpiryHours ?? 48),
            },
          });
        } else {
          traces.push({
            nodeId: currentNode.id,
            nodeType: currentNode.type,
            nodeLabel: currentNode.label,
            status: "SUCCEEDED",
            simulatedOutput: {
              mode: "SIMULATED_DRY_RUN",
              agentType: String(currentNode.config.agentType ?? "CUSTOMER_CONVERSATION"),
              channel,
              externalCallExecuted: false,
            },
          });
        }
      } else {
        traces.push({
          nodeId: currentNode.id,
          nodeType: currentNode.type,
          nodeLabel: currentNode.label,
          status: "SUCCEEDED",
          simulatedOutput: {
            mode: "SIMULATED_DRY_RUN",
            crmMutationSkipped: true,
            matchedPropertiesCount: matchingProperties.length,
            config: currentNode.config,
          },
        });
      }

      const outgoing = params.edges.filter((e) => e.source === currentNode!.id);
      const chosenEdge =
        outgoing.find((e) => e.sourceHandle === nextHandle) ??
        (nextHandle === "default" ? outgoing[0] : undefined);
      currentNode = chosenEdge ? nodeMap.get(chosenEdge.target) : undefined;
    }

    let persistedRunId: string | null = null;
    if (params.persistPreviewRun) {
      const dryRun = await tx.workflowRun.create({
        data: {
          companyId: params.companyId,
          workflowId: params.workflowId,
          workflowVersionId: params.workflowVersionId,
          leadId: lead?.id ?? null,
          status: "COMPLETED",
          isDryRun: true,
          stepsExecuted: traces.length,
          contextJson: { mode: "SIMULATED_DRY_RUN", traces: traces.length },
          startedAt: new Date(),
          completedAt: new Date(),
        },
        select: { id: true },
      });
      persistedRunId = dryRun.id;

      for (let i = 0; i < traces.length; i++) {
        const t = traces[i];
        await tx.workflowStepLog.create({
          data: {
            companyId: params.companyId,
            runId: dryRun.id,
            nodeId: t.nodeId,
            nodeType: t.nodeType,
            nodeLabel: t.nodeLabel,
            stepIdempotencyKey: `${dryRun.id}:${t.nodeId}:dry_${i}`,
            status:
              t.status === "SKIPPED_COMPLIANCE"
                ? "SKIPPED_COMPLIANCE"
                : t.status === "WOULD_REQUIRE_APPROVAL"
                  ? "WAITING_APPROVAL"
                  : "SUCCEEDED",
            complianceReason: t.complianceReason ?? null,
            outputJson: t.simulatedOutput as Prisma.InputJsonValue,
          },
        });
      }
    }

    await writeAuditLog(
      {
        companyId: params.companyId,
        actorUserId: params.actorUserId,
        action: "workflow.dry_run_executed",
        resourceType: "workflow",
        resourceId: params.workflowId,
        metadata: {
          leadId: lead?.id ?? null,
          stepCount: traces.length,
          persistedRunId,
        },
        ipAddress: params.ipAddress,
      },
      tx
    );

    return { runId: persistedRunId, traces, finalStatus: "COMPLETED" as const };
  });

  return contextData;
}

/**
 * Executes a single live step within a locked workflow run, honoring:
 * - Per-step idempotency key (prevents double-execution on crash recovery)
 * - Human approval gates with configurable expiration
 * - Execution-time compliance revalidation
 * - Two-phase external side-effect ledger + UNKNOWN_RECONCILE protection
 */
export async function executeLiveWorkflowStep(params: {
  companyId: string;
  runId: string;
  workflowVersionId: string;
  node: WorkflowNodeInput;
  cycleIndex: number;
  retryGeneration?: number;
  actorUserId?: string | null;
  bypassApprovalGateOnce?: boolean;
  overrides?: ProviderOverrides;
}): Promise<{
  outcome:
    | "ADVANCE"
    | "WAIT"
    | "WAIT_FOR_RESPONSE"
    | "WAIT_APPROVAL"
    | "NEEDS_RECONCILIATION"
    | "SKIPPED_COMPLIANCE"
    | "FAILED";
  nextHandle: string;
  nextRunAt?: Date;
  repeatCurrentNode?: boolean;
  waitEventType?: string;
  waitChannel?: CommunicationChannel;
  waitLeadId?: string | null;
  waitConversationId?: string | null;
  waitCorrelationKey?: string | null;
  errorMessage?: string;
}> {
  const retryGen = params.retryGeneration ?? 0;
  const stepKey = `${params.runId}:${params.node.id}:c${params.cycleIndex}:r${retryGen}`;
  const startMs = Date.now();

  // Check per-step idempotency first
  const priorStep = await prisma.workflowStepLog.findUnique({
    where: {
      runId_stepIdempotencyKey: {
        runId: params.runId,
        stepIdempotencyKey: stepKey,
      },
    },
  });

  if (priorStep) {
    if (priorStep.status === "SUCCEEDED") {
      const out = (priorStep.outputJson ?? {}) as Record<string, unknown>;
      return {
        outcome: "ADVANCE",
        nextHandle: typeof out.nextHandle === "string" ? out.nextHandle : "default",
      };
    }
    if (priorStep.status === "UNKNOWN_RECONCILE") {
      return {
        outcome: "NEEDS_RECONCILIATION",
        nextHandle: "default",
        errorMessage: priorStep.errorMessage ?? "Dispatch requires reconciliation.",
      };
    }
    if (priorStep.status === "WAITING_APPROVAL" && !params.bypassApprovalGateOnce) {
      return { outcome: "WAIT_APPROVAL", nextHandle: "default" };
    }
  }

  const run = await prisma.workflowRun.findUnique({
    where: { id: params.runId },
    include: {
      lead: true,
      triggerEvent: true,
    },
  });
  if (!run || run.companyId !== params.companyId) {
    throw new ServiceError("WORKFLOW_RUN_NOT_FOUND", "Workflow run not found.", 404);
  }
  const leadSnap = toLeadSnapshot(run.lead);

  let currentStepId: string | null = priorStep?.id ?? null;

  const upsertStep = async (
    status: WorkflowStepStatus,
    extra: {
      input?: Record<string, unknown>;
      output?: Record<string, unknown>;
      complianceReason?: string | null;
      errorMessage?: string | null;
    } = {}
  ) => {
    const durationMs = Date.now() - startMs;
    if (currentStepId) {
      return prisma.workflowStepLog.update({
        where: { id: currentStepId },
        data: {
          status,
          attempt: { increment: 1 },
          outputJson: (extra.output ?? {}) as Prisma.InputJsonValue,
          complianceReason: extra.complianceReason ?? null,
          errorMessage: extra.errorMessage ?? null,
          durationMs,
        },
      });
    }
    const created = await prisma.workflowStepLog.create({
      data: {
        companyId: params.companyId,
        runId: params.runId,
        nodeId: params.node.id,
        nodeType: params.node.type,
        nodeLabel: params.node.label,
        stepIdempotencyKey: stepKey,
        status,
        inputJson: (extra.input ?? params.node.config ?? {}) as Prisma.InputJsonValue,
        outputJson: (extra.output ?? {}) as Prisma.InputJsonValue,
        complianceReason: extra.complianceReason ?? null,
        errorMessage: extra.errorMessage ?? null,
        durationMs,
      },
    });
    currentStepId = created.id;
    return created;
  };

  if (params.node.type === "TRIGGER") {
    await upsertStep("SUCCEEDED", { output: { nextHandle: "default" } });
    return { outcome: "ADVANCE", nextHandle: "default" };
  }

  if (params.node.type === "CAMPAIGN_APPROVAL") {
    const triggerEvent = run.triggerEvent;
    if (
      !triggerEvent ||
      triggerEvent.aggregateType !== "campaign" ||
      triggerEvent.eventType !== "campaign.approval_requested"
    ) {
      const message = "Campaign approval nodes require a campaign.approval_requested workflow event.";
      await upsertStep("FAILED", { errorMessage: message });
      return { outcome: "FAILED", nextHandle: "default", errorMessage: message };
    }

    const campaignId = triggerEvent.aggregateId;
    if (params.bypassApprovalGateOnce) {
      await runInTenantTransaction(params.companyId, false, async (tx) => {
        const approval = await tx.workflowApproval.findFirst({
          where: {
            companyId: params.companyId,
            runId: run.id,
            nodeId: params.node.id,
            status: "APPROVED",
          },
          select: { id: true, decidedByUserId: true, decisionNotes: true },
        });
        if (!approval) {
          throw new ServiceError(
            "CAMPAIGN_APPROVAL_NOT_GRANTED",
            "Stage 7 approval is required before this campaign can proceed.",
            409
          );
        }

        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id::text AS id
          FROM campaigns
          WHERE id = ${campaignId}::uuid
            AND company_id = ${params.companyId}::uuid
          FOR UPDATE
        `;
        const campaign = await tx.campaign.findFirst({
          where: { id: campaignId, companyId: params.companyId },
          select: { id: true, name: true, status: true },
        });
        if (!campaign || campaign.status !== "PENDING_APPROVAL") {
          throw new ServiceError(
            "CAMPAIGN_NOT_PENDING_APPROVAL",
            "Campaign is no longer awaiting Stage 7 approval.",
            409
          );
        }

        const linkedCampaignApproval = await tx.campaignApproval.updateMany({
          where: {
            companyId: params.companyId,
            campaignId,
            workflowApprovalId: approval.id,
          },
          data: {
            status: "APPROVED",
            decidedByUserId: approval.decidedByUserId,
            decidedAt: new Date(),
            decisionNotes: approval.decisionNotes,
          },
        });
        if (linkedCampaignApproval.count !== 1) {
          throw new ServiceError(
            "CAMPAIGN_APPROVAL_LINK_MISSING",
            "The Stage 7 approval is not linked to this campaign.",
            409
          );
        }
        await tx.campaign.update({
          where: { id: campaignId },
          data: {
            status: "APPROVED",
            updatedByUserId: approval.decidedByUserId,
          },
        });
        await tx.campaignExecutionHistory.create({
          data: {
            companyId: params.companyId,
            campaignId,
            actorUserId: approval.decidedByUserId,
            fromStatus: "PENDING_APPROVAL",
            toStatus: "APPROVED",
            eventType: "WORKFLOW_APPROVED",
            workflowRunId: run.id,
            notes: approval.decisionNotes,
          },
        });
      });

      await upsertStep("SUCCEEDED", {
        output: { nextHandle: "default", campaignId, mode: "STAGE7_APPROVED" },
      });
      return { outcome: "ADVANCE", nextHandle: "default" };
    }

    const expiresAt = new Date(
      Date.now() +
        Math.max(1, Math.min(336, Number(params.node.config.approvalExpiryHours ?? 72))) *
          60 *
          60 *
          1000
    );
    const stepLog = await upsertStep("WAITING_APPROVAL", {
      output: { expiresAt: expiresAt.toISOString(), campaignId },
    });

    await runInTenantTransaction(params.companyId, false, async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id::text AS id
        FROM campaigns
        WHERE id = ${campaignId}::uuid
          AND company_id = ${params.companyId}::uuid
        FOR UPDATE
      `;
      const campaign = await tx.campaign.findFirst({
        where: { id: campaignId, companyId: params.companyId },
        select: { id: true, name: true, status: true },
      });
      if (!campaign || campaign.status !== "PENDING_APPROVAL") {
        throw new ServiceError(
          "CAMPAIGN_NOT_PENDING_APPROVAL",
          "Campaign is no longer awaiting Stage 7 approval.",
          409
        );
      }

      const linkedApproval = await tx.campaignApproval.findFirst({
        where: {
          companyId: params.companyId,
          campaignId,
          status: "PENDING",
          workflowApprovalId: { not: null },
        },
        select: { id: true },
      });
      if (linkedApproval) {
        throw new ServiceError(
          "CAMPAIGN_APPROVAL_ALREADY_LINKED",
          "A pending Stage 7 approval already exists for this campaign.",
          409
        );
      }

      const workflowApproval = await tx.workflowApproval.create({
        data: {
          companyId: params.companyId,
          runId: run.id,
          stepLogId: stepLog.id,
          workflowVersionId: params.workflowVersionId,
          nodeId: params.node.id,
          actionType: "CAMPAIGN_APPROVAL",
          status: "PENDING",
          draftedPayloadJson: { campaignId, mode: "SIMULATED" },
          complianceSnapshotJson: { mode: "SIMULATED" },
          expiresAt,
        },
        select: { id: true },
      });
      await createRoleNotifications(tx, {
        companyId: params.companyId,
        roles: ["COMPANY_OWNER", "COMPANY_ADMIN", "SALES_MANAGER"],
        type: "WORKFLOW",
        title: "Campaign approval required",
        body: `${campaign.name} requires Stage 7 approval.`,
        href: "/console/workflows",
        dedupeKey: `workflow-approval:${workflowApproval.id}`,
      });
      const pendingCampaignApproval = await tx.campaignApproval.findFirst({
        where: { companyId: params.companyId, campaignId, status: "PENDING" },
        select: { id: true },
      });
      if (pendingCampaignApproval) {
        await tx.campaignApproval.update({
          where: { id: pendingCampaignApproval.id },
          data: {
            workflowApprovalId: workflowApproval.id,
            requestedByUserId:
              typeof triggerEvent.payloadJson === "object" &&
              triggerEvent.payloadJson !== null &&
              "requestedByUserId" in triggerEvent.payloadJson &&
              typeof triggerEvent.payloadJson.requestedByUserId === "string"
                ? triggerEvent.payloadJson.requestedByUserId
                : null,
            expiresAt,
          },
        });
      } else {
        await tx.campaignApproval.create({
          data: {
            companyId: params.companyId,
            campaignId,
            workflowApprovalId: workflowApproval.id,
            status: "PENDING",
            requestedByUserId:
              typeof triggerEvent.payloadJson === "object" &&
              triggerEvent.payloadJson !== null &&
              "requestedByUserId" in triggerEvent.payloadJson &&
              typeof triggerEvent.payloadJson.requestedByUserId === "string"
                ? triggerEvent.payloadJson.requestedByUserId
                : null,
            expiresAt,
          },
        });
      }
    });

    return { outcome: "WAIT_APPROVAL", nextHandle: "default", nextRunAt: expiresAt };
  }

  if (params.node.type === "CAMPAIGN_SCHEDULE") {
    const triggerEvent = run.triggerEvent;
    if (
      !triggerEvent ||
      triggerEvent.aggregateType !== "campaign" ||
      triggerEvent.eventType !== "campaign.approval_requested"
    ) {
      const message = "Campaign scheduling requires a campaign.approval_requested workflow event.";
      await upsertStep("FAILED", { errorMessage: message });
      return { outcome: "FAILED", nextHandle: "default", errorMessage: message };
    }
    const campaignId = triggerEvent.aggregateId;
    const { scheduledAt, paused } = await runInTenantTransaction(params.companyId, false, async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id::text AS id
        FROM campaigns
        WHERE id = ${campaignId}::uuid
          AND company_id = ${params.companyId}::uuid
        FOR UPDATE
      `;
      const campaign = await tx.campaign.findFirst({
        where: { id: campaignId, companyId: params.companyId },
        select: { status: true, scheduledAt: true },
      });
      if (!campaign || !["APPROVED", "SCHEDULED", "RUNNING", "PAUSED"].includes(campaign.status)) {
        throw new ServiceError(
          "CAMPAIGN_NOT_APPROVED",
          "Only an approved campaign can be scheduled by Stage 7.",
          409
        );
      }

      if (campaign.status === "PAUSED") {
        return { scheduledAt: new Date(Date.now() + 60_000), paused: true };
      }

      const runAt = campaign.scheduledAt ?? new Date();
      if (campaign.status !== "SCHEDULED") {
        await tx.campaign.update({
          where: { id: campaignId },
          data: {
            status: "SCHEDULED",
            scheduledAt: runAt,
            updatedByUserId: params.actorUserId ?? null,
          },
        });
        await tx.campaignExecutionHistory.create({
          data: {
            companyId: params.companyId,
            campaignId,
            actorUserId: params.actorUserId ?? null,
            fromStatus: "APPROVED",
            toStatus: "SCHEDULED",
            eventType: "WORKFLOW_SCHEDULED",
            workflowRunId: run.id,
            notes: "Scheduled by the Stage 7 workflow engine.",
          },
        });
      }
      return { scheduledAt: runAt, paused: false };
    });

    if (paused) {
      await upsertStep("WAITING", {
        output: { nextRunAt: scheduledAt.toISOString(), mode: "STAGE7_PAUSED" },
      });
      return {
        outcome: "WAIT",
        nextHandle: "default",
        nextRunAt: scheduledAt,
        repeatCurrentNode: true,
      };
    }

    if (scheduledAt.getTime() > Date.now()) {
      await upsertStep("WAITING", {
        output: { nextRunAt: scheduledAt.toISOString(), mode: "STAGE7_SCHEDULED" },
      });
      return {
        outcome: "WAIT",
        nextHandle: "default",
        nextRunAt: scheduledAt,
        repeatCurrentNode: true,
      };
    }
    await upsertStep("SUCCEEDED", {
      output: { nextHandle: "default", mode: "STAGE7_SCHEDULED" },
    });
    return { outcome: "ADVANCE", nextHandle: "default" };
  }

  if (params.node.type === "CAMPAIGN_EXECUTE_SIMULATED") {
    const triggerEvent = run.triggerEvent;
    if (
      !triggerEvent ||
      triggerEvent.aggregateType !== "campaign" ||
      triggerEvent.eventType !== "campaign.approval_requested"
    ) {
      const message = "Campaign execution requires a Stage 7 campaign workflow event.";
      await upsertStep("FAILED", { errorMessage: message });
      return { outcome: "FAILED", nextHandle: "default", errorMessage: message };
    }
    await upsertStep("RUNNING");
    try {
      const { executeCampaignBatchFromWorkflow } = await import(
        "@/server/services/campaign.service"
      );
      const result = await executeCampaignBatchFromWorkflow({
        companyId: params.companyId,
        campaignId: triggerEvent.aggregateId,
        workflowRunId: run.id,
        batchSize:
          typeof params.node.config.batchSize === "number"
            ? Math.max(1, Math.min(50, Math.floor(params.node.config.batchSize)))
            : 50,
      });
      await upsertStep("SUCCEEDED", {
        output: {
          nextHandle: "default",
          campaignId: triggerEvent.aggregateId,
          ...result.batchSummary,
        },
      });
      return { outcome: "ADVANCE", nextHandle: "default" };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Campaign execution failed in Stage 7.";
      await upsertStep("FAILED", { errorMessage: message });
      throw error;
    }
  }

  if (params.node.type === "DELAY") {
    const mins = Math.max(1, Number(params.node.config.delayMinutes ?? params.node.config.minutes ?? 15));
    const wakeAt = new Date(Date.now() + mins * 60 * 1000);
    await upsertStep("WAITING", { output: { wakeAt: wakeAt.toISOString(), delayMinutes: mins } });
    return { outcome: "WAIT", nextHandle: "default", nextRunAt: wakeAt };
  }

  if (params.node.type === "WAIT_FOR_RESPONSE") {
    const timeoutMinutes = Math.max(1, Number(params.node.config.timeoutMinutes ?? 60));
    const channelRaw = String(params.node.config.channel ?? "WHATSAPP").toUpperCase();
    const waitChannel: CommunicationChannel = channelRaw === "EMAIL" ? "EMAIL" : "WHATSAPP";
    const waitEventType =
      waitChannel === "EMAIL" ? "email.replied" : "whatsapp.message_received";
    const conv = run.leadId
      ? await prisma.conversation.findFirst({
          where: { companyId: params.companyId, leadId: run.leadId, channel: waitChannel },
          orderBy: { lastMessageAt: "desc" },
          select: { id: true, externalContact: true },
        })
      : null;

    const wakeAt = new Date(Date.now() + timeoutMinutes * 60 * 1000);
    await upsertStep("WAITING", {
      output: {
        waitEventType,
        waitChannel,
        conversationId: conv?.id ?? run.conversationId ?? null,
        timeoutAt: wakeAt.toISOString(),
      },
    });
    return {
      outcome: "WAIT_FOR_RESPONSE",
      nextHandle: "timed_out",
      nextRunAt: wakeAt,
      waitEventType,
      waitChannel,
      waitLeadId: run.leadId,
      waitConversationId: conv?.id ?? run.conversationId ?? null,
      waitCorrelationKey: conv?.externalContact ?? leadSnap?.phone ?? leadSnap?.email ?? null,
    };
  }

  if (params.node.type === "CONDITION") {
    const result = await runInTenantTransaction(params.companyId, false, async (tx) => {
      const matched = await findMatchingAvailableProperties(tx, params.companyId, leadSnap, 3);
      const ctxJson = (run.contextJson ?? {}) as Record<string, unknown>;
      const evalCtx: WorkflowEvaluationContext = {
        lead: leadSnap,
        engagement: {
          customerResponded: Boolean(ctxJson.customerResponded),
          voiceAnswered: Boolean(ctxJson.voiceAnswered),
          voiceQualified: Boolean(ctxJson.voiceQualified),
        },
        matchingAvailableCount: matched.length,
      };
      return evaluateConditionNodeConfig(evalCtx, params.node.config);
    });
    const nextHandle = result.passed ? "true" : "false";
    await upsertStep("SUCCEEDED", { output: { nextHandle, ruleDetails: result.details } });
    return { outcome: "ADVANCE", nextHandle };
  }

  // CRM actions
  if (
    params.node.type === "CRM_UPDATE_STATUS" ||
    params.node.type === "CRM_ASSIGN_SALES_REP" ||
    params.node.type === "CRM_CREATE_FOLLOW_UP" ||
    params.node.type === "CRM_ADD_NOTE" ||
    params.node.type === "CRM_RECOMMEND_PROPERTIES" ||
    params.node.type === "CRM_NOTIFY_USER"
  ) {
    const out = await runInTenantTransaction(params.companyId, false, async (tx) => {
      if (!run.leadId || !leadSnap) {
        return { skipped: "No lead attached to workflow run." };
      }
      if (params.node.type === "CRM_UPDATE_STATUS") {
        const configuredStatus = params.node.config.status ?? "INTERESTED";
        if (configuredStatus === "CONVERTED") {
          throw new ServiceError(
            "WORKFLOW_CONVERSION_REQUIRED",
            "Workflow status actions cannot convert a lead; use the customer conversion flow.",
            409
          );
        }
        if (
          typeof configuredStatus !== "string" ||
          !Object.values(LeadStatus).includes(configuredStatus as LeadStatus)
        ) {
          throw new ServiceError(
            "INVALID_WORKFLOW_LEAD_STATUS",
            "Workflow status action has an unsupported lead status.",
            400
          );
        }
        const nextStatus = configuredStatus as LeadStatus;
        const currentStatus = leadSnap.status as LeadStatus;
        if (!isValidLeadStatusTransition(currentStatus, nextStatus)) {
          throw new ServiceError(
            "INVALID_LEAD_STATUS_TRANSITION",
            `Workflow cannot move a lead from ${currentStatus} to ${nextStatus}.`,
            409
          );
        }
        if (currentStatus === nextStatus) return { status: nextStatus, unchanged: true };
        if (!run.lead) {
          throw new ServiceError("LEAD_NOT_FOUND", "Lead not found for workflow status action.", 404);
        }
        await tx.lead.update({
          where: { id: run.leadId },
          data: {
            status: nextStatus,
            ...buildLeadStatusTimestampPatch(nextStatus, run.lead),
          },
        });
        await tx.leadActivity.create({
          data: {
            companyId: params.companyId,
            leadId: run.leadId,
            actorUserId: params.actorUserId ?? null,
            activityType: "WORKFLOW_EXECUTED",
            summary: `Workflow updated lead status from ${currentStatus} to ${nextStatus}`,
          },
        });
        await writeAuditLog(
          {
            companyId: params.companyId,
            actorUserId: params.actorUserId ?? null,
            action: "lead.status_changed",
            resourceType: "lead",
            resourceId: run.leadId,
            metadata: { previousStatus: currentStatus, nextStatus, source: "workflow" },
          },
          tx
        );
        await emitAutomationEvent(tx, {
          companyId: params.companyId,
          eventType: "lead.status_changed",
          aggregateType: "lead",
          aggregateId: run.leadId,
          payload: { previousStatus: currentStatus, nextStatus, source: "workflow" },
          idempotencyKey: `workflow:${run.id}:${stepKey}:lead-status`,
        });
        return { status: nextStatus };
      }
      if (params.node.type === "CRM_ASSIGN_SALES_REP") {
        const explicitUserId =
          typeof params.node.config.userId === "string" ? params.node.config.userId : null;
        const assignee = explicitUserId
          ? await tx.user.findFirst({
              where: { id: explicitUserId, companyId: params.companyId, status: "ACTIVE" },
              select: { id: true, fullName: true },
            })
          : await tx.user.findFirst({
              where: {
                companyId: params.companyId,
                role: "SALES_REP",
                status: "ACTIVE",
              },
              orderBy: { createdAt: "asc" },
              select: { id: true, fullName: true },
            });
        if (!assignee) {
          return { skipped: "No active sales representative available for assignment." };
        }
        if (leadSnap.assignedToUserId === assignee.id) {
          return { assignedToUserId: assignee.id, unchanged: true };
        }
        await tx.lead.update({
          where: { id: run.leadId },
          data: { assignedToUserId: assignee.id },
        });
        await tx.leadActivity.create({
          data: {
            companyId: params.companyId,
            leadId: run.leadId,
            actorUserId: params.actorUserId ?? null,
            activityType: "WORKFLOW_EXECUTED",
            summary: `Workflow assigned lead to ${assignee.fullName}`,
          },
        });
        await writeAuditLog(
          {
            companyId: params.companyId,
            actorUserId: params.actorUserId ?? null,
            action: "lead.assigned",
            resourceType: "lead",
            resourceId: run.leadId,
            metadata: {
              previousAssigneeId: leadSnap.assignedToUserId,
              nextAssigneeId: assignee.id,
              source: "workflow",
            },
          },
          tx
        );
        await emitAutomationEvent(tx, {
          companyId: params.companyId,
          eventType: "lead.assigned",
          aggregateType: "lead",
          aggregateId: run.leadId,
          payload: { previousAssigneeId: leadSnap.assignedToUserId, nextAssigneeId: assignee.id },
          idempotencyKey: `workflow:${run.id}:${stepKey}:lead-assigned`,
        });
        return { assignedToUserId: assignee.id };
      }
      if (params.node.type === "CRM_CREATE_FOLLOW_UP") {
        const rawDueHours = Number(params.node.config.dueHoursFromNow ?? 24);
        const rawType = params.node.config.followUpType ?? "SITE_VISIT";
        const rawPriority = params.node.config.priority ?? "HIGH";
        if (!Number.isInteger(rawDueHours) || rawDueHours < 1 || rawDueHours > 720) {
          throw new ServiceError("INVALID_WORKFLOW_FOLLOW_UP", "Workflow follow-up due hours must be between 1 and 720.", 400);
        }
        if (
          typeof rawType !== "string" ||
          !Object.values(FollowUpType).includes(rawType as FollowUpType) ||
          typeof rawPriority !== "string" ||
          !Object.values(LeadPriority).includes(rawPriority as LeadPriority)
        ) {
          throw new ServiceError("INVALID_WORKFLOW_FOLLOW_UP", "Workflow follow-up type or priority is invalid.", 400);
        }
        const dueHours = rawDueHours;
        const dueAt = new Date(Date.now() + dueHours * 60 * 60 * 1000);
        const title = String(params.node.config.title ?? "Workflow Follow-up").trim().slice(0, 190);
        const fu = await tx.followUp.create({
          data: {
            companyId: params.companyId,
            leadId: run.leadId,
            assignedToUserId: leadSnap.assignedToUserId ?? params.actorUserId ?? null,
            title: title.length >= 2 ? title : "Workflow Follow-up",
            followUpType: rawType as FollowUpType,
            priority: rawPriority as LeadPriority,
            dueAt,
            notes: "Scheduled automatically by EstateAI Workflow Engine",
          },
          select: { id: true, dueAt: true },
        });
        await syncLeadFollowUpSummary(tx, run.leadId, params.companyId);
        await tx.leadActivity.create({
          data: {
            companyId: params.companyId,
            leadId: run.leadId,
            actorUserId: params.actorUserId ?? null,
            activityType: "FOLLOW_UP_CREATED",
            summary: `Workflow scheduled follow-up: ${title}`,
            metadataJson: { followUpId: fu.id, dueAt: fu.dueAt.toISOString() },
          },
        });
        await writeAuditLog(
          {
            companyId: params.companyId,
            actorUserId: params.actorUserId ?? null,
            action: "follow_up.created",
            resourceType: "follow_up",
            resourceId: fu.id,
            metadata: { leadId: run.leadId, source: "workflow", followUpType: rawType, priority: rawPriority },
          },
          tx
        );
        await emitAutomationEvent(tx, {
          companyId: params.companyId,
          eventType: "follow_up.created",
          aggregateType: "follow_up",
          aggregateId: fu.id,
          payload: { leadId: run.leadId, dueAt: fu.dueAt.toISOString(), source: "workflow" },
          idempotencyKey: `workflow:${run.id}:${stepKey}:follow-up`,
        });
        return { followUpId: fu.id, dueAt: fu.dueAt.toISOString() };
      }
      if (params.node.type === "CRM_RECOMMEND_PROPERTIES") {
        const matches = await findMatchingAvailableProperties(
          tx,
          params.companyId,
          leadSnap,
          Number(params.node.config.maxMatches ?? 3)
        );
        for (const p of matches) {
          await tx.leadPropertyInterest.upsert({
            where: { leadId_propertyId: { leadId: run.leadId, propertyId: p.id } },
            create: {
              companyId: params.companyId,
              leadId: run.leadId,
              propertyId: p.id,
              notes: "Matched by Workflow Property Engine",
            },
            update: {},
          });
        }
        await tx.workflowRun.update({
          where: { id: run.id },
          data: {
            contextJson: {
              ...(run.contextJson as Record<string, unknown>),
              matchedProperties: matches,
            } as Prisma.InputJsonValue,
          },
        });
        return { matchedPropertyIds: matches.map((m) => m.id), matchedProperties: matches };
      }
      const noteText = String(
        params.node.config.note ?? params.node.config.message ?? params.node.label
      ).slice(0, 280);
      await tx.leadActivity.create({
        data: {
          companyId: params.companyId,
          leadId: run.leadId,
          actorUserId: params.actorUserId ?? null,
          activityType: "WORKFLOW_EXECUTED",
          summary: noteText,
        },
      });
      return { recordedSummary: noteText };
    });

    await upsertStep("SUCCEEDED", { output: { nextHandle: "default", ...out } });
    return { outcome: "ADVANCE", nextHandle: "default" };
  }

  // Stage 8 AI Agent workflow actions (AI_SCORE_LEAD & AI_RUN_AGENT)
  if (params.node.type === "AI_SCORE_LEAD") {
    const { executeWorkflowAiStep } = await import("@/server/services/ai-agent.service");
    const aiStepOut = await executeWorkflowAiStep({
      companyId: params.companyId,
      workflowRunId: run.id,
      stepIdempotencyKey: stepKey,
      nodeType: "AI_SCORE_LEAD",
      nodeConfig: params.node.config,
      leadId: run.leadId,
      actorUserId: params.actorUserId,
    });
    if (!aiStepOut.ok) {
      await upsertStep("FAILED", { errorMessage: aiStepOut.reason });
      return { outcome: "FAILED", nextHandle: "default", errorMessage: aiStepOut.reason };
    }
    await upsertStep("SUCCEEDED", {
      output: { nextHandle: "default", idempotencyKey: aiStepOut.idempotencyKey, summary: aiStepOut.summary },
    });
    return { outcome: "ADVANCE", nextHandle: "default" };
  }

  if (params.node.type === "AI_RUN_AGENT") {
    const aiChannel: CommunicationChannel =
      params.node.config.channel === "EMAIL" || params.node.config.channel === "VOICE"
        ? (params.node.config.channel as CommunicationChannel)
        : "WHATSAPP";
    const sendReply = Boolean(params.node.config.sendReply);
    const requiresAiApproval =
      Boolean(params.node.config.requireHumanApproval ?? true) && !params.bypassApprovalGateOnce;

    if (requiresAiApproval) {
      const expiryHours = Math.max(1, Math.min(336, Number(params.node.config.approvalExpiryHours ?? 48)));
      const expiresAt = new Date(Date.now() + expiryHours * 60 * 60 * 1000);
      const complianceSnapshot = sendReply
        ? await runInTenantTransaction(params.companyId, false, async (tx) =>
            revalidateChannelCompliance(
              tx,
              {
                companyId: params.companyId,
                leadId: run.leadId,
                channel: aiChannel,
                nodeType:
                  aiChannel === "EMAIL"
                    ? "EMAIL_DRAFT_OR_SEND"
                    : aiChannel === "VOICE"
                      ? "VOICE_START_OUTBOUND_CALL"
                      : "WHATSAPP_SEND_MESSAGE",
                config: params.node.config,
              },
              params.overrides
            )
          )
        : { allowed: true };

      const stepLog = await upsertStep("WAITING_APPROVAL", {
        output: {
          expiresAt: expiresAt.toISOString(),
          channel: aiChannel,
          agentType: String(params.node.config.agentType ?? "CUSTOMER_CONVERSATION"),
        },
      });

      const { redactPiiObject } = await import("@/server/ai-agents/pii");
      await runInTenantTransaction(params.companyId, false, async (tx) => {
        const approval = await tx.workflowApproval.create({
          data: {
            companyId: params.companyId,
            runId: run.id,
            stepLogId: stepLog.id,
            workflowVersionId: params.workflowVersionId,
            nodeId: params.node.id,
            leadId: run.leadId,
            channel: aiChannel,
            actionType: "AI_RUN_AGENT",
            status: "PENDING",
            draftedPayloadJson: redactPiiObject(params.node.config),
            complianceSnapshotJson: complianceSnapshot as unknown as Prisma.InputJsonValue,
            expiresAt,
          },
          select: { id: true },
        });
        await createRoleNotifications(tx, {
          companyId: params.companyId,
          roles: ["COMPANY_OWNER", "COMPANY_ADMIN", "SALES_MANAGER"],
          type: "WORKFLOW",
          title: "Workflow approval required",
          body: `An AI agent step requires approval: ${params.node.label}.`,
          href: "/console/workflows",
          dedupeKey: `workflow-approval:${approval.id}`,
        });
      });

      if (run.leadId) {
        await prisma.leadActivity.create({
          data: {
            companyId: params.companyId,
            leadId: run.leadId,
            actorUserId: params.actorUserId ?? null,
            activityType: "WORKFLOW_APPROVAL_REQUESTED",
            summary: `AI Agent workflow step paused for human approval: ${params.node.label}`.slice(0, 295),
          },
        });
      }

      await writeAuditLog({
        companyId: params.companyId,
        actorUserId: params.actorUserId ?? null,
        action: "workflow.ai_approval_requested",
        resourceType: "workflow_run",
        resourceId: run.id,
        metadata: {
          nodeId: params.node.id,
          agentType: String(params.node.config.agentType ?? "CUSTOMER_CONVERSATION"),
          expiresAt: expiresAt.toISOString(),
        },
      });

      return { outcome: "WAIT_APPROVAL", nextHandle: "default", nextRunAt: expiresAt };
    }

    if (sendReply) {
      const compliance = await runInTenantTransaction(params.companyId, false, async (tx) =>
        revalidateChannelCompliance(
          tx,
          {
            companyId: params.companyId,
            leadId: run.leadId,
            channel: aiChannel,
            nodeType:
              aiChannel === "EMAIL"
                ? "EMAIL_DRAFT_OR_SEND"
                : aiChannel === "VOICE"
                  ? "VOICE_START_OUTBOUND_CALL"
                  : "WHATSAPP_SEND_MESSAGE",
            config: params.node.config,
          },
          params.overrides
        )
      );
      if (!compliance.allowed) {
        await upsertStep("SKIPPED_COMPLIANCE", {
          complianceReason: compliance.reason ?? compliance.code ?? "Compliance check failed.",
          output: { nextHandle: "default", complianceCode: compliance.code, blocked: true },
        });
        if (run.leadId) {
          await prisma.leadActivity.create({
            data: {
              companyId: params.companyId,
              leadId: run.leadId,
              actorUserId: params.actorUserId ?? null,
              activityType: "WORKFLOW_ACTION_SKIPPED",
              summary: `${params.node.label} skipped (${compliance.code}): ${compliance.reason}`.slice(0, 295),
            },
          });
        }
        return {
          outcome: "SKIPPED_COMPLIANCE",
          nextHandle: "default",
          errorMessage: compliance.reason,
        };
      }
    }

    const { executeWorkflowAiStep } = await import("@/server/services/ai-agent.service");
    const aiStepOut = await executeWorkflowAiStep({
      companyId: params.companyId,
      workflowRunId: run.id,
      stepIdempotencyKey: stepKey,
      nodeType: "AI_RUN_AGENT",
      nodeConfig: params.node.config,
      leadId: run.leadId,
      actorUserId: params.actorUserId,
    });
    if (!aiStepOut.ok) {
      await upsertStep("FAILED", { errorMessage: aiStepOut.reason });
      return { outcome: "FAILED", nextHandle: "default", errorMessage: aiStepOut.reason };
    }
    await upsertStep("SUCCEEDED", {
      output: { nextHandle: "default", idempotencyKey: aiStepOut.idempotencyKey, summary: aiStepOut.summary },
    });
    return { outcome: "ADVANCE", nextHandle: "default" };
  }

  // Communication actions: WhatsApp, Email, Voice
  const channel: CommunicationChannel = params.node.type.startsWith("WHATSAPP")
    ? "WHATSAPP"
    : params.node.type.startsWith("EMAIL")
      ? "EMAIL"
      : "VOICE";

  // Human Approval Gate check (prior to execution unless already approved via decideWorkflowApproval)
  const requiresApproval =
    APPROVAL_GATED_ACTION_TYPES.has(params.node.type) &&
    Boolean(params.node.config.requireHumanApproval) &&
    !params.bypassApprovalGateOnce;

  if (requiresApproval) {
    const expiryHours = Math.max(1, Math.min(336, Number(params.node.config.approvalExpiryHours ?? 48)));
    const expiresAt = new Date(Date.now() + expiryHours * 60 * 60 * 1000);

    const complianceSnapshot = await runInTenantTransaction(params.companyId, false, async (tx) =>
      revalidateChannelCompliance(
        tx,
        {
          companyId: params.companyId,
          leadId: run.leadId,
          channel,
          nodeType: params.node.type,
          config: params.node.config,
        },
        params.overrides
      )
    );

    const stepLog = await upsertStep("WAITING_APPROVAL", {
      output: { expiresAt: expiresAt.toISOString(), channel },
    });

    await runInTenantTransaction(params.companyId, false, async (tx) => {
      const approval = await tx.workflowApproval.create({
        data: {
          companyId: params.companyId,
          runId: run.id,
          stepLogId: stepLog.id,
          workflowVersionId: params.workflowVersionId,
          nodeId: params.node.id,
          leadId: run.leadId,
          channel,
          actionType: params.node.type,
          status: "PENDING",
          draftedPayloadJson: params.node.config as Prisma.InputJsonValue,
          complianceSnapshotJson: complianceSnapshot as unknown as Prisma.InputJsonValue,
          expiresAt,
        },
        select: { id: true },
      });
      await createRoleNotifications(tx, {
        companyId: params.companyId,
        roles: ["COMPANY_OWNER", "COMPANY_ADMIN", "SALES_MANAGER"],
        type: "WORKFLOW",
        title: "Workflow approval required",
        body: `A workflow action requires approval: ${params.node.label}.`,
        href: "/console/workflows",
        dedupeKey: `workflow-approval:${approval.id}`,
      });
    });

    if (run.leadId) {
      await prisma.leadActivity.create({
        data: {
          companyId: params.companyId,
          leadId: run.leadId,
          actorUserId: params.actorUserId ?? null,
          activityType: "WORKFLOW_APPROVAL_REQUESTED",
          summary: `Workflow paused for human approval: ${params.node.label} (expires ${expiresAt.toISOString()})`,
        },
      });
    }

    await writeAuditLog({
      companyId: params.companyId,
      actorUserId: params.actorUserId ?? null,
      action: "workflow.approval_requested",
      resourceType: "workflow_run",
      resourceId: run.id,
      metadata: { nodeId: params.node.id, channel, expiresAt: expiresAt.toISOString() },
    });

    return { outcome: "WAIT_APPROVAL", nextHandle: "default", nextRunAt: expiresAt };
  }

  // EXECUTION-TIME COMPLIANCE REVALIDATION (immediately prior to side effect — approval NEVER overrides)
  const compliance = await runInTenantTransaction(params.companyId, false, async (tx) =>
    revalidateChannelCompliance(
      tx,
      {
        companyId: params.companyId,
        leadId: run.leadId,
        channel,
        nodeType: params.node.type,
        config: params.node.config,
      },
      params.overrides
    )
  );

  if (!compliance.allowed) {
    await upsertStep("SKIPPED_COMPLIANCE", {
      complianceReason: compliance.reason ?? compliance.code ?? "Compliance check failed.",
      output: { nextHandle: "default", complianceCode: compliance.code, blocked: true },
    });
    if (run.leadId) {
      await prisma.leadActivity.create({
        data: {
          companyId: params.companyId,
          leadId: run.leadId,
          actorUserId: params.actorUserId ?? null,
          activityType: "WORKFLOW_ACTION_SKIPPED",
          summary: `${params.node.label} skipped (${compliance.code}): ${compliance.reason}`.slice(0, 295),
        },
      });
    }
    await writeAuditLog({
      companyId: params.companyId,
      actorUserId: params.actorUserId ?? null,
      action: "workflow.action_blocked_compliance",
      resourceType: "workflow_run",
      resourceId: run.id,
      metadata: {
        nodeId: params.node.id,
        channel,
        code: compliance.code,
        reason: compliance.reason,
        wasPostApproval: Boolean(params.bypassApprovalGateOnce),
      },
    });
    return {
      outcome: "SKIPPED_COMPLIANCE",
      nextHandle: "default",
      errorMessage: compliance.reason,
    };
  }

  const stepLog = await upsertStep("RUNNING");
  const providerIdempotencyKey = `${params.companyId}:${params.runId}:${params.node.id}:c${params.cycleIndex}:r${retryGen}`;
  const runCtx = (run.contextJson ?? {}) as Record<string, unknown>;
  const matchedProps = Array.isArray(runCtx.matchedProperties)
    ? (runCtx.matchedProperties as Array<{ title: string; location: string; price: number | null }>)
    : [];

  // Two-phase Intent Ledger + Provider invocation
  if (channel === "WHATSAPP") {
    const integ = await prisma.integration.findUnique({
      where: { companyId_channel: { companyId: params.companyId, channel: "WHATSAPP" } },
    });
    const provider = params.overrides?.whatsapp ?? createWhatsAppProvider(integ);
    const conv = await prisma.conversation.findFirst({
      where: { companyId: params.companyId, leadId: run.leadId!, channel: "WHATSAPP" },
      orderBy: { lastMessageAt: "desc" },
    });
    const phone = conv?.externalContact ?? leadSnap?.phone ?? "";
    const tplObj = compliance.metadata?.template as { id: string; name: string; language: string; bodyText: string } | undefined;
    const textBody = renderWorkflowText(
      tplObj?.bodyText ?? String(params.node.config.text ?? "Hello {{fullName}}, thank you for your enquiry!"),
      leadSnap,
      matchedProps
    );

    const dispatchRes = await executeSideEffectWithIntentLedger({
      companyId: params.companyId,
      runId: run.id,
      stepLogId: stepLog.id,
      nodeId: params.node.id,
      channel: "WHATSAPP",
      actionType: params.node.type,
      providerMode: provider.mode,
      providerIdempotencyKey,
      requestPayload: { to: phone, textBody, templateId: tplObj?.id ?? null },
      invokeProvider: async () => {
        const res = tplObj
          ? await provider.sendTemplateMessage({
              to: phone,
              templateName: tplObj.name,
              language: tplObj.language,
              renderedBody: textBody,
              idempotencyKey: providerIdempotencyKey,
            })
          : await provider.sendTextMessage({
              to: phone,
              body: textBody,
              idempotencyKey: providerIdempotencyKey,
            });
        return {
          ok: res.ok,
          uncertain: res.uncertain,
          providerId: res.providerMessageId,
          errorMessage: res.errorMessage,
        };
      },
    });

    if (dispatchRes.status === "UNKNOWN_RECONCILE") {
      await upsertStep("UNKNOWN_RECONCILE", {
        errorMessage: dispatchRes.result.errorMessage ?? "WhatsApp delivery status uncertain.",
        output: { dispatchId: dispatchRes.dispatchId },
      });
      return {
        outcome: "NEEDS_RECONCILIATION",
        nextHandle: "default",
        errorMessage: dispatchRes.result.errorMessage,
      };
    }
    if (dispatchRes.status === "FAILED") {
      await upsertStep("FAILED", {
        errorMessage: dispatchRes.result.errorMessage ?? "WhatsApp delivery failed.",
      });
      return {
        outcome: "FAILED",
        nextHandle: "default",
        errorMessage: dispatchRes.result.errorMessage,
      };
    }

    if (!dispatchRes.replayed) {
      await runInTenantTransaction(params.companyId, false, async (tx) => {
        const ensuredConv =
          conv ??
          (await tx.conversation.upsert({
            where: {
              companyId_channel_externalContact: {
                companyId: params.companyId,
                channel: "WHATSAPP",
                externalContact: phone,
              },
            },
            create: {
              companyId: params.companyId,
              leadId: run.leadId,
              channel: "WHATSAPP",
              externalContact: phone,
              contactName: leadSnap?.fullName ?? null,
              status: "AI_HANDLING",
            },
            update: { leadId: run.leadId },
          }));
        await tx.communicationLog.create({
          data: {
            companyId: params.companyId,
            leadId: run.leadId,
            conversationId: ensuredConv.id,
            templateId: tplObj?.id ?? null,
            channel: "WHATSAPP",
            direction: "OUTBOUND",
            status: "SENT",
            providerMessageId: dispatchRes.result.providerId ?? null,
            bodyText: textBody,
            isAiGenerated: true,
          },
        });
      });
    }

    await upsertStep("SUCCEEDED", {
      output: {
        nextHandle: "default",
        dispatchId: dispatchRes.dispatchId,
        providerMessageId: dispatchRes.result.providerId ?? null,
      },
    });
    return { outcome: "ADVANCE", nextHandle: "default" };
  }

  if (channel === "EMAIL") {
    const integ = await prisma.integration.findUnique({
      where: { companyId_channel: { companyId: params.companyId, channel: "EMAIL" } },
    });
    const provider = params.overrides?.email ?? createEmailProvider(integ);
    const tplObj = compliance.metadata?.template as { id: string; subject: string; bodyText: string } | undefined;
    const subject = renderWorkflowText(
      tplObj?.subject ?? String(params.node.config.subject ?? "Property Details for {{fullName}}"),
      leadSnap,
      matchedProps
    );
    const bodyText = renderWorkflowText(
      tplObj?.bodyText ?? String(params.node.config.bodyText ?? "Hello {{fullName}},\n{{matchedProperties}}"),
      leadSnap,
      matchedProps
    );
    if (hasHeaderInjection(subject)) {
      await upsertStep("FAILED", { errorMessage: "Subject contains invalid header CR/LF." });
      return { outcome: "FAILED", nextHandle: "default", errorMessage: "Invalid email header." };
    }

    const toEmail = leadSnap!.email!.trim().toLowerCase();
    const fromEmail =
      ((integ?.configJson as { fromEmail?: string } | null)?.fromEmail) || "advisory@estateai.local";

    const dispatchRes = await executeSideEffectWithIntentLedger({
      companyId: params.companyId,
      runId: run.id,
      stepLogId: stepLog.id,
      nodeId: params.node.id,
      channel: "EMAIL",
      actionType: params.node.type,
      providerMode: provider.mode,
      providerIdempotencyKey,
      requestPayload: { fromEmail, toEmail, subject },
      invokeProvider: async () => {
        const res = await provider.sendEmail({
          fromEmail,
          toEmail,
          subject,
          bodyText,
          idempotencyKey: providerIdempotencyKey,
        });
        return {
          ok: res.ok,
          uncertain: res.uncertain,
          providerId: res.providerMessageId,
          errorMessage: res.errorMessage,
        };
      },
    });

    if (dispatchRes.status === "UNKNOWN_RECONCILE") {
      await upsertStep("UNKNOWN_RECONCILE", {
        errorMessage: dispatchRes.result.errorMessage ?? "Email delivery uncertain.",
        output: { dispatchId: dispatchRes.dispatchId },
      });
      return {
        outcome: "NEEDS_RECONCILIATION",
        nextHandle: "default",
        errorMessage: dispatchRes.result.errorMessage,
      };
    }
    if (dispatchRes.status === "FAILED") {
      await upsertStep("FAILED", { errorMessage: dispatchRes.result.errorMessage });
      return { outcome: "FAILED", nextHandle: "default", errorMessage: dispatchRes.result.errorMessage };
    }

    if (!dispatchRes.replayed) {
      await runInTenantTransaction(params.companyId, false, async (tx) => {
        const conv = await tx.conversation.upsert({
          where: {
            companyId_channel_externalContact: {
              companyId: params.companyId,
              channel: "EMAIL",
              externalContact: toEmail,
            },
          },
          create: {
            companyId: params.companyId,
            leadId: run.leadId,
            channel: "EMAIL",
            externalContact: toEmail,
            contactName: leadSnap?.fullName ?? null,
            subject,
            status: "OPEN",
            lastMessageAt: new Date(),
            lastMessagePreview: subject.slice(0, 240),
          },
          update: { leadId: run.leadId, lastMessageAt: new Date() },
        });
        await tx.communicationLog.create({
          data: {
            companyId: params.companyId,
            leadId: run.leadId,
            conversationId: conv.id,
            emailTemplateId: tplObj?.id ?? null,
            channel: "EMAIL",
            direction: "OUTBOUND",
            status: "SENT",
            providerMessageId: dispatchRes.result.providerId ?? null,
            subject,
            fromEmail,
            toEmail,
            bodyText,
            isAiGenerated: true,
          },
        });
      });
    }

    await upsertStep("SUCCEEDED", {
      output: {
        nextHandle: "default",
        dispatchId: dispatchRes.dispatchId,
        providerMessageId: dispatchRes.result.providerId ?? null,
      },
    });
    return { outcome: "ADVANCE", nextHandle: "default" };
  }

  // VOICE channel
  const voiceInteg = await prisma.integration.findUnique({
    where: { companyId_channel: { companyId: params.companyId, channel: "VOICE" } },
  });
  const voiceProvider = params.overrides?.voice ?? createVoiceProvider(voiceInteg);
  const targetPhone = String(compliance.metadata?.canonicalPhone ?? leadSnap!.phone!);
  const language = String(params.node.config.language ?? "en");

  const voiceDispatch = await executeSideEffectWithIntentLedger({
    companyId: params.companyId,
    runId: run.id,
    stepLogId: stepLog.id,
    nodeId: params.node.id,
    channel: "VOICE",
    actionType: params.node.type,
    providerMode: voiceProvider.mode,
    providerIdempotencyKey,
    requestPayload: { toNumber: targetPhone, language },
    invokeProvider: async () => {
      const res = await voiceProvider.initiateOutboundCall({
        toNumber: targetPhone,
        fromNumber: (compliance.metadata?.fromNumber as string | null) ?? null,
        language,
        idempotencyKey: providerIdempotencyKey,
      });
      return {
        ok: res.ok,
        uncertain: res.uncertain,
        providerId: res.providerCallId,
        errorMessage: res.errorMessage,
      };
    },
  });

  if (voiceDispatch.status === "UNKNOWN_RECONCILE") {
    await upsertStep("UNKNOWN_RECONCILE", {
      errorMessage: voiceDispatch.result.errorMessage ?? "Voice call initiation uncertain.",
      output: { dispatchId: voiceDispatch.dispatchId },
    });
    return {
      outcome: "NEEDS_RECONCILIATION",
      nextHandle: "default",
      errorMessage: voiceDispatch.result.errorMessage,
    };
  }
  if (voiceDispatch.status === "FAILED") {
    await upsertStep("FAILED", { errorMessage: voiceDispatch.result.errorMessage });
    return { outcome: "FAILED", nextHandle: "default", errorMessage: voiceDispatch.result.errorMessage };
  }

  if (!voiceDispatch.replayed) {
    await runInTenantTransaction(params.companyId, false, async (tx) => {
      await tx.voiceCallLog.create({
        data: {
          companyId: params.companyId,
          leadId: run.leadId,
          assignedToUserId: leadSnap?.assignedToUserId ?? null,
          direction: "OUTBOUND",
          status: "INITIATED",
          providerCallId: voiceDispatch.result.providerId ?? null,
          providerMode: voiceProvider.mode,
          fromNumber: (compliance.metadata?.fromNumber as string | null) ?? "SIM-OUTBOUND",
          toNumber: targetPhone,
          language: language === "ta" ? "TA" : "EN",
          activeLanguage: language,
          consentRecorded: false,
          aiSummary: "Outbound workflow voice call initiated (SIMULATED).",
          startedAt: new Date(),
        },
      });
    });
  }

  await upsertStep("SUCCEEDED", {
    output: {
      nextHandle: "default",
      dispatchId: voiceDispatch.dispatchId,
      providerCallId: voiceDispatch.result.providerId ?? null,
    },
  });
  return { outcome: "ADVANCE", nextHandle: "default" };
}

/**
 * Advances a claimed WorkflowRun across nodes from its pinned immutable WorkflowVersion
 * until completion, delay, reply wait, approval pause, reconciliation block, or maxSteps/deadline.
 */
export async function advanceLockedWorkflowRun(params: {
  runId: string;
  lockToken: string;
  actorUserId?: string | null;
  bypassApprovalOnCurrentNode?: boolean;
  overrides?: ProviderOverrides;
}): Promise<WorkflowRunStatus> {
  const run = await prisma.workflowRun.findUnique({
    where: { id: params.runId },
    include: { workflowVersion: true },
  });
  if (!run || run.lockToken !== params.lockToken) {
    return "FAILED";
  }
  if (["COMPLETED", "FAILED", "EXPIRED", "CANCELLED"].includes(run.status)) {
    return run.status;
  }

  // Strictly read pinned immutable version graph
  const nodes = (run.workflowVersion.nodesJson ?? []) as unknown as WorkflowNodeInput[];
  const edges = (run.workflowVersion.edgesJson ?? []) as unknown as WorkflowEdgeInput[];
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  let currentNodeId =
    run.currentNodeId ?? nodes.find((n) => n.type === "TRIGGER")?.id ?? null;
  let stepsExecuted = run.stepsExecuted;
  let bypassApprovalOnce = Boolean(params.bypassApprovalOnCurrentNode);

  while (currentNodeId) {
    if (run.executionDeadlineAt && run.executionDeadlineAt <= new Date()) {
      await prisma.workflowRun.update({
        where: { id: run.id },
        data: {
          status: "FAILED",
          errorMessage: "Workflow run exceeded executionDeadlineAt timeout.",
          lockToken: null,
          lockedBy: null,
          leaseExpiresAt: null,
          completedAt: new Date(),
        },
      });
      return "FAILED";
    }

    if (stepsExecuted >= run.maxSteps) {
      await prisma.workflowRun.update({
        where: { id: run.id },
        data: {
          status: "FAILED",
          errorMessage: `Workflow run reached maxSteps (${run.maxSteps}) safety bound.`,
          lockToken: null,
          lockedBy: null,
          leaseExpiresAt: null,
          completedAt: new Date(),
        },
      });
      return "FAILED";
    }

    const node = nodeMap.get(currentNodeId);
    if (!node) {
      await prisma.workflowRun.update({
        where: { id: run.id },
        data: {
          status: "FAILED",
          errorMessage: `Missing node '${currentNodeId}' in pinned version ${run.workflowVersion.version}.`,
          lockToken: null,
          lockedBy: null,
          leaseExpiresAt: null,
          completedAt: new Date(),
        },
      });
      return "FAILED";
    }

    // Renew worker lease before executing step
    await prisma.workflowRun.update({
      where: { id: run.id },
      data: {
        currentNodeId: node.id,
        leaseExpiresAt: new Date(Date.now() + DEFAULT_LEASE_MS),
      },
    });

    const stepRes = await executeLiveWorkflowStep({
      companyId: run.companyId,
      runId: run.id,
      workflowVersionId: run.workflowVersionId,
      node,
      cycleIndex: stepsExecuted,
      retryGeneration: run.retryCount,
      actorUserId: params.actorUserId,
      bypassApprovalGateOnce: bypassApprovalOnce,
      overrides: params.overrides,
    });
    bypassApprovalOnce = false;

    if (stepRes.outcome === "WAIT") {
      const outgoing = edges.filter((e) => e.source === node.id);
      const nextNodeId = stepRes.repeatCurrentNode ? node.id : outgoing[0]?.target ?? null;
      await prisma.workflowRun.update({
        where: { id: run.id },
        data: {
          status: nextNodeId ? "WAITING" : "COMPLETED",
          currentNodeId: nextNodeId,
          stepsExecuted: stepsExecuted + (stepRes.repeatCurrentNode ? 0 : 1),
          nextRunAt: nextNodeId ? stepRes.nextRunAt ?? null : null,
          lockToken: null,
          lockedBy: null,
          leaseExpiresAt: null,
          completedAt: nextNodeId ? null : new Date(),
        },
      });
      return nextNodeId ? "WAITING" : "COMPLETED";
    }

    if (stepRes.outcome === "WAIT_FOR_RESPONSE") {
      await prisma.workflowRun.update({
        where: { id: run.id },
        data: {
          status: "WAITING",
          currentNodeId: node.id,
          stepsExecuted: stepsExecuted + 1,
          waitingForEventType: stepRes.waitEventType ?? null,
          correlationChannel: stepRes.waitChannel ?? null,
          correlationKey: stepRes.waitCorrelationKey ?? null,
          conversationId: stepRes.waitConversationId ?? run.conversationId,
          waitingSinceStepId: node.id,
          nextRunAt: stepRes.nextRunAt ?? null,
          lockToken: null,
          lockedBy: null,
          leaseExpiresAt: null,
        },
      });
      return "WAITING";
    }

    if (stepRes.outcome === "WAIT_APPROVAL") {
      await prisma.workflowRun.update({
        where: { id: run.id },
        data: {
          status: "WAITING_APPROVAL",
          currentNodeId: node.id,
          nextRunAt: stepRes.nextRunAt ?? null,
          lockToken: null,
          lockedBy: null,
          leaseExpiresAt: null,
        },
      });
      return "WAITING_APPROVAL";
    }

    if (stepRes.outcome === "NEEDS_RECONCILIATION") {
      await prisma.workflowRun.update({
        where: { id: run.id },
        data: {
          status: "NEEDS_RECONCILIATION",
          currentNodeId: node.id,
          errorMessage: stepRes.errorMessage ?? "External side-effect uncertain; manual reconciliation needed.",
          lockToken: null,
          lockedBy: null,
          leaseExpiresAt: null,
        },
      });
      return "NEEDS_RECONCILIATION";
    }

    if (stepRes.outcome === "FAILED") {
      await prisma.workflowRun.update({
        where: { id: run.id },
        data: {
          status: "FAILED",
          currentNodeId: node.id,
          errorMessage: stepRes.errorMessage ?? "Workflow step failed.",
          lockToken: null,
          lockedBy: null,
          leaseExpiresAt: null,
          completedAt: new Date(),
        },
      });
      return "FAILED";
    }

    // ADVANCE or SKIPPED_COMPLIANCE moves forward along next edge
    stepsExecuted++;
    const outgoing = edges.filter((e) => e.source === node.id);
    const chosenEdge =
      outgoing.find((e) => e.sourceHandle === stepRes.nextHandle) ??
      (stepRes.nextHandle === "default" ? outgoing[0] : undefined);
    currentNodeId = chosenEdge?.target ?? null;

    await prisma.workflowRun.update({
      where: { id: run.id },
      data: {
        currentNodeId,
        stepsExecuted,
      },
    });
  }

  await prisma.workflowRun.update({
    where: { id: run.id },
    data: {
      status: "COMPLETED",
      currentNodeId: null,
      lockToken: null,
      lockedBy: null,
      leaseExpiresAt: null,
      completedAt: new Date(),
    },
  });
  return "COMPLETED";
}

/**
 * Claims pending / abandoned automation events with PostgreSQL FOR UPDATE SKIP LOCKED
 * and spawns immutable-version workflow runs idempotently.
 */
export async function claimAndProcessAutomationEvents(
  workerId = `worker_${process.pid}`,
  batchSize = 20,
  overrides?: ProviderOverrides
): Promise<{ claimedEvents: number; runsDispatched: number; deadLettered: number }> {
  const claimed = await prisma.$queryRaw<
    Array<{
      id: string;
      company_id: string;
      event_type: string;
      aggregate_type: string;
      aggregate_id: string;
      payload_json: Prisma.JsonValue;
      attempts: number;
      max_attempts: number;
    }>
  >`
    WITH picked AS (
      SELECT id
      FROM automation_events
      WHERE status = 'PENDING'::"EventStatus"
         OR (status = 'PROCESSING'::"EventStatus" AND lease_expires_at < clock_timestamp())
      ORDER BY created_at ASC
      LIMIT ${batchSize}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE automation_events ae
    SET status = 'PROCESSING'::"EventStatus",
        claimed_at = clock_timestamp(),
        claimed_by = ${workerId},
        lease_expires_at = clock_timestamp() + INTERVAL '90 seconds',
        attempts = ae.attempts + 1
    FROM picked
    WHERE ae.id = picked.id
    RETURNING ae.id::text AS id,
              ae.company_id::text AS company_id,
              ae.event_type,
              ae.aggregate_type,
              ae.aggregate_id,
              ae.payload_json,
              ae.attempts,
              ae.max_attempts
  `;

  let runsDispatched = 0;
  let deadLettered = 0;

  for (const evt of claimed) {
    try {
      const payload = (evt.payload_json ?? {}) as Record<string, unknown>;
      const leadId =
        evt.aggregate_type === "lead"
          ? evt.aggregate_id
          : typeof payload.leadId === "string"
            ? payload.leadId
            : null;
      const conversationId =
        evt.aggregate_type === "conversation"
          ? evt.aggregate_id
          : typeof payload.conversationId === "string"
            ? payload.conversationId
            : null;

      // 1) Correlate & resume any WAITING workflow runs if this event is a customer reply
      if (
        (evt.event_type === "whatsapp.message_received" && payload.isOptOut !== true) ||
        evt.event_type === "email.replied"
      ) {
        await resumeWaitingRunsOnCustomerReply({
          companyId: evt.company_id,
          eventType: evt.event_type,
          leadId,
          conversationId,
          workerId,
          overrides,
        });
      }

      // 2) Trigger any ACTIVE workflows listening on this eventType (inside tenant RLS context)
      const runsToAdvance = await runInTenantTransaction(evt.company_id, false, async (tx) => {
        const matchingWorkflows = await tx.workflow.findMany({
          where: {
            companyId: evt.company_id,
            status: "ACTIVE",
            archivedAt: null,
            activeVersionId: { not: null },
          },
          include: {
            versions: {
              orderBy: { version: "desc" },
              take: 1,
            },
          },
        });

        const spawned: Array<{ runId: string; lockToken: string }> = [];

        for (const wf of matchingWorkflows) {
          const activeVer = wf.versions.find((v) => v.id === wf.activeVersionId) ?? wf.versions[0];
          if (!activeVer || activeVer.triggerType !== evt.event_type) continue;

          const trigCfg = (activeVer.triggerConfigJson ?? {}) as Record<string, unknown>;
          if (
            typeof trigCfg.toStatus === "string" &&
            String(payload.to ?? "").toUpperCase() !== trigCfg.toStatus.toUpperCase()
          ) {
            continue;
          }
          if (
            typeof trigCfg.source === "string" &&
            String(payload.source ?? "").toUpperCase() !== trigCfg.source.toUpperCase()
          ) {
            continue;
          }

          const runIdempotency = `evt:${evt.id}`;
          const lockToken = crypto.randomUUID();

          const createdRun = await tx.$queryRaw<Array<{ id: string }>>`
            INSERT INTO workflow_runs (
              company_id, workflow_id, workflow_version_id, trigger_event_id,
              lead_id, conversation_id, status, idempotency_key,
              lock_token, locked_by, locked_at, lease_expires_at,
              execution_deadline_at, started_at
            )
            VALUES (
              ${evt.company_id}::uuid,
              ${wf.id}::uuid,
              ${activeVer.id}::uuid,
              ${evt.id}::uuid,
              ${leadId}::uuid,
              ${conversationId}::uuid,
              'RUNNING'::"WorkflowRunStatus",
              ${runIdempotency},
              ${lockToken}::uuid,
              ${workerId},
              clock_timestamp(),
              clock_timestamp() + INTERVAL '90 seconds',
              ${new Date(Date.now() + DEFAULT_EXECUTION_TIMEOUT_MS)},
              clock_timestamp()
            )
            ON CONFLICT ("workflow_id", "idempotency_key") DO NOTHING
            RETURNING id::text AS id
          `;

          if (createdRun[0]?.id) {
            await tx.workflow.update({
              where: { id: wf.id },
              data: { executionCount: { increment: 1 }, lastExecutedAt: new Date() },
            });
            spawned.push({ runId: createdRun[0].id, lockToken });
          }
        }
        return spawned;
      });

      for (const spawnedRun of runsToAdvance) {
        await advanceLockedWorkflowRun({
          runId: spawnedRun.runId,
          lockToken: spawnedRun.lockToken,
          overrides,
        });
        runsDispatched++;
      }

      await prisma.automationEvent.update({
        where: { id: evt.id },
        data: {
          status: "COMPLETED",
          processedAt: new Date(),
          leaseExpiresAt: null,
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed processing automation event";
      const exhausted = evt.attempts >= evt.max_attempts;
      if (exhausted) deadLettered++;
      await prisma.automationEvent.update({
        where: { id: evt.id },
        data: {
          status: exhausted ? "FAILED" : "PENDING",
          lastError: msg.slice(0, 1000),
          leaseExpiresAt: null,
        },
      });
    }
  }

  return { claimedEvents: claimed.length, runsDispatched, deadLettered };
}

/**
 * Resumes ONLY matching WAITING workflow runs using strict tenant + lead + event + conversation correlation.
 */
export async function resumeWaitingRunsOnCustomerReply(params: {
  companyId: string;
  eventType: "whatsapp.message_received" | "email.replied";
  leadId: string | null;
  conversationId?: string | null;
  workerId?: string;
  overrides?: ProviderOverrides;
}): Promise<number> {
  if (!params.leadId) return 0;

  const lockToken = crypto.randomUUID();
  const workerId = params.workerId ?? `reply_${process.pid}`;

  const claimed = await prisma.$queryRaw<
    Array<{
      id: string;
      workflow_version_id: string;
      current_node_id: string | null;
      steps_executed: number;
      context_json: Prisma.JsonValue;
    }>
  >`
    WITH target AS (
      SELECT wr.id
      FROM workflow_runs wr
      WHERE wr.company_id = ${params.companyId}::uuid
        AND wr.status = 'WAITING'::"WorkflowRunStatus"
        AND wr.waiting_for_event_type = ${params.eventType}
        AND wr.lead_id = ${params.leadId}::uuid
        AND (
          wr.conversation_id IS NULL
          OR wr.conversation_id = ${params.conversationId ?? null}::uuid
        )
      ORDER BY wr.created_at ASC
      LIMIT 10
      FOR UPDATE SKIP LOCKED
    )
    UPDATE workflow_runs wr
    SET status = 'RUNNING'::"WorkflowRunStatus",
        lock_token = ${lockToken}::uuid,
        locked_by = ${workerId},
        locked_at = clock_timestamp(),
        lease_expires_at = clock_timestamp() + INTERVAL '90 seconds',
        waiting_for_event_type = NULL,
        next_run_at = NULL
    FROM target
    WHERE wr.id = target.id
    RETURNING wr.id::text AS id,
              wr.workflow_version_id::text AS workflow_version_id,
              wr.current_node_id,
              wr.steps_executed,
              wr.context_json
  `;

  let resumed = 0;
  for (const row of claimed) {
    const version = await prisma.workflowVersion.findUnique({
      where: { id: row.workflow_version_id },
    });
    if (!version) continue;

    const edges = (version.edgesJson ?? []) as unknown as WorkflowEdgeInput[];
    const respondedEdge = edges.find(
      (e) => e.source === row.current_node_id && e.sourceHandle === "responded"
    );

    const nextContext = {
      ...((row.context_json ?? {}) as Record<string, unknown>),
      customerResponded: true,
      repliedEventType: params.eventType,
    };

    await prisma.workflowRun.update({
      where: { id: row.id },
      data: {
        currentNodeId: respondedEdge?.target ?? null,
        contextJson: nextContext as Prisma.InputJsonValue,
      },
    });

    await advanceLockedWorkflowRun({
      runId: row.id,
      lockToken,
      overrides: params.overrides,
    });
    resumed++;
  }
  return resumed;
}

/**
 * Recovers interrupted RUNNING runs with expired leases, advances due DELAY / WAIT_FOR_RESPONSE timeouts,
 * and enforces run-level execution timeouts.
 */
export async function recoverAndAdvanceDueRuns(
  workerId = `worker_${process.pid}`,
  batchSize = 20,
  overrides?: ProviderOverrides
): Promise<{ dueAdvanced: number; crashedRecovered: number }> {
  const lockToken = crypto.randomUUID();
  const claimed = await prisma.$queryRaw<
    Array<{
      id: string;
      prev_status: string;
      workflow_version_id: string;
      current_node_id: string | null;
      waiting_for_event_type: string | null;
    }>
  >`
    WITH picked AS (
      SELECT id, status::text AS prev_status
      FROM workflow_runs
      WHERE is_dry_run = false
        AND (
          (status = 'PENDING'::"WorkflowRunStatus")
          OR (status = 'WAITING'::"WorkflowRunStatus" AND next_run_at IS NOT NULL AND next_run_at <= clock_timestamp())
          OR (status = 'RUNNING'::"WorkflowRunStatus" AND lease_expires_at < clock_timestamp())
        )
      ORDER BY created_at ASC
      LIMIT ${batchSize}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE workflow_runs wr
    SET status = 'RUNNING'::"WorkflowRunStatus",
        lock_token = ${lockToken}::uuid,
        locked_by = ${workerId},
        locked_at = clock_timestamp(),
        lease_expires_at = clock_timestamp() + INTERVAL '90 seconds',
        next_run_at = NULL
    FROM picked
    WHERE wr.id = picked.id
    RETURNING wr.id::text AS id,
              picked.prev_status,
              wr.workflow_version_id::text AS workflow_version_id,
              wr.current_node_id,
              wr.waiting_for_event_type
  `;

  let dueAdvanced = 0;
  let crashedRecovered = 0;

  for (const r of claimed) {
    if (r.prev_status === "RUNNING") {
      crashedRecovered++;
    } else {
      dueAdvanced++;
    }

    // If a WAIT_FOR_RESPONSE timed out, transition from current wait node along timed_out branch
    if (r.prev_status === "WAITING" && r.waiting_for_event_type && r.current_node_id) {
      const version = await prisma.workflowVersion.findUnique({
        where: { id: r.workflow_version_id },
      });
      if (version) {
        const edges = (version.edgesJson ?? []) as unknown as WorkflowEdgeInput[];
        const timedOutEdge = edges.find(
          (e) => e.source === r.current_node_id && e.sourceHandle === "timed_out"
        );
        await prisma.workflowRun.update({
          where: { id: r.id },
          data: {
            currentNodeId: timedOutEdge?.target ?? null,
            waitingForEventType: null,
          },
        });
      }
    }

    await advanceLockedWorkflowRun({
      runId: r.id,
      lockToken,
      overrides,
    });
  }

  return { dueAdvanced, crashedRecovered };
}

/**
 * Scans open PENDING follow-ups whose due_at has arrived or become overdue (>60m past due_at)
 * and emits idempotent automation_events cleanly without duplicating triggers.
 */
export async function scanDueAndOverdueFollowUps(batchSize = 50): Promise<{
  dueEmitted: number;
  overdueEmitted: number;
}> {
  const now = new Date();
  const overdueCutoff = new Date(now.getTime() - 60 * 60 * 1000);

  const dueRows = await prisma.$queryRaw<
    Array<{
      id: string;
      companyId: string;
      leadId: string;
      followUpType: string;
      priority: string;
      dueAt: Date;
    }>
  >`
    SELECT
      f.id::text AS id,
      f.company_id::text AS "companyId",
      f.lead_id::text AS "leadId",
      f.follow_up_type::text AS "followUpType",
      f.priority::text AS priority,
      f.due_at AS "dueAt"
    FROM follow_ups f
    WHERE f.status = 'PENDING'::"FollowUpStatus"
      AND f.due_at <= clock_timestamp()
      AND (
        NOT EXISTS (
          SELECT 1 FROM automation_events ae
          WHERE ae.company_id = f.company_id
            AND ae.event_type = 'follow_up.due'
            AND ae.payload_json->>'followUpId' = f.id::text
        )
        OR (
          f.due_at <= clock_timestamp() - INTERVAL '60 minutes'
          AND NOT EXISTS (
            SELECT 1 FROM automation_events ae
            WHERE ae.company_id = f.company_id
              AND ae.event_type = 'follow_up.overdue'
              AND ae.payload_json->>'followUpId' = f.id::text
          )
        )
      )
    ORDER BY f.due_at DESC
    LIMIT ${batchSize}
  `;

  let dueEmitted = 0;
  let overdueEmitted = 0;

  for (const fu of dueRows) {
    await runInTenantTransaction(fu.companyId, false, async (tx) => {
      const dueRes = await emitAutomationEvent(tx, {
        companyId: fu.companyId,
        eventType: "follow_up.due",
        aggregateType: "lead",
        aggregateId: fu.leadId,
        idempotencyKey: `fu:due:${fu.id}:${fu.dueAt.toISOString()}`,
        payload: {
          followUpId: fu.id,
          leadId: fu.leadId,
          followUpType: fu.followUpType,
          priority: fu.priority,
          dueAt: fu.dueAt.toISOString(),
        },
      });
      if (dueRes.created) dueEmitted++;

      if (fu.dueAt <= overdueCutoff) {
        const overRes = await emitAutomationEvent(tx, {
          companyId: fu.companyId,
          eventType: "follow_up.overdue",
          aggregateType: "lead",
          aggregateId: fu.leadId,
          idempotencyKey: `fu:overdue:${fu.id}:${fu.dueAt.toISOString()}`,
          payload: {
            followUpId: fu.id,
            leadId: fu.leadId,
            followUpType: fu.followUpType,
            priority: fu.priority,
            dueAt: fu.dueAt.toISOString(),
          },
        });
        if (overRes.created) overdueEmitted++;
      }
    });
  }

  return { dueEmitted, overdueEmitted };
}

