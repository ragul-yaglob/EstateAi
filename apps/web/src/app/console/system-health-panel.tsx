"use client";

import * as React from "react";
import { RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Panel,
  PanelContent,
  PanelDescription,
  PanelHeader,
  PanelTitle,
} from "@/components/ui/card";

interface HealthPayload {
  service: string;
  status: string;
  timestamp: string;
  dependencies?: {
    database: "connected" | "unavailable";
    aiService: {
      reachable: boolean;
      status: string;
    };
  };
}

export function SystemHealthPanel() {
  const [health, setHealth] = React.useState<HealthPayload | null>(null);
  const [loading, setLoading] = React.useState(true);

  const loadHealth = React.useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/v1/ready", { cache: "no-store" });
      const payload = await response.json();
      if (payload?.data) {
        setHealth(payload.data);
      }
    } catch {
      setHealth(null);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  return (
    <Panel>
      <PanelHeader>
        <div>
          <PanelTitle>Infrastructure & Service Health</PanelTitle>
          <PanelDescription>
            Live dependency verification across Web API, PostgreSQL, and Python AI Backend.
          </PanelDescription>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          loading={loading}
          onClick={loadHealth}
        >
          {!loading && <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
          Refresh
        </Button>
      </PanelHeader>
      <PanelContent>
        <div className="divide-y divide-slate-200 text-xs">
          <div className="flex items-center justify-between py-2.5">
            <div>
              <p className="font-medium text-slate-900">Next.js Application & API Gateway</p>
              <p className="text-slate-500">Auth, RBAC, Tenant Validation & Outbox</p>
            </div>
            <Badge variant="success">ONLINE</Badge>
          </div>

          <div className="flex items-center justify-between py-2.5">
            <div>
              <p className="font-medium text-slate-900">PostgreSQL + pgvector</p>
              <p className="text-slate-500">Primary multi-tenant store with RLS</p>
            </div>
            {!health?.dependencies ? (
              <Badge variant={health?.status === "ready" ? "success" : "neutral"}>
                {health?.status === "ready" ? "READY" : "CHECKING"}
              </Badge>
            ) : health.dependencies.database === "connected" ? (
              <Badge variant="success">CONNECTED</Badge>
            ) : (
              <Badge variant="danger">UNAVAILABLE</Badge>
            )}
          </div>

          <div className="flex items-center justify-between py-2.5">
            <div>
              <p className="font-medium text-slate-900">Python FastAPI AI Backend</p>
              <p className="text-slate-500">LangGraph, Ollama, Embeddings & ML workers</p>
            </div>
            {!health?.dependencies ? (
              <Badge variant="neutral">ADMIN ONLY</Badge>
            ) : health.dependencies.aiService?.reachable ? (
              <Badge
                variant={
                  health.dependencies.aiService.status === "ok" ? "success" : "warning"
                }
              >
                {health.dependencies.aiService.status.toUpperCase()}
              </Badge>
            ) : (
              <Badge variant="warning">OFFLINE</Badge>
            )}
          </div>
        </div>
      </PanelContent>
    </Panel>
  );
}
