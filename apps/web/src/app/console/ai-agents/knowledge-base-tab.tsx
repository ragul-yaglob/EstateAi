"use client";

import * as React from "react";
import { Database, FileUp, RefreshCw, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { FormField } from "@/components/ui/form-field";
import { Panel, PanelContent, PanelDescription, PanelHeader, PanelTitle } from "@/components/ui/card";
import {
  DataTableContainer,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui/table";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { formatTimestamp } from "@/lib/utils";
import type { KnowledgeDocItem, KnowledgeSearchMatch } from "./ai-agents-types";

interface KnowledgeBaseTabProps {
  initialDocs: KnowledgeDocItem[];
  canManageAgents: boolean;
  companyId: string;
  isSuperAdmin: boolean;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

export function KnowledgeBaseTab({
  initialDocs,
  canManageAgents,
  companyId,
  isSuperAdmin,
  onError,
  onSuccess,
}: KnowledgeBaseTabProps) {
  const [docs, setDocs] = React.useState<KnowledgeDocItem[]>(initialDocs);
  const [matches, setMatches] = React.useState<KnowledgeSearchMatch[]>([]);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [searching, setSearching] = React.useState(false);
  const [syncingProps, setSyncingProps] = React.useState(false);
  const [submittingDoc, setSubmittingDoc] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<KnowledgeDocItem | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  const [docForm, setDocForm] = React.useState({
    title: "",
    sourceType: "COMPANY_FAQ",
    mimeType: "text/plain",
    contentText: "",
  });

  React.useEffect(() => {
    setDocs(initialDocs);
  }, [initialDocs]);

  async function refreshDocs(q = searchQuery) {
    setSearching(true);
    try {
      const qs = new URLSearchParams();
      if (isSuperAdmin) qs.set("companyId", companyId);
      if (q.trim()) qs.set("q", q.trim());
      const res = await fetch(`/api/v1/ai-agents/knowledge?${qs.toString()}`);
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        onError(payload?.error?.message ?? "Failed to query knowledge base.");
        return;
      }
      setDocs(payload.data.items ?? []);
      setMatches(payload.data.searchMatches ?? []);
    } catch {
      onError("Network error while querying knowledge base.");
    } finally {
      setSearching(false);
    }
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 60_000) {
      onError("Supported text knowledge files are capped at 60 KB / 50,000 characters.");
      return;
    }
    const ext = file.name.toLowerCase();
    const detectedMime = ext.endsWith(".json")
      ? "application/json"
      : ext.endsWith(".csv")
        ? "text/csv"
        : ext.endsWith(".md") || ext.endsWith(".markdown")
          ? "text/markdown"
          : "text/plain";
    const text = await file.text();
    setDocForm((prev) => ({
      ...prev,
      title: prev.title.trim() ? prev.title : file.name.replace(/\.[^.]+$/, ""),
      mimeType: detectedMime,
      contentText: text.slice(0, 50_000),
    }));
  }

  async function handleIngest(e: React.FormEvent) {
    e.preventDefault();
    if (!canManageAgents) return;
    setSubmittingDoc(true);
    try {
      const res = await fetch("/api/v1/ai-agents/knowledge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId } : {}),
          ...docForm,
        }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        onError(payload?.error?.message ?? "Failed to index knowledge document.");
        return;
      }
      setDocForm({ title: "", sourceType: "COMPANY_FAQ", mimeType: "text/plain", contentText: "" });
      const flaggedCount = Number(payload.data.injectionFlaggedChunks ?? 0);
      onSuccess(
        payload.data.deduplicated
          ? "Document already indexed (deduplicated by content hash)."
          : `Document indexed (${payload.data.document.chunkCount} chunks)${
              flaggedCount > 0 ? `; ${flaggedCount} chunk(s) quarantined as untrusted directives` : "."
            }`
      );
      await refreshDocs();
    } catch {
      onError("Network error while indexing knowledge document.");
    } finally {
      setSubmittingDoc(false);
    }
  }

  async function handleSyncProperties() {
    if (!canManageAgents) return;
    setSyncingProps(true);
    try {
      const res = await fetch("/api/v1/ai-agents/knowledge/sync-properties", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isSuperAdmin ? { companyId } : {}),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        onError(payload?.error?.message ?? "Property catalog sync failed.");
        return;
      }
      const d = payload.data;
      onSuccess(
        `Synced ${d.availableCount} AVAILABLE properties (${d.indexedCount} updated, ${d.archivedStaleCount} stale archived).`
      );
      await refreshDocs();
    } catch {
      onError("Network error while syncing available properties.");
    } finally {
      setSyncingProps(false);
    }
  }

  async function handleDeleteConfirmed() {
    if (!deleteTarget || !canManageAgents) return;
    setDeleting(true);
    try {
      const qs = isSuperAdmin ? `?companyId=${companyId}` : "";
      const res = await fetch(`/api/v1/ai-agents/knowledge/${deleteTarget.id}${qs}`, {
        method: "DELETE",
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        onError(payload?.error?.message ?? "Failed to delete document.");
        return;
      }
      onSuccess(`Deleted "${deleteTarget.title}" and its indexed FTS chunks.`);
      setDeleteTarget(null);
      await refreshDocs();
    } catch {
      onError("Network error while deleting document.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-col gap-3 rounded-md border border-sky-200 bg-sky-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="text-xs text-sky-900">
          <span className="font-semibold">PostgreSQL Full-Text Retrieval (FTS + GIN):</span>{" "}
          Stage 8 retrieval uses tenant-isolated <span className="font-mono">tsvector</span> search.
          Semantic vector embeddings (<span className="font-mono">vector(384)</span>) are reserved
          and deferred to Stage 9.
        </div>
        {canManageAgents && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={syncingProps}
            onClick={handleSyncProperties}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Sync AVAILABLE Properties
          </Button>
        )}
      </div>

      <div className="grid min-w-0 gap-6 lg:grid-cols-12">
        {canManageAgents && (
          <Panel className="min-w-0 lg:col-span-5">
            <PanelHeader>
              <PanelTitle>Add Knowledge Document</PanelTitle>
              <PanelDescription>
                Upload or paste tenant FAQs, brochures, policies, CSV specs, or JSON catalogs.
              </PanelDescription>
            </PanelHeader>
            <PanelContent>
              <form onSubmit={handleIngest} className="space-y-3">
                <FormField label="Import Text File (.txt, .md, .csv, .json)" htmlFor="kb-file-upload">
                  <div className="flex items-center gap-2">
                    <Input
                      id="kb-file-upload"
                      type="file"
                      accept=".txt,.md,.markdown,.csv,.json,text/plain,text/markdown,text/csv,application/json"
                      onChange={handleFileSelect}
                    />
                  </div>
                </FormField>

                <FormField label="Document Title" htmlFor="kb-title" required>
                  <Input
                    id="kb-title"
                    required
                    minLength={2}
                    maxLength={200}
                    value={docForm.title}
                    onChange={(e) => setDocForm((f) => ({ ...f, title: e.target.value }))}
                    placeholder="e.g. OMR Phase II Handover & RERA Policy"
                  />
                </FormField>

                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField label="Source Type" htmlFor="kb-source-type">
                    <Select
                      id="kb-source-type"
                      value={docForm.sourceType}
                      onChange={(e) => setDocForm((f) => ({ ...f, sourceType: e.target.value }))}
                    >
                      <option value="COMPANY_FAQ">COMPANY_FAQ</option>
                      <option value="POLICY">POLICY</option>
                      <option value="BROCHURE">BROCHURE</option>
                      <option value="PROPERTY_CATALOG">PROPERTY_CATALOG</option>
                      <option value="CUSTOM_TEXT">CUSTOM_TEXT</option>
                    </Select>
                  </FormField>

                  <FormField label="Format" htmlFor="kb-mime-type">
                    <Select
                      id="kb-mime-type"
                      value={docForm.mimeType}
                      onChange={(e) => setDocForm((f) => ({ ...f, mimeType: e.target.value }))}
                    >
                      <option value="text/plain">Plain Text</option>
                      <option value="text/markdown">Markdown</option>
                      <option value="text/csv">CSV</option>
                      <option value="application/json">JSON</option>
                    </Select>
                  </FormField>
                </div>

                <FormField
                  label="Document Content"
                  htmlFor="kb-content"
                  required
                  hint="Min 10 characters, max 50,000. PII is scrubbed automatically."
                >
                  <textarea
                    id="kb-content"
                    required
                    rows={5}
                    minLength={10}
                    maxLength={50000}
                    value={docForm.contentText}
                    onChange={(e) => setDocForm((f) => ({ ...f, contentText: e.target.value }))}
                    className="w-full rounded border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-700 focus:outline-none focus:ring-1 focus:ring-blue-700"
                    placeholder="Paste property FAQ, payment schedule terms, RERA details..."
                  />
                </FormField>

                <Button type="submit" className="w-full" loading={submittingDoc}>
                  <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                  Index Document Chunks
                </Button>
              </form>
            </PanelContent>
          </Panel>
        )}

        <div className={canManageAgents ? "min-w-0 space-y-4 lg:col-span-7" : "min-w-0 space-y-4 lg:col-span-12"}>
          <Panel>
            <PanelHeader>
              <PanelTitle>Search Indexed Knowledge (FTS)</PanelTitle>
              <PanelDescription>
                Verify exact PostgreSQL full-text retrieval results scoped to this tenant.
              </PanelDescription>
            </PanelHeader>
            <PanelContent className="space-y-3">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void refreshDocs();
                }}
                className="flex flex-col gap-2 sm:flex-row"
              >
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search indexed knowledge (e.g. Adyar, RERA, 3BHK)..."
                />
                <Button type="submit" variant="secondary" loading={searching}>
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  Search FTS
                </Button>
              </form>

              {searchQuery.trim() && (
                <div className="space-y-2 rounded border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    FTS Matches ({matches.length})
                  </div>
                  {matches.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No matching indexed chunks found. Agents receive an empty set and will never fabricate answers.
                    </p>
                  ) : (
                    matches.map((m) => (
                      <div key={m.chunkId} className="rounded border border-slate-200 bg-white p-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900">{m.title}</span>
                          <div className="flex items-center gap-1.5">
                            <Badge variant="neutral">{m.sourceType}</Badge>
                            {m.injectionFlagged && <Badge variant="danger">UNTRUSTED DIRECTIVE QUARANTINED</Badge>}
                            <span className="font-mono text-[11px] text-slate-500">
                              rank={m.rank.toFixed(3)}
                            </span>
                          </div>
                        </div>
                        <p className="mt-1.5 text-xs text-slate-700">{m.chunkText}</p>
                      </div>
                    ))
                  )}
                </div>
              )}
            </PanelContent>
          </Panel>

          <DataTableContainer>
            {docs.length === 0 ? (
              <EmptyState
                icon={Database}
                title="No knowledge documents indexed"
                description="Add tenant FAQs, policies, or sync AVAILABLE properties to ground AI agent answers."
              />
            ) : (
              <Table>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>Document</TableHeaderCell>
                    <TableHeaderCell>Source</TableHeaderCell>
                    <TableHeaderCell>Status</TableHeaderCell>
                    <TableHeaderCell>Chunks</TableHeaderCell>
                    <TableHeaderCell>Indexed At</TableHeaderCell>
                    {canManageAgents && <TableHeaderCell className="text-right">Action</TableHeaderCell>}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {docs.map((doc) => (
                    <TableRow key={doc.id}>
                      <TableCell>
                        <div className="font-medium text-slate-900">{doc.title}</div>
                        <div className="font-mono text-[11px] text-slate-400">
                          {doc.id.slice(0, 8)}
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <Badge variant="neutral">{doc.sourceType}</Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <Badge
                          variant={
                            doc.status === "INDEXED"
                              ? "success"
                              : doc.status === "FAILED"
                                ? "danger"
                                : "warning"
                          }
                        >
                          {doc.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap font-mono tabular-nums">
                        {doc.chunkCount}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs text-slate-600">
                        {doc.indexedAt ? formatTimestamp(doc.indexedAt) : "Pending"}
                      </TableCell>
                      {canManageAgents && (
                        <TableCell className="whitespace-nowrap text-right">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setDeleteTarget(doc)}
                            aria-label={`Delete ${doc.title}`}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-red-700" />
                          </Button>
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </DataTableContainer>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete Knowledge Document"
        description={`Are you sure you want to delete "${deleteTarget?.title ?? ""}"? All indexed FTS chunks for this document will be permanently removed.`}
        confirmLabel="Delete Document"
        variant="danger"
        loading={deleting}
        onConfirm={handleDeleteConfirmed}
      />
    </div>
  );
}
