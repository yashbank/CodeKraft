"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { KeyRoundIcon, PlusIcon, ShieldCheckIcon } from "lucide-react";
import { toast } from "sonner";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupCard } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApprovalGateNotice, Banner } from "../Banner";
import { DataToolbar, ToolbarField } from "../DataToolbar";
import { EmptyState } from "../EmptyState";
import { UsersIcon } from "lucide-react";
import {
  changeAdminRole,
  createPartner,
  inviteAdmin,
  removeAdmin,
  updatePartner,
} from "@/modules/users/admin-mutations";
import {
  isTempId,
  mergeOptimistic,
  optimisticReducer,
  TEMP_ID_PREFIX,
} from "@/lib/admin/optimistic-rows";
import { SuccessMark } from "../SuccessMark";
import { formatDateTime, initials } from "../format";
import { AccessDialog, type AccessTarget } from "./AccessDialog";
import { PageHeader } from "../PageHeader";
import { Field } from "../RichTextField";
import { RowActions } from "../RowActions";
import type { AdminRole, AdminUserRow } from "../types";

const ROLE_FILTER_ANY = "all";

const ROLE_LABEL: Record<AdminRole, string> = {
  super_admin: "Super Admin",
  admin: "Admin",
  staff: "Staff",
};
const ROLE_SUMMARY: Record<AdminRole, string> = {
  super_admin:
    "Everything: settings, all products, all partners, all leads, legal pages, admin users.",
  admin: "Own products, own share, assigned leads and queries; cannot change settings.",
  staff:
    "Day-to-day operations: catalog, content, orders, invoices, delivery, leads, queries, customers. No settings, finance approvals or admin users.",
};

export interface AdminUsersProps {
  users: AdminUserRow[];
  currentUserId: string;
  approvers: string[];
  approvalsHref: string;
  productHref: string;
  auditHref: string;
}

/**
 * SCR-ADM-31 — admin users & roles: <2 active admins warning, table with role/partner/TOTP/status,
 * invite dialog with permission summaries (dual-approved), last-Super-Admin rule on role change /
 * removal, partner details sheet and the self-service Security (TOTP) dialog.
 */
export function AdminUsers({
  users,
  currentUserId,
  approvers,
  approvalsHref,
  productHref,
  auditHref,
}: AdminUsersProps) {
  const router = useRouter();
  const [inviteOpen, setInviteOpen] = React.useState(false);
  const [invitePartner, setInvitePartner] = React.useState(false);
  const [inviteRole, setInviteRole] = React.useState<AdminRole>("admin");
  const [inviteSubmitting, setInviteSubmitting] = React.useState(false);
  const [inviteDone, setInviteDone] = React.useState(false);
  // Synchronous guard: two fast clicks/Enter presses can both pass a `disabled` state check.
  const inviteLock = React.useRef(false);
  const [pending, dispatch] = React.useReducer(optimisticReducer<AdminUserRow>, []);
  const [partnerBusy, setPartnerBusy] = React.useState<string | null>(null);
  const [partnerOverride, setPartnerOverride] = React.useState<
    Record<string, AdminUserRow["partner"]>
  >({});
  const [access, setAccess] = React.useState<AccessTarget | "customer" | null>(null);
  const [securityOpen, setSecurityOpen] = React.useState(false);
  const [partnerSheet, setPartnerSheet] = React.useState<AdminUserRow | null>(null);
  const [partnerSubmitting, setPartnerSubmitting] = React.useState(false);
  const [confirm, setConfirm] = React.useState<{
    kind: "role" | "remove";
    user: AdminUserRow;
  } | null>(null);
  const [confirmRole, setConfirmRole] = React.useState<AdminRole>("admin");
  const [confirmSubmitting, setConfirmSubmitting] = React.useState(false);
  const [reveal, setReveal] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const [roleFilter, setRoleFilter] = React.useState<AdminRole | typeof ROLE_FILTER_ANY>(
    ROLE_FILTER_ANY,
  );

  React.useEffect(() => {
    if (!inviteDone) return;
    const t = setTimeout(() => {
      setInviteOpen(false);
      setInviteDone(false);
    }, 1000);
    return () => clearTimeout(t);
  }, [inviteDone]);

  const rows = mergeOptimistic(users, pending).map((u) =>
    partnerOverride[u.id] && !u.partner ? { ...u, partner: partnerOverride[u.id] } : u,
  );
  const filteredUsers = rows.filter((u) => {
    if (roleFilter !== ROLE_FILTER_ANY && u.role !== roleFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
  });

  function openConfirm(kind: "role" | "remove", user: AdminUserRow) {
    setConfirmRole(user.role === "admin" ? "super_admin" : "admin");
    setConfirm({ kind, user });
  }

  async function handleInviteSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (inviteLock.current) return;
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const partnerName = String(form.get("partnerName") ?? "").trim();
    if (!email) {
      toast.error("Email is required.");
      return;
    }
    if (invitePartner && !partnerName) {
      toast.error("Partner display name is required.");
      return;
    }
    inviteLock.current = true;
    setInviteSubmitting(true);
    // Optimistic row: shown now, re-keyed to the approval id on success, removed on failure.
    const tempId = `${TEMP_ID_PREFIX}${crypto.randomUUID()}`;
    dispatch({
      type: "add",
      row: {
        id: tempId,
        name: (invitePartner && partnerName) || email.split("@")[0] || email,
        email,
        role: inviteRole,
        totp: false,
        status: "invited",
      },
    });
    // A network failure rejects the server action instead of returning `{ ok: false }`.
    const result = await inviteAdmin({
      email,
      role: inviteRole,
      ...(invitePartner ? { partner: { displayName: partnerName } } : {}),
    }).catch(() => ({
      ok: false as const,
      error: { message: "Couldn't reach the server. Check your connection and try again." },
    }));
    inviteLock.current = false;
    setInviteSubmitting(false);
    if (!result.ok) {
      dispatch({ type: "rollback", tempId });
      toast.error(result.error.message);
      return;
    }
    dispatch({ type: "settle", tempId, id: result.data.approvalRequestId });
    toast.success(
      result.data.warning === "fewer_than_two_admins"
        ? "Invite approval requested — this will still leave fewer than two active admins."
        : "Invite approval requested",
    );
    setInviteDone(true);
    setInvitePartner(false);
    router.refresh();
  }

  async function handleMakePartner(u: AdminUserRow) {
    if (partnerBusy) return;
    setPartnerBusy(u.id);
    const result = await createPartner({ userId: u.id });
    setPartnerBusy(null);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    const p = result.data.partner;
    setPartnerOverride((o) => ({
      ...o,
      [u.id]: { id: p.id, displayName: p.displayName, activeShares: 0, active: p.active },
    }));
    toast.success(`${p.displayName} added as a partner`);
    router.refresh();
  }

  async function handleConfirmSubmit() {
    if (!confirm) return;
    setConfirmSubmitting(true);
    const result =
      confirm.kind === "remove"
        ? await removeAdmin({ userId: confirm.user.id })
        : await changeAdminRole({ userId: confirm.user.id, role: confirmRole });
    setConfirmSubmitting(false);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success(
      result.data.warning === "fewer_than_two_admins"
        ? "Approval requested — this will leave fewer than two active admins."
        : "Approval requested",
    );
    setConfirm(null);
    router.refresh();
  }

  async function handlePartnerSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!partnerSheet?.partner) return;
    const form = new FormData(e.currentTarget);
    const displayName = String(form.get("displayName") ?? "").trim();
    const active = form.get("active") === "on";
    setPartnerSubmitting(true);
    const result = await updatePartner({
      partnerId: partnerSheet.partner.id,
      displayName,
      active,
    });
    setPartnerSubmitting(false);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success("Partner updated");
    setPartnerSheet(null);
    router.refresh();
  }
  const activeAdmins = users.filter(
    (u) => u.status === "active" && (u.role === "admin" || u.role === "super_admin"),
  );
  const superAdmins = users.filter((u) => u.status === "active" && u.role === "super_admin");

  return (
    <>
      <PageHeader
        title="Admin users"
        description="Invite admins, change roles, remove access and maintain partner records. Every change is dual-approved."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setSecurityOpen(true)}>
              <KeyRoundIcon aria-hidden /> Security (my TOTP)
            </Button>
            <Button variant="outline" size="sm" onClick={() => setAccess("customer")}>
              Invite customer
            </Button>
            <Button size="sm" onClick={() => setInviteOpen(true)}>
              <PlusIcon aria-hidden /> Invite admin
            </Button>
          </>
        }
      />
      {activeAdmins.length < 2 ? (
        <Banner tone="warning" className="mb-4">
          Only one active admin — dual-approval actions (publish, splits, refunds, payouts,
          adjustments) cannot be executed until a second admin is active.
        </Banner>
      ) : null}
      <section
        aria-label="Login verification"
        data-testid="admin-verification"
        className="mb-4 rounded-lg border border-border bg-surface p-4"
      >
        <h2 className="text-body font-medium">Login verification</h2>
        <p className="mb-3 text-body-sm text-fg-muted">
          Before removing an old super admin, confirm each new one is ready: email verified, able to
          sign in, and signed in at least once. Read-only.
        </p>
        <ul className="divide-y divide-border text-body-sm">
          {rows
            .filter((u) => u.status !== "invited" && u.verification)
            .map((u) => (
              <li
                key={u.id}
                data-testid="verification-row"
                data-email={u.email}
                data-verified={u.verification?.verified ? "yes" : "no"}
                className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between"
              >
                <span className="min-w-0 break-words">
                  <span className="font-medium">{u.name}</span>{" "}
                  <span className="text-fg-muted">{u.email}</span>
                  <span className="block text-caption text-fg-muted">
                    {ROLE_LABEL[u.role]} · Partner: {u.partner ? "yes" : "no"}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={u.verification?.emailVerified ? "success" : "warning"} size="sm">
                    Email {u.verification?.emailVerified ? "verified" : "not verified"}
                  </Badge>
                  <Badge tone={u.verification?.canSignIn ? "success" : "warning"} size="sm">
                    {u.verification?.canSignIn
                      ? `Sign-in: ${u.verification.signInMethods.join(" + ")}`
                      : "Cannot sign in"}
                  </Badge>
                  <Badge tone={u.verification?.hasSignedIn ? "success" : "warning"} size="sm">
                    {u.lastSignInAt
                      ? `Last sign-in ${formatDateTime(u.lastSignInAt)}`
                      : "Never signed in"}
                  </Badge>
                </span>
              </li>
            ))}
        </ul>
      </section>
      <DataToolbar
        searchId="admin-users-search"
        searchPlaceholder="Name or email…"
        searchValue={search}
        onSearchChange={setSearch}
        filters={
          <ToolbarField id="admin-users-role" label="Role">
            <Select
              value={roleFilter}
              onValueChange={(v) => setRoleFilter(v as AdminRole | typeof ROLE_FILTER_ANY)}
            >
              <SelectTrigger id="admin-users-role" size="sm" className="w-36">
                <SelectValue placeholder="Any" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ROLE_FILTER_ANY}>Any role</SelectItem>
                {(["super_admin", "admin", "staff"] as AdminRole[]).map((r) => (
                  <SelectItem key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </ToolbarField>
        }
      />
      {filteredUsers.length === 0 ? (
        <EmptyState icon={UsersIcon} title="No admin users match" />
      ) : (
        <div className="rounded-lg border border-border bg-surface">
          <Table>
            <TableCaption className="sr-only">Admin users</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>User</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Partner</TableHead>
                <TableHead>TOTP</TableHead>
                <TableHead>Last sign-in</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-12">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredUsers.map((u) => {
                const lastSuper = u.role === "super_admin" && superAdmins.length === 1;
                return (
                  <TableRow key={u.id} className={isTempId(u.id) ? "ck-row-added" : undefined}>
                    <TableCell>
                      <span className="flex items-center gap-3">
                        <Avatar>
                          <AvatarFallback>{initials(u.name)}</AvatarFallback>
                        </Avatar>
                        <span>
                          <span className="block font-medium">
                            {u.name}
                            {u.id === currentUserId ? (
                              <span className="text-fg-muted"> (you)</span>
                            ) : null}
                          </span>
                          <span className="block text-caption text-fg-muted">{u.email}</span>
                        </span>
                      </span>
                    </TableCell>
                    <TableCell>
                      <Badge
                        tone={
                          u.role === "super_admin"
                            ? "accent"
                            : u.role === "admin"
                              ? "info"
                              : "neutral"
                        }
                      >
                        {ROLE_LABEL[u.role]}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {partnerBusy === u.id ? (
                        <span className="text-fg-muted">Adding…</span>
                      ) : u.partner ? (
                        <button
                          type="button"
                          className="text-left hover:text-accent-text"
                          onClick={() => setPartnerSheet(u)}
                        >
                          {u.partner.displayName}
                          <span className="block text-caption text-fg-muted">
                            {u.partner.activeShares} active shares
                          </span>
                        </button>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell>
                      {u.totp ? (
                        <Badge tone="success" size="sm">
                          <ShieldCheckIcon aria-hidden /> Enabled
                        </Badge>
                      ) : (
                        <Badge tone="warning" size="sm">
                          Not set up
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-fg-muted">
                      {u.lastSignInAt ? formatDateTime(u.lastSignInAt) : "—"}
                    </TableCell>
                    <TableCell>
                      <span className="flex flex-wrap gap-1">
                        <Badge
                          tone={
                            u.status === "active"
                              ? "success"
                              : u.status === "invited"
                                ? "info"
                                : "warning"
                          }
                          size="sm"
                        >
                          {u.status === "pending_change"
                            ? "Pending change"
                            : u.status.charAt(0).toUpperCase() + u.status.slice(1)}
                        </Badge>
                        {u.pendingApprovalId ? (
                          <Link href={approvalsHref}>
                            <Badge tone="warning" size="sm">
                              approval
                            </Badge>
                          </Link>
                        ) : null}
                      </span>
                    </TableCell>
                    <TableCell>
                      {isTempId(u.id) ? (
                        <span className="text-caption text-fg-muted">Saving…</span>
                      ) : (
                        <RowActions
                          label={`Actions for ${u.name}`}
                          actions={[
                            {
                              label: "Change role",
                              onSelect: () => openConfirm("role", u),
                            },
                            {
                              label: "Make partner",
                              onSelect: () => void handleMakePartner(u),
                              disabled:
                                Boolean(u.partner) ||
                                u.role === "staff" ||
                                u.status === "invited" ||
                                partnerBusy !== null,
                            },
                            {
                              label: "Edit partner details",
                              onSelect: () => setPartnerSheet(u),
                              disabled: !u.partner,
                            },
                            {
                              label: "Link / temporary password…",
                              onSelect: () => setAccess({ userId: u.id, label: u.name }),
                              disabled: u.status === "invited" || u.id === currentUserId,
                            },
                            {
                              label: "Revoke sessions",
                              disabled: true,
                              separatorBefore: true,
                            },
                            {
                              label: "Delete account…",
                              destructive: true,
                              onSelect: () => openConfirm("remove", u),
                              disabled: lastSuper,
                            },
                          ]}
                        />
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="mt-3 text-caption text-fg-muted">
        Revoke sessions is currently disabled. Invited admins get a link after the invite is
        approved: use Link / temporary password.
      </p>
      <p className="mt-1 text-caption text-fg-muted">
        Removing the last Super Admin is not allowed. A partner holding active shares must have
        ownership reassigned first (
        <Link href={productHref} className="text-accent-text hover:underline">
          product editor › Ownership
        </Link>
        ).{" "}
        <Link href={auditHref} className="text-accent-text hover:underline">
          Audit trail
        </Link>
        .
      </p>

      <AccessDialog
        open={access !== null}
        onOpenChange={(o) => !o && setAccess(null)}
        target={access === "customer" ? null : access}
      />

      <Dialog
        open={inviteOpen}
        onOpenChange={(o) => (inviteSubmitting ? undefined : setInviteOpen(o))}
      >
        <DialogContent size="md">
          <form onSubmit={handleInviteSubmit}>
            <DialogHeader>
              <DialogTitle>Invite admin</DialogTitle>
              <DialogDescription>
                The other admin(s) must approve before the invite is sent. The email mentions the
                admin host and recommends TOTP.
              </DialogDescription>
            </DialogHeader>
            {inviteDone ? (
              <SuccessMark>Invite sent for approval</SuccessMark>
            ) : (
              <>
                <Field id="inv-email" label="Email" required>
                  <Input id="inv-email" name="email" type="email" required aria-required />
                </Field>
                <fieldset className="space-y-2">
                  <legend className="text-body-sm font-semibold">Role *</legend>
                  <RadioGroup
                    value={inviteRole}
                    onValueChange={(v) => {
                      setInviteRole(v as AdminRole);
                      if (v === "staff") setInvitePartner(false);
                    }}
                    className="grid gap-2"
                  >
                    {(["super_admin", "admin", "staff"] as AdminRole[]).map((r) => (
                      <RadioGroupCard key={r} value={r}>
                        <span className="text-body font-semibold">{ROLE_LABEL[r]}</span>
                        <span className="text-caption text-fg-muted">{ROLE_SUMMARY[r]}</span>
                      </RadioGroupCard>
                    ))}
                  </RadioGroup>
                </fieldset>
                {inviteRole !== "staff" ? (
                  <div className="flex items-center gap-2">
                    <Switch
                      id="inv-partner"
                      checked={invitePartner}
                      onCheckedChange={setInvitePartner}
                    />
                    <Label htmlFor="inv-partner">Also a partner</Label>
                  </div>
                ) : null}
                {invitePartner ? (
                  <Field id="inv-partner-name" label="Partner display name" required>
                    <Input id="inv-partner-name" name="partnerName" required aria-required />
                  </Field>
                ) : null}
                <ApprovalGateNotice approvers={approvers} what="Inviting an admin" />
                <DialogFooter>
                  <DialogClose asChild>
                    <Button type="button" variant="ghost" disabled={inviteSubmitting}>
                      Cancel
                    </Button>
                  </DialogClose>
                  <Button type="submit" loading={inviteSubmitting}>
                    Request approval
                  </Button>
                </DialogFooter>
              </>
            )}
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirm?.kind === "remove"
                ? `Delete ${confirm.user.name} permanently?`
                : `Change role of ${confirm?.user.name}?`}
            </DialogTitle>
            <DialogDescription>
              {confirm?.user.role === "super_admin" && superAdmins.length === 1
                ? "Removing the last Super Admin is not allowed."
                : confirm?.user.partner &&
                    confirm.user.partner.activeShares > 0 &&
                    confirm.kind === "remove"
                  ? "This partner holds active shares — reassign ownership first."
                  : activeAdmins.length <= 2 && confirm?.kind === "remove"
                    ? "This leaves fewer than two admin-class users; dual-approval actions will be blocked until another admin is active."
                    : confirm?.kind === "remove"
                      ? "Another admin must approve. The account is then deleted for good: sign-in, partner record and role are removed, and anything they created moves to the approving admin. The email address can be invited again later."
                      : "Another admin must approve this change."}
            </DialogDescription>
          </DialogHeader>
          {confirm?.kind === "role" ? (
            <Field id="role-new" label="New role">
              <RadioGroup
                value={confirmRole}
                onValueChange={(v) => setConfirmRole(v as AdminRole)}
                className="grid gap-2"
              >
                {(["super_admin", "admin", "staff"] as AdminRole[]).map((r) => (
                  <RadioGroupCard key={r} value={r}>
                    <span className="text-body font-semibold">{ROLE_LABEL[r]}</span>
                    <span className="text-caption text-fg-muted">{ROLE_SUMMARY[r]}</span>
                  </RadioGroupCard>
                ))}
              </RadioGroup>
            </Field>
          ) : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost">Cancel</Button>
            </DialogClose>
            <Button
              variant={confirm?.kind === "remove" ? "destructive" : "primary"}
              loading={confirmSubmitting}
              disabled={Boolean(
                confirm &&
                ((confirm.user.role === "super_admin" && superAdmins.length === 1) ||
                  (confirm.kind === "remove" &&
                    confirm.user.partner &&
                    confirm.user.partner.activeShares > 0)),
              )}
              onClick={handleConfirmSubmit}
            >
              Request approval
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Sheet open={partnerSheet !== null} onOpenChange={(o) => !o && setPartnerSheet(null)}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Partner details</SheetTitle>
            <SheetDescription>
              Bank details are encrypted at rest; revealing them is audited.
            </SheetDescription>
          </SheetHeader>
          <form id="partner-form" className="space-y-4 px-4" onSubmit={handlePartnerSubmit}>
            <Field id="pt-name" label="Display name" required>
              <Input
                id="pt-name"
                name="displayName"
                key={partnerSheet?.id}
                defaultValue={partnerSheet?.partner?.displayName}
                required
              />
            </Field>
            <p className="text-caption text-fg-muted">Bank details are read-only.</p>
            <Field id="pt-acct" label="Account number">
              <span className="flex gap-2">
                <Input
                  id="pt-acct"
                  readOnly
                  disabled
                  value={reveal ? "0012 9876 5432" : "•••• •••• 5432"}
                  className="font-mono"
                />
                <Button
                  type="button"
                  variant="secondary"
                  disabled
                  aria-pressed={reveal}
                  onClick={() => setReveal((v) => !v)}
                >
                  {reveal ? "Hide" : "Reveal"}
                </Button>
              </span>
            </Field>
            <Field id="pt-ifsc" label="IFSC">
              <Input
                id="pt-ifsc"
                readOnly
                disabled
                defaultValue="HDFC0000123"
                className="font-mono"
              />
            </Field>
            <Field id="pt-bank" label="Bank name">
              <Input id="pt-bank" readOnly disabled defaultValue="HDFC Bank" />
            </Field>
            <div className="flex items-center gap-2">
              <Switch
                id="pt-active"
                name="active"
                key={`active-${partnerSheet?.id}`}
                defaultChecked={partnerSheet?.partner?.active ?? true}
              />
              <Label htmlFor="pt-active">Active</Label>
            </div>
          </form>
          <SheetFooter className="flex-row justify-end gap-2">
            <Button variant="ghost" onClick={() => setPartnerSheet(null)}>
              Cancel
            </Button>
            <Button type="submit" form="partner-form" loading={partnerSubmitting}>
              Save
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Dialog open={securityOpen} onOpenChange={setSecurityOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Security</DialogTitle>
            <DialogDescription>
              Set up TOTP with your authenticator app. Backup codes download once; store them
              somewhere safe — each works once.
            </DialogDescription>
          </DialogHeader>
          <Banner tone="info">
            TOTP setup requires password confirmation. The controls below are currently disabled.
          </Banner>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[160px_1fr]">
            <div
              className="grid size-40 place-items-center rounded-md bg-inverse-fg text-caption text-inverse"
              aria-label="TOTP QR code (white tile)"
            >
              QR
            </div>
            <div className="space-y-3">
              <Field id="totp-secret" label="Manual secret">
                <Input
                  id="totp-secret"
                  readOnly
                  value="JBSW Y3DP EHPK 3PXP"
                  className="font-mono"
                />
              </Field>
              <Field id="totp-code" label="Confirm code" required>
                <Input
                  id="totp-code"
                  inputMode="numeric"
                  maxLength={6}
                  className="w-40 font-mono text-[20px] tracking-widest"
                />
              </Field>
              <p className="text-caption text-fg-muted">
                Active session: Safari · macOS · 103.21.xx.4 · since 06:02 IST
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" disabled>
              Disable TOTP
            </Button>
            <Button variant="secondary" disabled>
              Download backup codes
            </Button>
            <Button disabled>Enable TOTP</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
