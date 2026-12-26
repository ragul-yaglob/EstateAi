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

interface TeamInvitationItem {
  id: string;
  email: string;
  fullName: string;
  role: string;
  expiresAt: string;
  createdAt: string;
}

interface TeamManagerProps {
  initialMembers: TeamMemberItem[];
  initialInvitations: TeamInvitationItem[];
  canManage: boolean;
  currentUserId: string;
  companyId: string;
  isSuperAdmin: boolean;
}

export function TeamManager({
  initialMembers,
  initialInvitations,
  canManage,
  currentUserId,
  companyId,
  isSuperAdmin,
}: TeamManagerProps) {
  const [members, setMembers] = React.useState<TeamMemberItem[]>(initialMembers);
  const [invitations, setInvitations] =
    React.useState<TeamInvitationItem[]>(initialInvitations);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [confirmTarget, setConfirmTarget] = React.useState<TeamMemberItem | null>(null);
  const [invitationToRevoke, setInvitationToRevoke] =
    React.useState<TeamInvitationItem | null>(null);
  const [resetTarget, setResetTarget] = React.useState<TeamMemberItem | null>(null);
  const [roleTarget, setRoleTarget] = React.useState<{
    member: TeamMemberItem;
    role: "COMPANY_ADMIN" | "SALES_MANAGER" | "SALES_REP";
  } | null>(null);
  const [resetUrl, setResetUrl] = React.useState<string | null>(null);
  const [resetLinkCopied, setResetLinkCopied] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [inviteUrl, setInviteUrl] = React.useState<string | null>(null);
  const [linkCopied, setLinkCopied] = React.useState(false);

  const [fullName, setFullName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [role, setRole] = React.useState<"COMPANY_ADMIN" | "SALES_MANAGER" | "SALES_REP">(
    "SALES_REP"
  );

  async function refreshMembers() {
    const qs = isSuperAdmin ? `?companyId=${encodeURIComponent(companyId)}` : "";
    try {
      const res = await fetch(`/api/v1/team${qs}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data?.error?.message ?? "Failed to refresh team members.");
      }
      setMembers(data.data.members);
      setInvitations(data.data.invitations);
    } catch (refreshError) {
      setError(
        refreshError instanceof Error
          ? refreshError.message
          : "Failed to refresh team members."
      );
    }
  }

  async function handleCreateInvitation(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const qs = isSuperAdmin ? `?companyId=${encodeURIComponent(companyId)}` : "";
      const res = await fetch(`/api/v1/team${qs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fullName, email, role }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to create invitation.");
        return;
      }

      setInviteUrl(payload.data.inviteUrl);
      setLinkCopied(false);
      setFullName("");
      setEmail("");
      await refreshMembers();
    } catch {
      setError("Unable to reach the server. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyInviteLink() {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setLinkCopied(true);
      setError(null);
    } catch {
      setError("Clipboard access was denied. Select and copy the invitation link manually.");
    }
  }

  async function handleRevokeInvitation() {
    if (!invitationToRevoke) return;
    setSubmitting(true);
    setError(null);
    try {
      const qs = isSuperAdmin ? `?companyId=${encodeURIComponent(companyId)}` : "";
      const res = await fetch(
        `/api/v1/team/invitations/${invitationToRevoke.id}${qs}`,
        { method: "DELETE" }
      );
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to revoke invitation.");
        return;
      }
      setInvitationToRevoke(null);
      await refreshMembers();
    } catch {
      setError("Unable to revoke this invitation. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleIssuePasswordReset(member: TeamMemberItem) {
    setSubmitting(true);
    setError(null);
    try {
      const qs = isSuperAdmin ? `?companyId=${encodeURIComponent(companyId)}` : "";
      const res = await fetch(`/api/v1/team/${member.id}/password-reset${qs}`, {
        method: "POST",
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to create a password reset link.");
        return;
      }
      setResetTarget(member);
      setResetUrl(payload.data.resetUrl);
      setResetLinkCopied(false);
    } catch {
      setError("Unable to create a password reset link. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyResetLink() {
    if (!resetUrl) return;
    try {
      await navigator.clipboard.writeText(resetUrl);
      setResetLinkCopied(true);
      setError(null);
    } catch {
      setError("Clipboard access was denied. Select and copy the reset link manually.");
    }
  }

  async function handleToggleSuspend() {
    if (!confirmTarget) return;
    setSubmitting(true);
    setError(null);
    const nextStatus = confirmTarget.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";

    try {
      const qs = isSuperAdmin ? `?companyId=${encodeURIComponent(companyId)}` : "";
      const res = await fetch(`/api/v1/team/${confirmTarget.id}${qs}`, {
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
    } catch {
      setError("Unable to update this team member. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleChangeRole() {
    if (!roleTarget) return;
    setSubmitting(true);
    setError(null);
    try {
      const qs = isSuperAdmin ? `?companyId=${encodeURIComponent(companyId)}` : "";
      const res = await fetch(`/api/v1/team/${roleTarget.member.id}${qs}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: roleTarget.role }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) {
        setError(payload?.error?.message ?? "Failed to update team member role.");
        return;
      }
      setRoleTarget(null);
      await refreshMembers();
    } catch {
      setError("Unable to update this team member role. Please try again.");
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
              Invite Team Member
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
                    {canManage && member.role !== "COMPANY_OWNER" && !isSelf ? (
                      <Select
                        aria-label={`Role for ${member.fullName}`}
                        value={member.role}
                        disabled={submitting}
                        onChange={(event) => {
                          const nextRole = event.target.value as
                            | "COMPANY_ADMIN"
                            | "SALES_MANAGER"
                            | "SALES_REP";
                          if (nextRole !== member.role) setRoleTarget({ member, role: nextRole });
                        }}
                      >
                        <option value="SALES_REP">SALES_REP</option>
                        <option value="SALES_MANAGER">SALES_MANAGER</option>
                        <option value="COMPANY_ADMIN">COMPANY_ADMIN</option>
                      </Select>
                    ) : (
                      <Badge variant="info">{member.role}</Badge>
                    )}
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
                        <div className="flex justify-end gap-2">
                          {member.status === "ACTIVE" && (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => void handleIssuePasswordReset(member)}
                              disabled={submitting}
                            >
                              Reset Password
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => setConfirmTarget(member)}
                          >
                            {member.status === "ACTIVE" ? "Suspend" : "Activate"}
                          </Button>
                        </div>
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

      {invitations.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Pending Invitations</h2>
          <DataTableContainer>
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Invitee</TableHeaderCell>
                  <TableHeaderCell>Role</TableHeaderCell>
                  <TableHeaderCell>Expires</TableHeaderCell>
                  {canManage && <TableHeaderCell className="text-right">Actions</TableHeaderCell>}
                </TableRow>
              </TableHead>
              <TableBody>
                {invitations.map((invitation) => (
                  <TableRow key={invitation.id}>
                    <TableCell>
                      <div className="font-medium text-slate-900">{invitation.fullName}</div>
                      <div className="text-[11px] text-slate-500">{invitation.email}</div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="info">{invitation.role}</Badge>
                    </TableCell>
                    <TableCell className="font-mono text-[11px] text-slate-500">
                      {formatTimestamp(invitation.expiresAt)}
                    </TableCell>
                    {canManage && (
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => setInvitationToRevoke(invitation)}
                        >
                          Revoke
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </DataTableContainer>
        </section>
      )}

      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          setCreateOpen(open);
          if (!open) {
            setInviteUrl(null);
            setLinkCopied(false);
            setError(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Invite Team Member</DialogTitle>
            <DialogDescription>
              Create a single-use, seven-day invitation. The link is not emailed; share it through
              your approved secure channel.
            </DialogDescription>
          </DialogHeader>
          {inviteUrl ? (
            <div className="space-y-3.5">
              <p className="text-sm text-slate-600">
                Copy this link now. The raw invitation link is shown only once.
              </p>
              <Input aria-label="Invitation link" value={inviteUrl} readOnly />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={handleCopyInviteLink}>
                  {linkCopied ? "Copied" : "Copy Link"}
                </Button>
                <Button type="button" onClick={() => setCreateOpen(false)}>
                  Done
                </Button>
              </div>
            </div>
          ) : (
          <form onSubmit={handleCreateInvitation} className="space-y-3.5">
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
                Create Invitation
              </Button>
            </DialogFooter>
          </form>
          )}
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

      <ConfirmDialog
        open={invitationToRevoke !== null}
        onOpenChange={(open) => {
          if (!open) setInvitationToRevoke(null);
        }}
        title={`Revoke invitation for ${invitationToRevoke?.email ?? "this user"}?`}
        description="The invitation link will stop working immediately."
        confirmLabel="Revoke Invitation"
        variant="danger"
        loading={submitting}
        onConfirm={handleRevokeInvitation}
      />

      <ConfirmDialog
        open={roleTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRoleTarget(null);
        }}
        title={`Change ${roleTarget?.member.fullName ?? "team member"}’s role?`}
        description={`This changes their access immediately to ${roleTarget?.role ?? "the selected role"}. The change is tenant-scoped and recorded in the audit log.`}
        confirmLabel="Update Role"
        variant="primary"
        loading={submitting}
        onConfirm={handleChangeRole}
      />

      <Dialog
        open={resetTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setResetTarget(null);
            setResetUrl(null);
            setResetLinkCopied(false);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Password reset link</DialogTitle>
            <DialogDescription>
              Share this single-use, two-hour link with {resetTarget?.fullName} through your
              approved secure channel. It is not emailed and will not be shown again.
            </DialogDescription>
          </DialogHeader>
          {resetUrl && (
            <div className="space-y-3.5">
              <Input aria-label="Password reset link" value={resetUrl} readOnly />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={handleCopyResetLink}>
                  {resetLinkCopied ? "Copied" : "Copy Link"}
                </Button>
                <Button type="button" onClick={() => setResetTarget(null)}>
                  Done
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
