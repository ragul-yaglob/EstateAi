"use client";

import * as React from "react";
import { UserPlus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FormField } from "@/components/ui/form-field";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { ErrorBanner } from "@/components/patterns/error-banner";
import { formatTimestamp } from "@/lib/utils";

interface TeamMemberItem {
  id: string;
  email: string;
  fullName: string;
  role: string;
  status: string;
  lastLoginAt: string | null;
  createdAt: string;
}

interface TeamManagerProps {
  initialMembers: TeamMemberItem[];
  canManage: boolean;
  currentUserId: string;
}

export function TeamManager({
  initialMembers,
  canManage,
  currentUserId,
}: TeamManagerProps) {
  const [members, setMembers] = React.useState<TeamMemberItem[]>(initialMembers);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [confirmTarget, setConfirmTarget] = React.useState<TeamMemberItem | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  const [fullName, setFullName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [role, setRole] = React.useState<"COMPANY_ADMIN" | "SALES_MANAGER" | "SALES_REP">(
    "SALES_REP"
  );

  async function refreshMembers() {
    const res = await fetch("/api/v1/team", { cache: "no-store" });
    const data = await res.json();
    if (res.ok && data.ok) {
      setMembers(data.data.members);
    }
  }

  async function handleCreateMember(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const res = await fetch("/api/v1/team", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fullName, email, password, role }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to create team member.");
        return;
      }

      setCreateOpen(false);
      setFullName("");
      setEmail("");
      setPassword("");
      await refreshMembers();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleSuspend() {
    if (!confirmTarget) return;
    setSubmitting(true);
    setError(null);
    const nextStatus = confirmTarget.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";

    try {
      const res = await fetch(`/api/v1/team/${confirmTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to update team member.");
        return;
      }
      setConfirmTarget(null);
      await refreshMembers();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <PageHeader
        breadcrumb="Administration"
        title="Team & RBAC"
        description="Tenant-scoped user accounts, role assignments, and session access controls."
        actions={
          canManage ? (
            <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
              <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
              Add Team Member
            </Button>
          ) : undefined
        }
      />

      {error && (
        <div className="mb-4">
          <ErrorBanner message={error} />
        </div>
      )}

      <DataTableContainer>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>Member</TableHeaderCell>
              <TableHeaderCell>Role</TableHeaderCell>
              <TableHeaderCell>Status</TableHeaderCell>
              <TableHeaderCell>Last Login</TableHeaderCell>
              {canManage && <TableHeaderCell className="text-right">Actions</TableHeaderCell>}
            </TableRow>
          </TableHead>
          <TableBody>
            {members.map((member) => {
              const isOwner = member.role === "COMPANY_OWNER";
              const isSelf = member.id === currentUserId;
              return (
                <TableRow key={member.id}>
                  <TableCell>
                    <div className="font-medium text-slate-900">{member.fullName}</div>
                    <div className="text-[11px] text-slate-500">{member.email}</div>
                  </TableCell>
                  <TableCell>
                    <Badge variant="info">{member.role}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant={member.status === "ACTIVE" ? "success" : "danger"}>
                      {member.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-mono text-[11px] text-slate-500">
                    {member.lastLoginAt ? formatTimestamp(member.lastLoginAt) : "Never"}
                  </TableCell>
                  {canManage && (
                    <TableCell className="text-right">
                      {!isOwner && !isSelf ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => setConfirmTarget(member)}
                        >
                          {member.status === "ACTIVE" ? "Suspend" : "Activate"}
                        </Button>
                      ) : (
                        <span className="text-[11px] text-slate-400">Protected</span>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </DataTableContainer>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Team Member</DialogTitle>
            <DialogDescription>
              Provision a new user account bound strictly to your company tenant.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateMember} className="space-y-3.5">
            <FormField label="Full Name" htmlFor="tm-name" required>
              <Input
                id="tm-name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                minLength={2}
              />
            </FormField>
            <FormField label="Work Email" htmlFor="tm-email" required>
              <Input
                id="tm-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </FormField>
            <FormField
              label="Temporary Password"
              htmlFor="tm-password"
              hint="Minimum 10 characters."
              required
            >
              <Input
                id="tm-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={10}
              />
            </FormField>
            <FormField label="Role" htmlFor="tm-role" required>
              <Select
                id="tm-role"
                value={role}
                onChange={(e) =>
                  setRole(e.target.value as "COMPANY_ADMIN" | "SALES_MANAGER" | "SALES_REP")
                }
              >
                <option value="SALES_REP">SALES_REP</option>
                <option value="SALES_MANAGER">SALES_MANAGER</option>
                <option value="COMPANY_ADMIN">COMPANY_ADMIN</option>
              </Select>
            </FormField>
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setCreateOpen(false)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button type="submit" loading={submitting}>
                Create User
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmTarget !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmTarget(null);
        }}
        title={
          confirmTarget?.status === "ACTIVE"
            ? `Suspend ${confirmTarget.fullName}?`
            : `Reactivate ${confirmTarget?.fullName ?? "user"}?`
        }
        description={
          confirmTarget?.status === "ACTIVE"
            ? "Suspending this user immediately revokes all active sessions and prevents login."
            : "Reactivating this user restores login access with their assigned role."
        }
        confirmLabel={confirmTarget?.status === "ACTIVE" ? "Suspend User" : "Activate User"}
        variant={confirmTarget?.status === "ACTIVE" ? "danger" : "primary"}
        loading={submitting}
        onConfirm={handleToggleSuspend}
      />
    </div>
  );
}
