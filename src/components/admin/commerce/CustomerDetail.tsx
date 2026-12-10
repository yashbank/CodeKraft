"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { BadgeCheckIcon } from "lucide-react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ActivityTimeline } from "../ActivityTimeline";
import { Banner } from "../Banner";
import { Gauge } from "../charts/Gauge";
import { formatDate, formatDateTime, initials, timeAgo } from "../format";
import { useAdminMoney } from "../AdminCurrency";
import { KeyValue } from "../KeyValue";
import { MoneyCell } from "../MoneyCell";
import { Field } from "../RichTextField";
import { RowActions } from "../RowActions";
import { StatTile } from "../StatTile";
import { AccessDialog } from "../system/AccessDialog";
import type { CustomerDetailData } from "../types";
import { grantEntitlementManual } from "@/modules/entitlements/admin-mutations";
import {
  deleteCustomer,
  markCustomerEmailVerified,
  reinstateCustomer,
  sendMagicLink,
  suspendCustomer,
  updateCustomerNotes,
} from "@/modules/users/admin-mutations";

export interface CustomerDetailProps {
  data: CustomerDetailData;
  now: string;
  orderHref: string;
  queriesHref: string;
  quotesHref: string;
  newOrderHref: string;
  auditHref: string;
  /** Holds `customers.delete` (super admins): shows the permanent delete button. */
  canDelete?: boolean;
  /** Where to go after a delete. */
  listHref?: string;
}

/**
 * SCR-ADM-11 — customer record: header card with tags and status controls, tabs (Overview,
 * Orders, Entitlements, Queries, Activity), side cards for notes/billing/preferences/flags, and
 * the manual grant dialog with a mandatory reason.
 */
export function CustomerDetail({
  data,
  now,
  orderHref,
  queriesHref,
  quotesHref,
  newOrderHref,
  auditHref,
  canDelete = false,
  listHref = "/admin/customers",
}: CustomerDetailProps) {
  const { inr, money, original } = useAdminMoney();
  const router = useRouter();
  const c = data.customer;
  const [tags, setTags] = React.useState(c.tags);
  const [newTag, setNewTag] = React.useState("");
  const [grantOpen, setGrantOpen] = React.useState(false);
  const [accessOpen, setAccessOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [grantOffering, setGrantOffering] = React.useState(data.offeringOptions[0]?.id ?? "");
  const [grantMonths, setGrantMonths] = React.useState("lifetime");
  const [grantSubmitting, setGrantSubmitting] = React.useState(false);
  const [notesSaved, setNotesSaved] = React.useState("Saved");
  const [statusDialogOpen, setStatusDialogOpen] = React.useState(false);
  const [statusReason, setStatusReason] = React.useState("");
  const [statusSubmitting, setStatusSubmitting] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [deleteConfirm, setDeleteConfirm] = React.useState("");
  const [deleteSubmitting, setDeleteSubmitting] = React.useState(false);
  const deleted = c.status === "deleted";
  const suspending = c.status !== "suspended";

  async function submitGrant() {
    setGrantSubmitting(true);
    const result = await grantEntitlementManual({
      userId: c.id,
      offeringId: grantOffering,
      accessMonths: grantMonths === "lifetime" ? null : Number(grantMonths),
      reason: reason.trim(),
    });
    setGrantSubmitting(false);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success(`Access granted to ${c.name}`);
    setGrantOpen(false);
    setReason("");
    router.refresh();
  }

  async function persistTags(next: string[]) {
    const result = await updateCustomerNotes({ userId: c.id, tags: next });
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    router.refresh();
  }

  async function saveNotes(value: string) {
    setNotesSaved("Saving…");
    const result = await updateCustomerNotes({ userId: c.id, internalNotes: value });
    if (!result.ok) {
      toast.error(result.error.message);
      setNotesSaved("Not saved");
      return;
    }
    setNotesSaved("Saved");
  }

  async function handleSendMagicLink() {
    const result = await sendMagicLink({ userId: c.id, kind: "magic" });
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success(`One-time login link sent to ${result.data.sentTo} · expires in 15 min`);
  }

  async function handleMarkVerified() {
    const result = await markCustomerEmailVerified({
      userId: c.id,
      reason: "Manual verification by admin",
    });
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success(`${c.name} marked as verified`);
    router.refresh();
  }

  async function confirmStatusChange() {
    if (statusReason.trim().length === 0) {
      toast.error("A reason is required.");
      return;
    }
    setStatusSubmitting(true);
    const input = { userId: c.id, reason: statusReason.trim() };
    const result = suspending ? await suspendCustomer(input) : await reinstateCustomer(input);
    setStatusSubmitting(false);

    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success(`${c.name} ${suspending ? "suspended" : "reinstated"}`);
    setStatusDialogOpen(false);
    setStatusReason("");
    router.refresh();
  }

  async function confirmDelete() {
    setDeleteSubmitting(true);
    const result = await deleteCustomer({ userId: c.id });
    setDeleteSubmitting(false);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success(`${c.name} deleted`);
    setDeleteOpen(false);
    router.push(listHref);
    router.refresh();
  }

  return (
    <>
      <AccessDialog
        open={accessOpen}
        onOpenChange={setAccessOpen}
        target={{ userId: c.id, label: c.name }}
      />
      <section
        aria-label="Customer header"
        className="mb-6 rounded-lg border border-border bg-surface p-5"
      >
        <div className="flex flex-wrap items-start gap-4">
          <Avatar size="lg">
            <AvatarFallback>{initials(c.name)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1 space-y-1">
            <h1 className="flex items-center gap-2 text-h2">
              {c.name}
              {c.verified ? (
                <>
                  <BadgeCheckIcon aria-hidden className="size-5 text-success" />
                  <span className="sr-only">verified</span>
                </>
              ) : null}
              <StatusBadge kind="users.status" value={c.status} />
            </h1>
            <p className="text-body-sm text-fg-muted">
              {c.email}
              {data.phone ? ` · ${data.phone}` : ""} · {c.country}
              {c.company ? ` · ${c.company}` : ""}
            </p>
            <p className="text-caption text-fg-muted">
              Joined {formatDate(c.joinedAt)} · last seen{" "}
              {c.lastSeenAt ? timeAgo(c.lastSeenAt, now) : "—"}
              {c.anonymisedAt ? ` · anonymised ${formatDate(c.anonymisedAt)}` : ""}
            </p>
            <ul className="flex flex-wrap items-center gap-1.5" aria-label="Tags">
              {tags.map((t) => (
                <li key={t}>
                  <Badge tone="neutral" className="gap-1 pr-1">
                    {t}
                    <button
                      type="button"
                      aria-label={`Remove tag ${t}`}
                      onClick={() => {
                        const next = tags.filter((x) => x !== t);
                        setTags(next);
                        void persistTags(next);
                      }}
                      className="grid size-4 place-items-center rounded-full hover:bg-danger-soft hover:text-danger"
                    >
                      ×
                    </button>
                  </Badge>
                </li>
              ))}
              <li>
                <Label htmlFor="cust-new-tag" className="sr-only">
                  Add tag
                </Label>
                <Input
                  id="cust-new-tag"
                  value={newTag}
                  onChange={(e) => setNewTag(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && newTag.trim()) {
                      const next = [...tags, newTag.trim()];
                      setTags(next);
                      setNewTag("");
                      void persistTags(next);
                    }
                    if (e.key === "Backspace" && newTag === "" && tags.length > 0) {
                      const next = tags.slice(0, -1);
                      setTags(next);
                      void persistTags(next);
                    }
                  }}
                  placeholder="Add tag"
                  className="h-6 w-28 min-w-[7rem] px-2 text-caption"
                  disabled={deleted}
                />
              </li>
            </ul>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={deleted}
              onClick={() => setAccessOpen(true)}
            >
              Reset link / password
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={deleted}
              onClick={() => void handleSendMagicLink()}
            >
              Send one-time login link
            </Button>
            {!c.verified && (
              <Button
                variant="outline"
                size="sm"
                disabled={deleted}
                onClick={() => void handleMarkVerified()}
              >
                Mark email verified
              </Button>
            )}
            <Button
              variant={c.status === "suspended" ? "secondary" : "destructive"}
              size="sm"
              disabled={deleted}
              onClick={() => {
                setStatusReason("");
                setStatusDialogOpen(true);
              }}
            >
              {c.status === "suspended" ? "Reinstate" : "Suspend"}
            </Button>
            {canDelete ? (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  setDeleteConfirm("");
                  setDeleteOpen(true);
                }}
              >
                Delete permanently
              </Button>
            ) : null}
            <RowActions
              label="More customer actions"
              actions={[
                {
                  label: "New quote",
                  href: `${quotesHref}?${new URLSearchParams({ customerId: c.id, title: `Custom quote for ${c.name}` }).toString()}`,
                  disabled: deleted,
                },
                { label: "New manual order", href: newOrderHref, disabled: deleted },
                {
                  label: "New lead",
                  href: `/admin/leads?${new URLSearchParams({
                    prefillName: c.name,
                    prefillEmail: c.email,
                    ...(c.company ? { prefillCompany: c.company } : {}),
                  }).toString()}`,
                  disabled: deleted,
                },
                {
                  label: "Grant access",
                  onSelect: () => setGrantOpen(true),
                  // Manual entitlement grants need `modules/entitlements` wired (out of this
                  // phase's scope, see the phase report) -- the dialog opens read-only below.
                  disabled: true,
                },
                { label: "Export data", separatorBefore: true },
              ]}
            />
          </div>
        </div>
        {data.flags.suspensionReason ? (
          <Banner tone="warning" className="mt-4">
            Suspended: {data.flags.suspensionReason}
          </Banner>
        ) : null}
        {data.flags.chargeback ? (
          <Banner tone="danger" className="mt-4">
            Chargeback flagged.
          </Banner>
        ) : null}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <Tabs defaultValue="overview">
            <TabsList>
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="orders">Orders ({data.orders.length})</TabsTrigger>
              <TabsTrigger value="entitlements">
                Entitlements ({data.entitlements.length})
              </TabsTrigger>
              <TabsTrigger value="queries">Queries ({data.queries.length})</TabsTrigger>
              <TabsTrigger value="activity">Activity</TabsTrigger>
            </TabsList>
            <TabsContent value="overview" className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <StatTile label="Lifetime spend" value={inr(data.stats.lifetimeSpendInr)} />
                <StatTile label="Orders" value={data.stats.orders} />
                <StatTile label="Active entitlements" value={data.stats.activeEntitlements} />
                <StatTile label="Open queries" value={data.stats.openQueries} />
              </div>
              <div className="rounded-lg border border-border bg-surface p-4">
                <h2 className="mb-2 text-h4">Recent orders</h2>
                <ul className="divide-y divide-border text-body-sm">
                  {data.orders.slice(0, 5).map((o) => (
                    <li key={o.id} className="flex items-center justify-between gap-3 py-2">
                      <Link href={orderHref} className="font-mono text-accent-text hover:underline">
                        {o.number}
                      </Link>
                      <span className="flex-1 truncate text-fg-muted">{o.items.join(", ")}</span>
                      <span className="font-mono tnum">
                        {money(o.total)}
                        {original(o.total) ? ` · charged ${original(o.total)}` : ""}
                      </span>
                      <StatusBadge kind="orders.status" value={o.status} size="sm" />
                    </li>
                  ))}
                  {data.orders.length === 0 ? (
                    <li className="py-2 text-fg-muted">No orders yet</li>
                  ) : null}
                </ul>
              </div>
              <div className="rounded-lg border border-border bg-surface p-4">
                <h2 className="mb-2 text-h4">Active entitlements</h2>
                <ul className="divide-y divide-border text-body-sm">
                  {data.entitlements
                    .filter((e) => e.status === "active")
                    .slice(0, 5)
                    .map((e) => (
                      <li key={e.id} className="flex items-center justify-between gap-3 py-2">
                        <span>
                          {e.product} · <span className="text-fg-muted">{e.offering}</span>
                        </span>
                        <StatusBadge kind="entitlements.delivery_type" value={e.type} size="sm" />
                      </li>
                    ))}
                </ul>
              </div>
            </TabsContent>
            <TabsContent value="orders">
              <div className="rounded-lg border border-border bg-surface">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Order</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Items</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead>Payment</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.orders.map((o) => (
                      <TableRow key={o.id}>
                        <TableCell>
                          <Link
                            href={orderHref}
                            className="font-mono text-accent-text hover:underline"
                          >
                            {o.number}
                          </Link>
                        </TableCell>
                        <TableCell className="text-fg-muted">{formatDate(o.placedAt)}</TableCell>
                        <TableCell>{o.items.join(", ")}</TableCell>
                        <TableCell>
                          <MoneyCell value={o.total} />
                        </TableCell>
                        <TableCell>
                          <StatusBadge kind="payments.status" value={o.payment.status} size="sm" />
                        </TableCell>
                        <TableCell>
                          <StatusBadge kind="orders.status" value={o.status} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </TabsContent>
            <TabsContent value="entitlements">
              <div className="rounded-lg border border-border bg-surface">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Product · offering</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Access</TableHead>
                      <TableHead>Downloads</TableHead>
                      <TableHead className="w-12">
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.entitlements.map((e) => (
                      <TableRow key={e.id}>
                        <TableCell>
                          {e.product} <span className="text-fg-muted">· {e.offering}</span>
                          {e.grantedManually ? (
                            <Badge tone="accent" size="sm" className="ml-2">
                              manual grant
                            </Badge>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          <StatusBadge kind="entitlements.delivery_type" value={e.type} size="sm" />
                        </TableCell>
                        <TableCell>
                          <StatusBadge kind="entitlements.status" value={e.status} size="sm" />
                        </TableCell>
                        <TableCell className="text-fg-muted">
                          {e.accessEnds ?? "Lifetime"}
                        </TableCell>
                        <TableCell className="font-mono tnum">
                          {e.downloadCap ? `${e.downloadsUsed ?? 0}/${e.downloadCap}` : "—"}
                        </TableCell>
                        <TableCell>
                          <RowActions
                            label={`Actions for ${e.product}`}
                            actions={[
                              { label: "Open order", href: orderHref },
                              { label: "Revoke", destructive: true },
                              { label: "Reset downloads", disabled: !e.downloadCap },
                              { label: "Extend" },
                              { label: "Cancel subscription", disabled: !e.subscription },
                            ]}
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </TabsContent>
            <TabsContent value="queries">
              <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
                {data.queries.map((q) => (
                  <li
                    key={q.id}
                    className="flex items-center justify-between gap-3 px-4 py-3 text-body-sm"
                  >
                    <Link href={queriesHref} className="font-medium hover:text-accent-text">
                      {q.subject}
                    </Link>
                    <StatusBadge kind="queries.status" value={q.status} size="sm" />
                  </li>
                ))}
                {data.queries.length === 0 ? (
                  <li className="px-4 py-3 text-body-sm text-fg-muted">No queries</li>
                ) : null}
              </ul>
            </TabsContent>
            <TabsContent value="activity" className="space-y-4">
              <Gauge
                value={data.chatUsage.today}
                max={data.chatUsage.cap}
                label="Chatbot messages today"
              />
              <div className="rounded-lg border border-border bg-surface p-4">
                <ActivityTimeline events={data.activity} />
              </div>
              <Button asChild variant="link" size="sm">
                <Link href={auditHref}>Full audit trail</Link>
              </Button>
            </TabsContent>
          </Tabs>
        </div>
        <aside className="space-y-4 lg:col-span-4">
          <section
            aria-label="Internal notes"
            className="rounded-lg border border-border bg-surface p-4"
          >
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-h4">Internal notes</h2>
              <span className="text-caption text-fg-muted" aria-live="polite">
                {notesSaved}
              </span>
            </div>
            <Label htmlFor="cust-notes" className="sr-only">
              Internal notes
            </Label>
            <Textarea
              id="cust-notes"
              defaultValue={data.notes}
              rows={5}
              onChange={() => setNotesSaved("Saving…")}
              onBlur={(e) => void saveNotes(e.target.value)}
              disabled={deleted}
            />
            <ul className="mt-2 text-caption text-fg-muted">
              {data.notesHistory.map((h) => (
                <li key={h.at}>
                  Edited by {h.by} · {formatDateTime(h.at)}
                </li>
              ))}
            </ul>
          </section>
          <section
            aria-label="Billing details"
            className="rounded-lg border border-border bg-surface p-4"
          >
            <h2 className="mb-2 text-h4">Billing details</h2>
            <KeyValue
              columns={1}
              items={[
                { label: "Bill to", value: data.billing.name },
                { label: "Address", value: data.billing.address },
                { label: "GSTIN", value: data.billing.gstin ?? "—", mono: true },
                { label: "Last used at checkout", value: formatDateTime(data.billing.lastUsedAt) },
              ]}
            />
          </section>
          <section
            aria-label="Preferences"
            className="rounded-lg border border-border bg-surface p-4"
          >
            <h2 className="mb-2 text-h4">Preferences</h2>
            <KeyValue
              columns={1}
              items={[
                { label: "Display currency", value: data.preferences.currency },
                { label: "Theme", value: data.preferences.theme },
                { label: "Email preferences", value: data.preferences.emailPrefs },
              ]}
            />
          </section>
        </aside>
      </div>

      <Dialog open={statusDialogOpen} onOpenChange={setStatusDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {suspending ? "Suspend" : "Reinstate"} {c.name}?
            </DialogTitle>
            <DialogDescription>
              {suspending
                ? "Suspending signs the customer out and blocks purchases, downloads and chat. Existing invoices remain."
                : "Reinstating restores purchases, downloads and chat access."}{" "}
              Add a reason (logged).
            </DialogDescription>
          </DialogHeader>
          <Field id="status-change-reason" label="Reason" required>
            <Textarea
              id="status-change-reason"
              rows={2}
              required
              aria-required
              value={statusReason}
              onChange={(e) => setStatusReason(e.target.value)}
            />
          </Field>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost" disabled={statusSubmitting}>
                Cancel
              </Button>
            </DialogClose>
            <Button
              variant={suspending ? "destructive" : "secondary"}
              onClick={() => void confirmStatusChange()}
              disabled={statusSubmitting}
            >
              {suspending ? "Suspend" : "Reinstate"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {c.name} permanently?</DialogTitle>
            <DialogDescription>
              This cannot be undone. The account, sign-ins, downloads and access are removed. Past
              orders and invoices stay for your records, without the customer attached. The email
              can be used again.
            </DialogDescription>
          </DialogHeader>
          <Field id="delete-customer-confirm" label={`Type ${c.email} to confirm`} required>
            <Input
              id="delete-customer-confirm"
              autoComplete="off"
              value={deleteConfirm}
              onChange={(e) => setDeleteConfirm(e.target.value)}
            />
          </Field>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost" disabled={deleteSubmitting}>
                Cancel
              </Button>
            </DialogClose>
            <Button
              variant="destructive"
              onClick={() => void confirmDelete()}
              disabled={deleteSubmitting || deleteConfirm.trim() !== c.email}
            >
              Delete permanently
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={grantOpen} onOpenChange={setGrantOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Grant access to {c.name}</DialogTitle>
            <DialogDescription>
              Grants access without an order. Logged to the audit log.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field id="grant-offering" label="Offering" required className="sm:col-span-2">
              <Select value={grantOffering} onValueChange={setGrantOffering}>
                <SelectTrigger id="grant-offering">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {data.offeringOptions.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="grant-access" label="Access" required>
              <Select value={grantMonths} onValueChange={setGrantMonths}>
                <SelectTrigger id="grant-access">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="lifetime">Lifetime</SelectItem>
                  <SelectItem value="12">12 months</SelectItem>
                  <SelectItem value="3">3 months</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field
              id="grant-reason"
              label="Reason"
              required
              className="sm:col-span-2"
              error={
                reason.trim() === ""
                  ? "A reason is mandatory and is written to the audit log."
                  : undefined
              }
            >
              <Textarea
                id="grant-reason"
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                aria-invalid={reason.trim() === ""}
                required
                aria-required
              />
            </Field>
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost">Cancel</Button>
            </DialogClose>
            <Button
              onClick={() => void submitGrant()}
              disabled={grantSubmitting || reason.trim() === "" || grantOffering === ""}
            >
              Grant access
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
