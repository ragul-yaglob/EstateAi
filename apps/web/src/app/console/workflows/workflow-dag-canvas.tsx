"use client";

import * as React from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Building2,
  CalendarPlus,
  CheckCircle2,
  Clock,
  GitBranch,
  Link2,
  Mail,
  MessageSquare,
  PhoneCall,
  Plus,
  RefreshCw,
  ShieldAlert,
  Split,
  StickyNote,
  Trash2,
  UserCheck,
  Zap,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  WORKFLOW_CONDITION_FIELDS,
  WORKFLOW_CONDITION_OPERATORS,
  WORKFLOW_TRIGGER_TYPES,
} from "@/lib/workflow-constants";
import { validateWorkflowGraph } from "@/lib/workflow-graph";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { FormField } from "@/components/ui/form-field";
import { cn } from "@/lib/utils";
import type {
  WorkflowBuilderCatalog,
  WorkflowConditionRule,
  WorkflowEdgeHandle,
  WorkflowEdgeInput,
  WorkflowNodeInput,
  WorkflowNodeType,
  WorkflowTriggerType,
} from "./workflow-types";

interface NodePaletteSpec {
  type: WorkflowNodeType;
  category: "Flow Control" | "CRM Actions" | "Channels (Simulated)" | "Campaign Actions";
  title: string;
  subtitle: string;
  defaultConfig: Record<string, unknown>;
}

const NODE_PALETTE: NodePaletteSpec[] = [
  {
    type: "CONDITION",
    category: "Flow Control",
    title: "Condition Branch",
    subtitle: "If/else on lead, consent, or budget",
    defaultConfig: {
      combinator: "ALL",
      rules: [{ field: "lead.budgetMax", operator: "gte", value: 5000000 }],
    },
  },
  {
    type: "DELAY",
    category: "Flow Control",
    title: "Delay Timer",
    subtitle: "Pause before next step (1..43200m)",
    defaultConfig: { delayMinutes: 30 },
  },
  {
    type: "WAIT_FOR_RESPONSE",
    category: "Flow Control",
    title: "Wait for Reply",
    subtitle: "Branch on responded vs timed_out",
    defaultConfig: { channel: "WHATSAPP", timeoutMinutes: 60 },
  },
  {
    type: "CRM_UPDATE_STATUS",
    category: "CRM Actions",
    title: "Update Lead Status",
    subtitle: "Transition pipeline stage",
    defaultConfig: { status: "QUALIFIED" },
  },
  {
    type: "CRM_ASSIGN_SALES_REP",
    category: "CRM Actions",
    title: "Assign Sales Rep",
    subtitle: "Assign rep or team fallback",
    defaultConfig: { userId: "" },
  },
  {
    type: "CRM_CREATE_FOLLOW_UP",
    category: "CRM Actions",
    title: "Schedule Follow-up",
    subtitle: "Create CRM task or site visit",
    defaultConfig: {
      title: "Scheduled Sales Follow-up",
      followUpType: "CALL",
      priority: "HIGH",
      dueHoursFromNow: 24,
    },
  },
  {
    type: "CRM_ADD_NOTE",
    category: "CRM Actions",
    title: "Add Lead Note",
    subtitle: "Append internal timeline note",
    defaultConfig: { note: "Automated qualification checkpoint recorded." },
  },
  {
    type: "CRM_RECOMMEND_PROPERTIES",
    category: "CRM Actions",
    title: "Recommend Properties",
    subtitle: "Match available tenant inventory",
    defaultConfig: { maxMatches: 3 },
  },
  {
    type: "CRM_NOTIFY_USER",
    category: "CRM Actions",
    title: "Notify Sales Team",
    subtitle: "Log internal rep notification",
    defaultConfig: { message: "Lead {{fullName}} requires rep attention." },
  },
  {
    type: "WHATSAPP_SEND_TEMPLATE",
    category: "Channels (Simulated)",
    title: "WhatsApp Template",
    subtitle: "Consent-checked template send",
    defaultConfig: {
      templatePurpose: "WELCOME",
      requireHumanApproval: false,
      approvalExpiryHours: 24,
    },
  },
  {
    type: "WHATSAPP_SEND_MESSAGE",
    category: "Channels (Simulated)",
    title: "WhatsApp Message",
    subtitle: "Custom or AI reply with approval gate",
    defaultConfig: {
      message: "Hello {{fullName}}, thank you for your property enquiry.",
      isAiGenerated: false,
      requireHumanApproval: false,
      approvalExpiryHours: 24,
    },
  },
  {
    type: "EMAIL_SEND_TEMPLATE",
    category: "Channels (Simulated)",
    title: "Email Template",
    subtitle: "Suppression-checked template email",
    defaultConfig: {
      templatePurpose: "WELCOME",
      requireHumanApproval: false,
      approvalExpiryHours: 24,
    },
  },
  {
    type: "EMAIL_DRAFT_OR_SEND",
    category: "Channels (Simulated)",
    title: "Email Draft / Send",
    subtitle: "AI draft defaults to approval gate",
    defaultConfig: {
      subject: "Property Matches for {{fullName}}",
      bodyText: "Hello {{fullName}}, please review the curated available properties matching your criteria.",
      isAiGenerated: true,
      requireHumanApproval: true,
      approvalExpiryHours: 48,
    },
  },
  {
    type: "VOICE_START_OUTBOUND_CALL",
    category: "Channels (Simulated)",
    title: "AI Voice Call",
    subtitle: "DND, hours & daily cap enforced",
    defaultConfig: {
      language: "en",
      requireHumanApproval: false,
      approvalExpiryHours: 24,
    },
  },
  {
    type: "CAMPAIGN_APPROVAL",
    category: "Campaign Actions",
    title: "Campaign Approval",
    subtitle: "Pause for a Stage 7 WorkflowApproval decision",
    defaultConfig: { approvalExpiryHours: 72 },
  },
  {
    type: "CAMPAIGN_SCHEDULE",
    category: "Campaign Actions",
    title: "Schedule Campaign",
    subtitle: "Wait until the campaign date using Stage 7",
    defaultConfig: {},
  },
  {
    type: "CAMPAIGN_EXECUTE_SIMULATED",
    category: "Campaign Actions",
    title: "Execute Campaign",
    subtitle: "Recheck compliance and record simulated deliveries",
    defaultConfig: { batchSize: 50 },
  },
];

const NODE_WIDTH = 224;
const NODE_HEIGHT = 86;

function getNodeVisualMeta(type: WorkflowNodeType) {
  switch (type) {
    case "TRIGGER":
      return {
        border: "border-blue-600",
        headerBg: "bg-blue-50 text-blue-900",
        badge: "TRIGGER",
        icon: Zap,
      };
    case "CONDITION":
      return {
        border: "border-amber-500",
        headerBg: "bg-amber-50 text-amber-900",
        badge: "CONDITION",
        icon: Split,
      };
    case "DELAY":
    case "WAIT_FOR_RESPONSE":
      return {
        border: "border-slate-500",
        headerBg: "bg-slate-100 text-slate-900",
        badge: type === "DELAY" ? "DELAY" : "WAIT REPLY",
        icon: Clock,
      };
    case "WHATSAPP_SEND_TEMPLATE":
    case "WHATSAPP_SEND_MESSAGE":
      return {
        border: "border-emerald-600",
        headerBg: "bg-emerald-50 text-emerald-900",
        badge: "WHATSAPP",
        icon: MessageSquare,
      };
    case "EMAIL_SEND_TEMPLATE":
    case "EMAIL_DRAFT_OR_SEND":
      return {
        border: "border-sky-600",
        headerBg: "bg-sky-50 text-sky-900",
        badge: "EMAIL",
        icon: Mail,
      };
    case "VOICE_START_OUTBOUND_CALL":
      return {
        border: "border-indigo-600",
        headerBg: "bg-indigo-50 text-indigo-900",
        badge: "AI VOICE",
        icon: PhoneCall,
      };
    case "CAMPAIGN_APPROVAL":
      return {
        border: "border-amber-600",
        headerBg: "bg-amber-50 text-amber-900",
        badge: "CAMPAIGN APPROVAL",
        icon: ShieldAlert,
      };
    case "CAMPAIGN_SCHEDULE":
      return {
        border: "border-blue-600",
        headerBg: "bg-blue-50 text-blue-900",
        badge: "CAMPAIGN SCHEDULE",
        icon: Clock,
      };
    case "CAMPAIGN_EXECUTE_SIMULATED":
      return {
        border: "border-emerald-600",
        headerBg: "bg-emerald-50 text-emerald-900",
        badge: "SIMULATED CAMPAIGN",
        icon: CheckCircle2,
      };
    case "CRM_RECOMMEND_PROPERTIES":
      return {
        border: "border-slate-400",
        headerBg: "bg-slate-50 text-slate-800",
        badge: "PROPERTIES",
        icon: Building2,
      };
    case "CRM_CREATE_FOLLOW_UP":
      return {
        border: "border-slate-400",
        headerBg: "bg-slate-50 text-slate-800",
        badge: "FOLLOW-UP",
        icon: CalendarPlus,
      };
    case "CRM_ASSIGN_SALES_REP":
      return {
        border: "border-slate-400",
        headerBg: "bg-slate-50 text-slate-800",
        badge: "ASSIGN",
        icon: UserCheck,
      };
    case "CRM_ADD_NOTE":
      return {
        border: "border-slate-400",
        headerBg: "bg-slate-50 text-slate-800",
        badge: "NOTE",
        icon: StickyNote,
      };
    case "CRM_NOTIFY_USER":
      return {
        border: "border-slate-400",
        headerBg: "bg-slate-50 text-slate-800",
        badge: "NOTIFY",
        icon: Bell,
      };
    default:
      return {
        border: "border-slate-400",
        headerBg: "bg-slate-50 text-slate-800",
        badge: "CRM",
        icon: GitBranch,
      };
  }
}

function getAllowedHandles(type: WorkflowNodeType): WorkflowEdgeHandle[] {
  if (type === "CONDITION") return ["true", "false"];
  if (type === "WAIT_FOR_RESPONSE") return ["responded", "timed_out"];
  return ["default"];
}

function formatHandleLabel(handle: WorkflowEdgeHandle): string {
  switch (handle) {
    case "true":
      return "True";
    case "false":
      return "False";
    case "responded":
      return "Responded";
    case "timed_out":
      return "Timed Out";
    default:
      return "Next";
  }
}

interface WorkflowDagCanvasProps {
  triggerType: WorkflowTriggerType;
  triggerConfig: Record<string, unknown>;
  nodes: WorkflowNodeInput[];
  edges: WorkflowEdgeInput[];
  catalog: WorkflowBuilderCatalog;
  onChange: (next: {
    triggerType: WorkflowTriggerType;
    triggerConfig: Record<string, unknown>;
    nodes: WorkflowNodeInput[];
    edges: WorkflowEdgeInput[];
  }) => void;
}

export function WorkflowDagCanvas({
  triggerType,
  triggerConfig,
  nodes,
  edges,
  catalog,
  onChange,
}: WorkflowDagCanvasProps) {
  const [selectedNodeId, setSelectedNodeId] = React.useState<string | null>(
    nodes[0]?.id ?? null
  );
  const [zoom, setZoom] = React.useState<number>(0.9);
  const [connectingFrom, setConnectingFrom] = React.useState<{
    sourceId: string;
    handle: WorkflowEdgeHandle;
  } | null>(null);
  const [dragState, setDragState] = React.useState<{
    nodeId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const canvasScrollRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (selectedNodeId && !nodes.some((n) => n.id === selectedNodeId)) {
      setSelectedNodeId(nodes[0]?.id ?? null);
    } else if (!selectedNodeId && nodes[0]) {
      setSelectedNodeId(nodes[0].id);
    }
  }, [nodes, selectedNodeId]);

  const validation = React.useMemo(() => validateWorkflowGraph(nodes, edges), [nodes, edges]);
  const selectedNode = React.useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId]
  );

  // Canvas drag-to-reposition handlers
  React.useEffect(() => {
    if (!dragState) return;
    const onPointerMove = (e: PointerEvent) => {
      const dx = (e.clientX - dragState.startClientX) / zoom;
      const dy = (e.clientY - dragState.startClientY) / zoom;
      const nextX = Math.max(20, Math.round(dragState.origX + dx));
      const nextY = Math.max(20, Math.round(dragState.origY + dy));
      onChange({
        triggerType,
        triggerConfig,
        nodes: nodes.map((n) =>
          n.id === dragState.nodeId ? { ...n, position: { x: nextX, y: nextY } } : n
        ),
        edges,
      });
    };
    const onPointerUp = () => setDragState(null);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [dragState, edges, nodes, onChange, triggerConfig, triggerType, zoom]);

  function createNodeFromPalette(spec: NodePaletteSpec, x: number, y: number) {
    const uniqueId = `${spec.type.toLowerCase()}_${Date.now().toString(36)}_${Math.floor(
      Math.random() * 999
    )}`;
    const newNode: WorkflowNodeInput = {
      id: uniqueId,
      type: spec.type,
      label: spec.title,
      position: { x: Math.max(40, Math.round(x)), y: Math.max(40, Math.round(y)) },
      config: structuredClone(spec.defaultConfig),
    };

    // If a non-branching leaf node is selected and has no outgoing edge, auto-wire default edge for fast authoring
    const nextEdges = [...edges];
    if (selectedNode && selectedNode.type !== "CONDITION" && selectedNode.type !== "WAIT_FOR_RESPONSE") {
      const hasOutgoing = edges.some((e) => e.source === selectedNode.id);
      if (!hasOutgoing) {
        nextEdges.push({
          id: `edge_${Date.now().toString(36)}_${Math.floor(Math.random() * 999)}`,
          source: selectedNode.id,
          target: newNode.id,
          sourceHandle: "default",
        });
      }
    }

    onChange({
      triggerType,
      triggerConfig,
      nodes: [...nodes, newNode],
      edges: nextEdges,
    });
    setSelectedNodeId(newNode.id);
  }

  function handleDropOnCanvas(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    const nodeType = e.dataTransfer.getData("application/estateai-node-type") as WorkflowNodeType;
    const spec = NODE_PALETTE.find((p) => p.type === nodeType);
    if (!spec || !canvasScrollRef.current) return;
    const rect = canvasScrollRef.current.getBoundingClientRect();
    const dropX =
      (e.clientX - rect.left + canvasScrollRef.current.scrollLeft) / zoom - NODE_WIDTH / 2;
    const dropY =
      (e.clientY - rect.top + canvasScrollRef.current.scrollTop) / zoom - NODE_HEIGHT / 2;
    createNodeFromPalette(spec, dropX, dropY);
  }

  function updateNode(nodeId: string, updater: (node: WorkflowNodeInput) => WorkflowNodeInput) {
    onChange({
      triggerType,
      triggerConfig,
      nodes: nodes.map((n) => (n.id === nodeId ? updater(n) : n)),
      edges,
    });
  }

  function deleteNode(nodeId: string) {
    const target = nodes.find((n) => n.id === nodeId);
    if (!target || target.type === "TRIGGER") return;
    onChange({
      triggerType,
      triggerConfig,
      nodes: nodes.filter((n) => n.id !== nodeId),
      edges: edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
    });
    if (selectedNodeId === nodeId) {
      setSelectedNodeId(nodes[0]?.id ?? null);
    }
  }

  function addEdge(sourceId: string, targetId: string, sourceHandle: WorkflowEdgeHandle) {
    if (sourceId === targetId) return;
    const target = nodes.find((n) => n.id === targetId);
    if (!target || target.type === "TRIGGER") return;
    const exists = edges.some(
      (e) => e.source === sourceId && e.target === targetId && e.sourceHandle === sourceHandle
    );
    if (exists) return;

    const label = sourceHandle === "default" ? undefined : formatHandleLabel(sourceHandle);
    onChange({
      triggerType,
      triggerConfig,
      nodes,
      edges: [
        ...edges,
        {
          id: `edge_${Date.now().toString(36)}_${Math.floor(Math.random() * 999)}`,
          source: sourceId,
          target: targetId,
          sourceHandle,
          ...(label ? { label } : {}),
        },
      ],
    });
  }

  function deleteEdge(edgeId: string) {
    onChange({
      triggerType,
      triggerConfig,
      nodes,
      edges: edges.filter((e) => e.id !== edgeId),
    });
  }

  function autoArrangeNodes() {
    const trigger = nodes.find((n) => n.type === "TRIGGER");
    if (!trigger) return;
    const depthMap = new Map<string, number>([[trigger.id, 0]]);
    const bfs = [trigger.id];
    while (bfs.length > 0) {
      const curr = bfs.shift()!;
      const d = depthMap.get(curr) ?? 0;
      for (const edge of edges.filter((e) => e.source === curr)) {
        const nextD = Math.max(depthMap.get(edge.target) ?? 0, d + 1);
        depthMap.set(edge.target, nextD);
        bfs.push(edge.target);
      }
    }
    const columns = new Map<number, WorkflowNodeInput[]>();
    for (const n of nodes) {
      const col = depthMap.get(n.id) ?? 0;
      const list = columns.get(col) ?? [];
      list.push(n);
      columns.set(col, list);
    }
    const nextPos = new Map<string, { x: number; y: number }>();
    for (const [col, colNodes] of columns.entries()) {
      colNodes.forEach((n, idx) => {
        nextPos.set(n.id, { x: 60 + col * 280, y: 70 + idx * 140 });
      });
    }
    onChange({
      triggerType,
      triggerConfig,
      nodes: nodes.map((n) => ({ ...n, position: nextPos.get(n.id) ?? n.position })),
      edges,
    });
  }

  const maxX = Math.max(1200, ...nodes.map((n) => n.position.x + NODE_WIDTH + 160));
  const maxY = Math.max(540, ...nodes.map((n) => n.position.y + NODE_HEIGHT + 160));

  const paletteCategories: Array<NodePaletteSpec["category"]> = [
    "Flow Control",
    "CRM Actions",
    "Channels (Simulated)",
    "Campaign Actions",
  ];

  return (
    <div className="space-y-3">
      {/* Live Graph Validation Strip */}
      {validation.valid ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
          <div className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            <span>
              DAG valid: {nodes.length} nodes, {edges.length} connections, acyclic and reachable
              from trigger.
            </span>
          </div>
          <span className="text-[11px] text-emerald-700">
            Tip: Drag palette steps onto canvas or click + Add.
          </span>
        </div>
      ) : (
        <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 text-red-600" />
            <span>Workflow validation requires fixes before publishing:</span>
          </div>
          <ul className="mt-1 list-disc space-y-0.5 pl-6 text-[11px] text-red-800">
            {validation.errors.slice(0, 5).map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {connectingFrom && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
          <span className="font-medium">
            Wiring branch{" "}
            <strong className="uppercase">{formatHandleLabel(connectingFrom.handle)}</strong> from{" "}
            <strong>{nodes.find((n) => n.id === connectingFrom.sourceId)?.label}</strong> — click any
            downstream node card to complete the connection.
          </span>
          <Button size="sm" variant="secondary" onClick={() => setConnectingFrom(null)}>
            Cancel Wiring
          </Button>
        </div>
      )}

      {/* 3-Pane Desktop Workbench (responsive stack on mobile/tablet) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: Node Library Palette */}
        <div className="rounded-md border border-slate-200 bg-white lg:col-span-3">
          <div className="border-b border-slate-200 px-3 py-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
              Node Library
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Drag onto canvas or click + to insert
            </p>
          </div>
          <div className="max-h-[540px] space-y-3 overflow-y-auto p-3">
            {paletteCategories.map((cat) => (
              <div key={cat}>
                <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {cat}
                </div>
                <div className="space-y-1.5">
                  {NODE_PALETTE.filter((p) => p.category === cat).map((item) => {
                    const meta = getNodeVisualMeta(item.type);
                    const Icon = meta.icon;
                    const maxNodeRight = Math.max(80, ...nodes.map((n) => n.position.x));
                    const sameColCount = nodes.filter((n) => n.position.x >= maxNodeRight - 100).length;
                    return (
                      <div
                        key={item.type}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData("application/estateai-node-type", item.type);
                        }}
                        className="group flex cursor-grab items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50/50 px-2.5 py-2 text-left transition-colors hover:border-blue-400 hover:bg-blue-50/40 active:cursor-grabbing"
                      >
                        <div className="flex min-w-0 items-start gap-2">
                          <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-600" />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium text-slate-900">
                              {item.title}
                            </p>
                            <p className="truncate text-[10px] text-slate-500">{item.subtitle}</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label={`Add ${item.title}`}
                          onClick={() =>
                            createNodeFromPalette(
                              item,
                              maxNodeRight + 260,
                              100 + (sameColCount % 4) * 120
                            )
                          }
                          className="shrink-0 rounded border border-slate-300 bg-white p-1 text-slate-600 hover:border-blue-600 hover:text-blue-700"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Center: Visual DAG Canvas (desktop/tablet interactive + clean mobile flow fallback) */}
        <div className="flex flex-col rounded-md border border-slate-200 bg-white lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                DAG Canvas
              </span>
              <Badge variant="neutral">{Math.round(zoom * 100)}%</Badge>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.1).toFixed(2))))}
                aria-label="Zoom out"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setZoom((z) => Math.min(1.25, Number((z + 0.1).toFixed(2))))}
                aria-label="Zoom in"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={autoArrangeNodes}>
                <RefreshCw className="mr-1 h-3 w-3" />
                Auto Layout
              </Button>
            </div>
          </div>

          {/* Interactive Desktop / Tablet Canvas */}
          <div
            ref={canvasScrollRef}
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDropOnCanvas}
            className="hidden h-[540px] overflow-auto bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] [background-size:18px_18px] bg-slate-50 sm:block"
          >
            <div
              className="relative"
              style={{
                width: `${maxX * zoom}px`,
                height: `${maxY * zoom}px`,
              }}
            >
              <div
                className="relative origin-top-left"
                style={{
                  width: `${maxX}px`,
                  height: `${maxY}px`,
                  transform: `scale(${zoom})`,
                }}
              >
                {/* SVG Edges Layer */}
                <svg
                  width={maxX}
                  height={maxY}
                  className="pointer-events-none absolute inset-0"
                >
                  <defs>
                    <marker
                      id="wf-arrow"
                      markerWidth="8"
                      markerHeight="8"
                      refX="7"
                      refY="4"
                      orient="auto"
                    >
                      <path d="M0,1 L8,4 L0,7 z" fill="#475569" />
                    </marker>
                  </defs>
                  {edges.map((edge) => {
                    const src = nodes.find((n) => n.id === edge.source);
                    const dst = nodes.find((n) => n.id === edge.target);
                    if (!src || !dst) return null;
                    const x1 = src.position.x + NODE_WIDTH;
                    const y1 = src.position.y + NODE_HEIGHT / 2;
                    const x2 = dst.position.x;
                    const y2 = dst.position.y + NODE_HEIGHT / 2;
                    const dx = Math.max(40, Math.abs(x2 - x1) * 0.45);
                    const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
                    const midX = (x1 + x2) / 2;
                    const midY = (y1 + y2) / 2;
                    const strokeColor =
                      edge.sourceHandle === "false" || edge.sourceHandle === "timed_out"
                        ? "#d97706"
                        : edge.sourceHandle === "true" || edge.sourceHandle === "responded"
                          ? "#059669"
                          : "#475569";

                    return (
                      <g key={edge.id}>
                        <path
                          d={d}
                          fill="none"
                          stroke={strokeColor}
                          strokeWidth={2}
                          markerEnd="url(#wf-arrow)"
                        />
                        {edge.sourceHandle !== "default" && (
                          <g transform={`translate(${midX - 34}, ${midY - 11})`}>
                            <rect
                              width={68}
                              height={20}
                              rx={4}
                              fill="#ffffff"
                              stroke={strokeColor}
                              strokeWidth={1}
                            />
                            <text
                              x={34}
                              y={13}
                              textAnchor="middle"
                              fontSize="10"
                              fontWeight="600"
                              fill={strokeColor}
                            >
                              {edge.label ?? formatHandleLabel(edge.sourceHandle)}
                            </text>
                          </g>
                        )}
                      </g>
                    );
                  })}
                </svg>

                {/* Node Cards Layer */}
                {nodes.map((node) => {
                  const meta = getNodeVisualMeta(node.type);
                  const Icon = meta.icon;
                  const isSelected = node.id === selectedNodeId;
                  const isConnectTarget =
                    connectingFrom !== null &&
                    connectingFrom.sourceId !== node.id &&
                    node.type !== "TRIGGER";

                  return (
                    <div
                      key={node.id}
                      style={{
                        left: `${node.position.x}px`,
                        top: `${node.position.y}px`,
                        width: `${NODE_WIDTH}px`,
                        minHeight: `${NODE_HEIGHT}px`,
                      }}
                      onClick={() => {
                        if (connectingFrom) {
                          if (isConnectTarget) {
                            addEdge(connectingFrom.sourceId, node.id, connectingFrom.handle);
                            setConnectingFrom(null);
                          }
                          return;
                        }
                        setSelectedNodeId(node.id);
                      }}
                      className={cn(
                        "absolute select-none rounded-md border bg-white shadow-sm transition-shadow",
                        meta.border,
                        isSelected && "ring-2 ring-blue-700 ring-offset-1",
                        isConnectTarget && "cursor-pointer ring-2 ring-emerald-500"
                      )}
                    >
                      <div
                        onPointerDown={(e) => {
                          if (connectingFrom) return;
                          e.stopPropagation();
                          setSelectedNodeId(node.id);
                          setDragState({
                            nodeId: node.id,
                            startClientX: e.clientX,
                            startClientY: e.clientY,
                            origX: node.position.x,
                            origY: node.position.y,
                          });
                        }}
                        className={cn(
                          "flex cursor-move items-center justify-between rounded-t-[5px] border-b border-slate-200 px-2.5 py-1.5",
                          meta.headerBg
                        )}
                      >
                        <div className="flex items-center gap-1.5 text-[10px] font-bold tracking-wider">
                          <Icon className="h-3 w-3 shrink-0" />
                          <span>{meta.badge}</span>
                        </div>
                        {node.config?.requireHumanApproval === true && (
                          <span className="rounded border border-amber-300 bg-amber-100 px-1 py-0.2 text-[9px] font-semibold text-amber-900">
                            APPROVAL
                          </span>
                        )}
                      </div>
                      <div className="px-2.5 py-2">
                        <p className="truncate text-xs font-semibold text-slate-900">
                          {node.label}
                        </p>
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {getAllowedHandles(node.type).map((handle) => (
                            <button
                              key={handle}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setConnectingFrom({ sourceId: node.id, handle });
                              }}
                              className="inline-flex items-center gap-0.5 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:border-blue-500 hover:bg-blue-50 hover:text-blue-800"
                              title={`Wire ${formatHandleLabel(handle)} branch`}
                            >
                              <Link2 className="h-2.5 w-2.5" />
                              {formatHandleLabel(handle)}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Mobile Responsive Stacked DAG Sequence View */}
          <div className="space-y-2 p-3 sm:hidden">
            <p className="text-[11px] text-slate-500">
              Mobile sequence view: tap any step to configure parameters or branches below.
            </p>
            {nodes.map((node) => {
              const meta = getNodeVisualMeta(node.type);
              const Icon = meta.icon;
              const nodeEdges = edges.filter((e) => e.source === node.id);
              const isSelected = node.id === selectedNodeId;
              return (
                <div
                  key={node.id}
                  onClick={() => setSelectedNodeId(node.id)}
                  className={cn(
                    "rounded border bg-white p-2.5",
                    meta.border,
                    isSelected && "ring-2 ring-blue-700"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Icon className="h-3.5 w-3.5 text-slate-700" />
                      <span className="text-xs font-semibold text-slate-900">{node.label}</span>
                    </div>
                    <Badge variant="neutral">{meta.badge}</Badge>
                  </div>
                  {nodeEdges.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] text-slate-600">
                      {nodeEdges.map((edge) => {
                        const target = nodes.find((n) => n.id === edge.target);
                        return (
                          <span
                            key={edge.id}
                            className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5"
                          >
                            <span className="font-semibold">
                              {formatHandleLabel(edge.sourceHandle)}
                            </span>
                            <ArrowRight className="h-3 w-3" />
                            <span>{target?.label ?? edge.target}</span>
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Node Configuration Inspector */}
        <div className="rounded-md border border-slate-200 bg-white lg:col-span-3">
          <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2.5">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                Node Inspector
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-500">
                {selectedNode ? selectedNode.type : "Select a node on canvas"}
              </p>
            </div>
            {selectedNode && selectedNode.type !== "TRIGGER" && (
              <Button
                type="button"
                size="sm"
                variant="danger"
                onClick={() => deleteNode(selectedNode.id)}
                aria-label="Delete selected node"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>

          {!selectedNode ? (
            <div className="p-4 text-xs text-slate-500">
              Select a node on the canvas to configure rules, actions, or compliance gates.
            </div>
          ) : (
            <div className="max-h-[540px] space-y-4 overflow-y-auto p-3">
              <FormField label="Node Label" htmlFor="node-label-input">
                <Input
                  id="node-label-input"
                  value={selectedNode.label}
                  onChange={(e) =>
                    updateNode(selectedNode.id, (n) => ({ ...n, label: e.target.value }))
                  }
                />
              </FormField>

              {/* Trigger Configuration */}
              {selectedNode.type === "TRIGGER" && (
                <div className="space-y-3">
                  <FormField label="Trigger Event Type" htmlFor="trigger-type-select">
                    <Select
                      id="trigger-type-select"
                      value={triggerType}
                      onChange={(e) => {
                        const nextTrig = e.target.value as WorkflowTriggerType;
                        onChange({
                          triggerType: nextTrig,
                          triggerConfig: { ...triggerConfig, eventType: nextTrig },
                          nodes: nodes.map((n) =>
                            n.id === selectedNode.id
                              ? { ...n, config: { ...n.config, eventType: nextTrig } }
                              : n
                          ),
                          edges,
                        });
                      }}
                    >
                      {WORKFLOW_TRIGGER_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </Select>
                  </FormField>

                  {triggerType === "lead.status_changed" && (
                    <FormField label="Target Status Filter (Optional)" htmlFor="trigger-to-status">
                      <Select
                        id="trigger-to-status"
                        value={String(selectedNode.config.toStatus ?? "")}
                        onChange={(e) => {
                          const toStatus = e.target.value || undefined;
                          onChange({
                            triggerType,
                            triggerConfig: { ...triggerConfig, toStatus },
                            nodes: nodes.map((n) =>
                              n.id === selectedNode.id
                                ? { ...n, config: { ...n.config, toStatus } }
                                : n
                            ),
                            edges,
                          });
                        }}
                      >
                        <option value="">Any Status Transition</option>
                        <option value="NEW">NEW</option>
                        <option value="CONTACTED">CONTACTED</option>
                        <option value="INTERESTED">INTERESTED</option>
                        <option value="QUALIFIED">QUALIFIED</option>
                        <option value="SITE_VISIT">SITE_VISIT</option>
                        <option value="NEGOTIATION">NEGOTIATION</option>
                        <option value="CONVERTED">CONVERTED</option>
                        <option value="FOLLOW_UP">FOLLOW_UP</option>
                      </Select>
                    </FormField>
                  )}
                </div>
              )}

              {/* Condition Rules Configuration */}
              {selectedNode.type === "CONDITION" && (
                <div className="space-y-3">
                  <FormField label="Rule Match Mode" htmlFor="cond-match-mode">
                    <Select
                      id="cond-match-mode"
                      value={String(selectedNode.config.combinator ?? "ALL")}
                      onChange={(e) =>
                        updateNode(selectedNode.id, (n) => ({
                          ...n,
                          config: { ...n.config, combinator: e.target.value },
                        }))
                      }
                    >
                      <option value="ALL">ALL rules must pass (AND)</option>
                      <option value="ANY">ANY rule may pass (OR)</option>
                    </Select>
                  </FormField>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-700">Rules</span>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          const currentRules = Array.isArray(selectedNode.config.rules)
                            ? (selectedNode.config.rules as WorkflowConditionRule[])
                            : [];
                          updateNode(selectedNode.id, (n) => ({
                            ...n,
                            config: {
                              ...n.config,
                              rules: [
                                ...currentRules,
                                { field: "lead.status", operator: "equals", value: "QUALIFIED" },
                              ],
                            },
                          }));
                        }}
                      >
                        <Plus className="mr-1 h-3 w-3" />
                        Add Rule
                      </Button>
                    </div>

                    {(Array.isArray(selectedNode.config.rules)
                      ? (selectedNode.config.rules as WorkflowConditionRule[])
                      : []
                    ).map((rule, idx) => (
                      <div
                        key={idx}
                        className="space-y-1.5 rounded border border-slate-200 bg-slate-50 p-2"
                      >
                        <Select
                          aria-label={`Rule ${idx + 1} field`}
                          value={rule.field}
                          onChange={(e) => {
                            const rules = [
                              ...(selectedNode.config.rules as WorkflowConditionRule[]),
                            ];
                            rules[idx] = {
                              ...rules[idx],
                              field: e.target.value as WorkflowConditionRule["field"],
                            };
                            updateNode(selectedNode.id, (n) => ({
                              ...n,
                              config: { ...n.config, rules },
                            }));
                          }}
                        >
                          {WORKFLOW_CONDITION_FIELDS.map((f) => (
                            <option key={f} value={f}>
                              {f}
                            </option>
                          ))}
                        </Select>
                        <div className="flex gap-1.5">
                          <Select
                            aria-label={`Rule ${idx + 1} operator`}
                            value={rule.operator}
                            onChange={(e) => {
                              const rules = [
                                ...(selectedNode.config.rules as WorkflowConditionRule[]),
                              ];
                              rules[idx] = {
                                ...rules[idx],
                                operator: e.target.value as WorkflowConditionRule["operator"],
                              };
                              updateNode(selectedNode.id, (n) => ({
                                ...n,
                                config: { ...n.config, rules },
                              }));
                            }}
                          >
                            {WORKFLOW_CONDITION_OPERATORS.map((op) => (
                              <option key={op} value={op}>
                                {op}
                              </option>
                            ))}
                          </Select>
                          <Input
                            aria-label={`Rule ${idx + 1} value`}
                            placeholder="Value"
                            value={rule.value === undefined ? "" : String(rule.value)}
                            onChange={(e) => {
                              const raw = e.target.value;
                              const parsed =
                                raw !== "" && !Number.isNaN(Number(raw)) ? Number(raw) : raw;
                              const rules = [
                                ...(selectedNode.config.rules as WorkflowConditionRule[]),
                              ];
                              rules[idx] = { ...rules[idx], value: parsed };
                              updateNode(selectedNode.id, (n) => ({
                                ...n,
                                config: { ...n.config, rules },
                              }));
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Delay Node */}
              {selectedNode.type === "DELAY" && (
                <FormField label="Delay Duration (Minutes, 1..43200)" htmlFor="delay-mins">
                  <Input
                    id="delay-mins"
                    type="number"
                    min={1}
                    max={43200}
                    value={Number(selectedNode.config.delayMinutes ?? 15)}
                    onChange={(e) =>
                      updateNode(selectedNode.id, (n) => ({
                        ...n,
                        config: { ...n.config, delayMinutes: Number(e.target.value || 1) },
                      }))
                    }
                  />
                </FormField>
              )}

              {/* Wait For Response Node */}
              {selectedNode.type === "WAIT_FOR_RESPONSE" && (
                <div className="space-y-3">
                  <FormField label="Response Channel" htmlFor="wait-channel">
                    <Select
                      id="wait-channel"
                      value={String(selectedNode.config.channel ?? "WHATSAPP")}
                      onChange={(e) =>
                        updateNode(selectedNode.id, (n) => ({
                          ...n,
                          config: { ...n.config, channel: e.target.value },
                        }))
                      }
                    >
                      <option value="WHATSAPP">WHATSAPP</option>
                      <option value="EMAIL">EMAIL</option>
                    </Select>
                  </FormField>
                  <FormField label="Timeout Minutes (1..43200)" htmlFor="wait-timeout">
                    <Input
                      id="wait-timeout"
                      type="number"
                      min={1}
                      max={43200}
                      value={Number(selectedNode.config.timeoutMinutes ?? 60)}
                      onChange={(e) =>
                        updateNode(selectedNode.id, (n) => ({
                          ...n,
                          config: { ...n.config, timeoutMinutes: Number(e.target.value || 60) },
                        }))
                      }
                    />
                  </FormField>
                </div>
              )}

              {/* CRM Update Status */}
              {selectedNode.type === "CRM_UPDATE_STATUS" && (
                <FormField label="Target Lead Status" htmlFor="crm-status-val">
                  <Select
                    id="crm-status-val"
                    value={String(selectedNode.config.status ?? "INTERESTED")}
                    onChange={(e) =>
                      updateNode(selectedNode.id, (n) => ({
                        ...n,
                        config: { ...n.config, status: e.target.value },
                      }))
                    }
                  >
                    <option value="CONTACTED">CONTACTED</option>
                    <option value="INTERESTED">INTERESTED</option>
                    <option value="QUALIFIED">QUALIFIED</option>
                    <option value="SITE_VISIT">SITE_VISIT</option>
                    <option value="NEGOTIATION">NEGOTIATION</option>
                    <option value="FOLLOW_UP">FOLLOW_UP</option>
                    <option value="LOST">LOST</option>
                  </Select>
                </FormField>
              )}

              {/* CRM Assign Sales Rep */}
              {selectedNode.type === "CRM_ASSIGN_SALES_REP" && (
                <FormField label="Assignee (Empty = Auto Select Active Rep)" htmlFor="crm-rep-val">
                  <Select
                    id="crm-rep-val"
                    value={String(selectedNode.config.userId ?? "")}
                    onChange={(e) =>
                      updateNode(selectedNode.id, (n) => ({
                        ...n,
                        config: { ...n.config, userId: e.target.value },
                      }))
                    }
                  >
                    <option value="">Auto-assign active sales rep</option>
                    {catalog.salesTeam.map((rep) => (
                      <option key={rep.id} value={rep.id}>
                        {rep.fullName} ({rep.role})
                      </option>
                    ))}
                  </Select>
                </FormField>
              )}

              {/* CRM Create Follow-up */}
              {selectedNode.type === "CRM_CREATE_FOLLOW_UP" && (
                <div className="space-y-2.5">
                  <FormField label="Follow-up Title" htmlFor="fu-title">
                    <Input
                      id="fu-title"
                      value={String(selectedNode.config.title ?? "")}
                      onChange={(e) =>
                        updateNode(selectedNode.id, (n) => ({
                          ...n,
                          config: { ...n.config, title: e.target.value },
                        }))
                      }
                    />
                  </FormField>
                  <FormField label="Follow-up Type" htmlFor="fu-type">
                    <Select
                      id="fu-type"
                      value={String(selectedNode.config.followUpType ?? "SITE_VISIT")}
                      onChange={(e) =>
                        updateNode(selectedNode.id, (n) => ({
                          ...n,
                          config: { ...n.config, followUpType: e.target.value },
                        }))
                      }
                    >
                      <option value="CALL">CALL</option>
                      <option value="WHATSAPP">WHATSAPP</option>
                      <option value="EMAIL">EMAIL</option>
                      <option value="SITE_VISIT">SITE_VISIT</option>
                      <option value="MEETING">MEETING</option>
                    </Select>
                  </FormField>
                  <div className="grid grid-cols-2 gap-2">
                    <FormField label="Priority" htmlFor="fu-priority">
                      <Select
                        id="fu-priority"
                        value={String(selectedNode.config.priority ?? "HIGH")}
                        onChange={(e) =>
                          updateNode(selectedNode.id, (n) => ({
                            ...n,
                            config: { ...n.config, priority: e.target.value },
                          }))
                        }
                      >
                        <option value="LOW">LOW</option>
                        <option value="MEDIUM">MEDIUM</option>
                        <option value="HIGH">HIGH</option>
                        <option value="URGENT">URGENT</option>
                      </Select>
                    </FormField>
                    <FormField label="Due Hours" htmlFor="fu-hours">
                      <Input
                        id="fu-hours"
                        type="number"
                        min={1}
                        max={720}
                        value={Number(selectedNode.config.dueHoursFromNow ?? 24)}
                        onChange={(e) =>
                          updateNode(selectedNode.id, (n) => ({
                            ...n,
                            config: { ...n.config, dueHoursFromNow: Number(e.target.value || 24) },
                          }))
                        }
                      />
                    </FormField>
                  </div>
                </div>
              )}

              {/* CRM Note / Notify / Recommend */}
              {selectedNode.type === "CRM_ADD_NOTE" && (
                <FormField label="Lead Activity Note" htmlFor="crm-note-input">
                  <textarea
                    id="crm-note-input"
                    rows={3}
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700"
                    value={String(selectedNode.config.note ?? "")}
                    onChange={(e) =>
                      updateNode(selectedNode.id, (n) => ({
                        ...n,
                        config: { ...n.config, note: e.target.value },
                      }))
                    }
                  />
                </FormField>
              )}

              {selectedNode.type === "CRM_NOTIFY_USER" && (
                <FormField label="Notification Message" htmlFor="crm-notify-input">
                  <textarea
                    id="crm-notify-input"
                    rows={3}
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700"
                    value={String(selectedNode.config.message ?? "")}
                    onChange={(e) =>
                      updateNode(selectedNode.id, (n) => ({
                        ...n,
                        config: { ...n.config, message: e.target.value },
                      }))
                    }
                  />
                </FormField>
              )}

              {selectedNode.type === "CRM_RECOMMEND_PROPERTIES" && (
                <FormField label="Max Property Matches" htmlFor="crm-rec-max">
                  <Input
                    id="crm-rec-max"
                    type="number"
                    min={1}
                    max={10}
                    value={Number(selectedNode.config.maxMatches ?? 3)}
                    onChange={(e) =>
                      updateNode(selectedNode.id, (n) => ({
                        ...n,
                        config: { ...n.config, maxMatches: Number(e.target.value || 3) },
                      }))
                    }
                  />
                </FormField>
              )}

              {/* WhatsApp Nodes */}
              {(selectedNode.type === "WHATSAPP_SEND_TEMPLATE" ||
                selectedNode.type === "WHATSAPP_SEND_MESSAGE") && (
                <div className="space-y-3">
                  {selectedNode.type === "WHATSAPP_SEND_TEMPLATE" ? (
                    <FormField label="WhatsApp Template" htmlFor="wa-template-select">
                      <Select
                        id="wa-template-select"
                        value={String(selectedNode.config.templateId ?? "")}
                        onChange={(e) =>
                          updateNode(selectedNode.id, (n) => ({
                            ...n,
                            config: {
                              ...n.config,
                              templateId: e.target.value || undefined,
                              templatePurpose: e.target.value ? undefined : "WELCOME",
                            },
                          }))
                        }
                      >
                        <option value="">Default Purpose Template (WELCOME)</option>
                        {catalog.whatsappTemplates.map((tpl) => (
                          <option key={tpl.id} value={tpl.id}>
                            {tpl.name} ({tpl.status})
                          </option>
                        ))}
                      </Select>
                    </FormField>
                  ) : (
                    <FormField label="WhatsApp Message Body" htmlFor="wa-msg-body">
                      <textarea
                        id="wa-msg-body"
                        rows={3}
                        className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700"
                        value={String(selectedNode.config.message ?? "")}
                        onChange={(e) =>
                          updateNode(selectedNode.id, (n) => ({
                            ...n,
                            config: { ...n.config, message: e.target.value },
                          }))
                        }
                      />
                    </FormField>
                  )}
                </div>
              )}

              {/* Email Nodes */}
              {(selectedNode.type === "EMAIL_SEND_TEMPLATE" ||
                selectedNode.type === "EMAIL_DRAFT_OR_SEND") && (
                <div className="space-y-3">
                  {selectedNode.type === "EMAIL_SEND_TEMPLATE" ? (
                    <FormField label="Email Template" htmlFor="email-template-select">
                      <Select
                        id="email-template-select"
                        value={String(selectedNode.config.templateId ?? "")}
                        onChange={(e) =>
                          updateNode(selectedNode.id, (n) => ({
                            ...n,
                            config: {
                              ...n.config,
                              templateId: e.target.value || undefined,
                              templatePurpose: e.target.value ? undefined : "WELCOME",
                            },
                          }))
                        }
                      >
                        <option value="">Default Purpose Template (WELCOME)</option>
                        {catalog.emailTemplates.map((tpl) => (
                          <option key={tpl.id} value={tpl.id}>
                            {tpl.name} ({tpl.status})
                          </option>
                        ))}
                      </Select>
                    </FormField>
                  ) : (
                    <>
                      <FormField label="Email Subject" htmlFor="email-subject">
                        <Input
                          id="email-subject"
                          value={String(selectedNode.config.subject ?? "")}
                          onChange={(e) =>
                            updateNode(selectedNode.id, (n) => ({
                              ...n,
                              config: { ...n.config, subject: e.target.value },
                            }))
                          }
                        />
                      </FormField>
                      <FormField label="Email Body" htmlFor="email-body">
                        <textarea
                          id="email-body"
                          rows={3}
                          className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700"
                          value={String(selectedNode.config.bodyText ?? "")}
                          onChange={(e) =>
                            updateNode(selectedNode.id, (n) => ({
                              ...n,
                              config: { ...n.config, bodyText: e.target.value },
                            }))
                          }
                        />
                      </FormField>
                    </>
                  )}
                </div>
              )}

              {/* Voice Call Node */}
              {selectedNode.type === "VOICE_START_OUTBOUND_CALL" && (
                <FormField label="Voice Agent Language" htmlFor="voice-lang">
                  <Select
                    id="voice-lang"
                    value={String(selectedNode.config.language ?? "en")}
                    onChange={(e) =>
                      updateNode(selectedNode.id, (n) => ({
                        ...n,
                        config: { ...n.config, language: e.target.value },
                      }))
                    }
                  >
                    <option value="en">English (en)</option>
                    <option value="ta">Tamil (ta)</option>
                    <option value="bilingual">Bilingual (EN + TA)</option>
                  </Select>
                </FormField>
              )}

              {/* Approval Gate & Expiration Settings */}
              {(selectedNode.type.startsWith("WHATSAPP_") ||
                selectedNode.type.startsWith("EMAIL_") ||
                selectedNode.type === "VOICE_START_OUTBOUND_CALL" ||
                selectedNode.type === "CAMPAIGN_APPROVAL") && (
                <div className="space-y-2.5 rounded border border-slate-200 bg-slate-50 p-2.5">
                  {selectedNode.type !== "CAMPAIGN_APPROVAL" && (
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-800">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedNode.config.requireHumanApproval)}
                        onChange={(e) =>
                          updateNode(selectedNode.id, (n) => ({
                            ...n,
                            config: { ...n.config, requireHumanApproval: e.target.checked },
                          }))
                        }
                      />
                      Require Human Approval Gate
                    </label>
                  )}
                  <FormField
                    label="Approval Expiration (Hours, 1..336)"
                    htmlFor="approval-expiry-hrs"
                  >
                    <Input
                      id="approval-expiry-hrs"
                      type="number"
                      min={1}
                      max={336}
                      value={Number(
                        selectedNode.config.approvalExpiryHours ??
                          (selectedNode.type === "CAMPAIGN_APPROVAL" ? 72 : 24)
                      )}
                      onChange={(e) =>
                        updateNode(selectedNode.id, (n) => ({
                          ...n,
                          config: {
                            ...n.config,
                            approvalExpiryHours: Number(
                              e.target.value || (selectedNode.type === "CAMPAIGN_APPROVAL" ? 72 : 24)
                            ),
                          },
                        }))
                      }
                    />
                  </FormField>
                  <p className="flex items-start gap-1.5 text-[10px] text-slate-600">
                    <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0 text-amber-600" />
                    <span>
                      {selectedNode.type === "CAMPAIGN_APPROVAL"
                        ? "Approval decisions are stored in Stage 7 WorkflowApproval."
                        : "SIMULATED provider only. Consent, opt-out, DND, hours, and suppression are revalidated at execution time."}
                    </span>
                  </p>
                </div>
              )}

              {/* Outgoing Connections Manager */}
              <div className="space-y-2 border-t border-slate-200 pt-3">
                <span className="text-xs font-semibold text-slate-700">
                  Outgoing Connections
                </span>
                {edges.filter((e) => e.source === selectedNode.id).length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    No outgoing branches. Use a branch chip on the node card or select target below.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {edges
                      .filter((e) => e.source === selectedNode.id)
                      .map((edge) => {
                        const target = nodes.find((n) => n.id === edge.target);
                        return (
                          <div
                            key={edge.id}
                            className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px]"
                          >
                            <span className="truncate text-slate-800">
                              <strong className="uppercase text-slate-600">
                                {formatHandleLabel(edge.sourceHandle)}:
                              </strong>{" "}
                              {target?.label ?? edge.target}
                            </span>
                            <button
                              type="button"
                              aria-label="Remove edge"
                              onClick={() => deleteEdge(edge.id)}
                              className="text-slate-400 hover:text-red-600"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        );
                      })}
                  </div>
                )}

                {nodes.some((n) => n.id !== selectedNode.id && n.type !== "TRIGGER") && (
                  <div className="space-y-1.5 pt-1">
                    {getAllowedHandles(selectedNode.type).map((handle) => (
                      <Select
                        key={handle}
                        aria-label={`Connect ${formatHandleLabel(handle)} to`}
                        value=""
                        onChange={(e) => {
                          if (e.target.value) {
                            addEdge(selectedNode.id, e.target.value, handle);
                          }
                        }}
                      >
                        <option value="">+ Connect {formatHandleLabel(handle)}…</option>
                        {nodes
                          .filter((n) => n.id !== selectedNode.id && n.type !== "TRIGGER")
                          .map((candidate) => (
                            <option key={candidate.id} value={candidate.id}>
                              {candidate.label}
                            </option>
                          ))}
                      </Select>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
