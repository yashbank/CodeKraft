"use client";

/**
 * Task detail: dialog on tablet/laptop, bottom sheet on phones. Tabs: Details, Budget & cuts,
 * Discussion, Files, Activity. Every field saves on its own (blur / toggle), optimistic where
 * cheap, and the panel refetches when the realtime stream reports a change to this task.
 */
import * as React from "react";
import type { z } from "zod";
import { AnimatePresence, motion } from "motion/react";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CalendarIcon,
  FileIcon,
  LinkIcon,
  Loader2Icon,
  PencilIcon,
  PlusIcon,
  RepeatIcon,
  SendIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/components/ui/_utils";
import { useIsMobile } from "@/components/ui/_use-mobile";
import { summarizeBudget } from "@/modules/workspace/budget";
import {
  wsAddChecklistItem,
  wsAddComment,
  wsAddLink,
  wsConfirmUpload,
  wsDeleteAttachment,
  wsDeleteChecklistItem,
  wsDeleteComment,
  wsDeleteTask,
  wsEditComment,
  wsGetTask,
  wsMarkRead,
  wsRequestUpload,
  wsSetCosts,
  wsSetSplits,
  wsSignalTyping,
  wsUpdateChecklistItem,
  wsUpdateTask,
} from "@/modules/workspace/admin-mutations";
import {
  COST_KINDS,
  TASK_STATUSES,
  type TaskStatus,
  type WsTaskDetail,
  type updateTaskInput,
} from "@/modules/workspace/types";
import {
  CommitInput,
  Field,
  MoneyInput,
  NativeSelect,
  PAYMENT_META,
  PRIORITY_META,
  STATUS_META,
  fieldClass,
  timeAgo,
} from "./fields";
import { AnimatedNumber, HoldButton, Initials, IosToggle, Segmented } from "./primitives";
import { fmtMoney, useWs } from "./use-workspace";

const TRIGGER = "flex-none px-2.5 text-body-sm sm:px-3";

type Tab = "details" | "budget" | "discussion" | "files" | "activity";
type Patch = z.output<typeof updateTaskInput>;

export function TaskPanel({
  taskId,
  onClose,
  initialTab = "details",
}: {
  taskId: string | null;
  onClose: () => void;
  initialTab?: Tab;
}) {
  const isMobile = useIsMobile();
  const open = taskId !== null;
  const body = taskId ? (
    <PanelBody key={taskId} taskId={taskId} initialTab={initialTab} onClose={onClose} />
  ) : null;

  if (isMobile) {
    return (
      <Sheet open={open} onOpenChange={(v) => !v && onClose()}>
        <SheetContent
          side="bottom"
          className="h-[94dvh] gap-0 overflow-hidden p-0"
          aria-describedby={undefined}
        >
          <div className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-border-strong" />
          {body}
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        size="lg"
        className="flex h-[min(88dvh,860px)] flex-col gap-0 overflow-hidden p-0"
        aria-describedby={undefined}
      >
        {body}
      </DialogContent>
    </Dialog>
  );
}

function PanelBody({
  taskId,
  initialTab,
  onClose,
}: {
  taskId: string;
  initialTab: Tab;
  onClose: () => void;
}) {
  const ws = useWs();
  const isMobile = useIsMobile();
  const [detail, setDetail] = React.useState<WsTaskDetail | null>(null);
  const [missing, setMissing] = React.useState(false);
  const [tab, setTab] = React.useState<Tab>(initialTab);

  const load = React.useCallback(async () => {
    const res = await wsGetTask({ taskId });
    if (res.ok) setDetail(res.data);
    else if (res.error.code === "NOT_FOUND") setMissing(true);
  }, [taskId]);

  React.useEffect(() => {
    void load();
  }, [load]);
  React.useEffect(
    () =>
      ws.subscribe((c) => {
        if (c.taskIds.includes(taskId)) void load();
      }),
    [ws, taskId, load],
  );

  const update = React.useCallback(
    async (patch: Omit<Patch, "id">) => {
      setDetail((d) => (d ? applyPatch(d, patch) : d));
      const r = await ws.mutate(() => wsUpdateTask({ id: taskId, ...patch }));
      if (r?.spawnedId) toast.success("Next recurring task created");
      void load();
    },
    [ws, taskId, load],
  );

  if (missing) {
    return (
      <div className="grid flex-1 place-items-center p-8 text-center">
        <div className="space-y-3">
          <DialogOrSheetTitle mobile={isMobile}>Task not found</DialogOrSheetTitle>
          <p className="text-body-sm text-fg-muted">It may have been deleted by another admin.</p>
        </div>
      </div>
    );
  }
  if (!detail) {
    return (
      <div className="grid flex-1 place-items-center">
        <DialogOrSheetTitle mobile={isMobile} className="sr-only">
          Loading task
        </DialogOrSheetTitle>
        <Loader2Icon className="size-6 animate-spin text-fg-muted" aria-label="Loading" />
      </div>
    );
  }

  const card = detail.card;
  const typing = [...(ws.typing.get(taskId) ?? [])].map((id) => ws.memberName(id));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Header */}
      <div className="border-b border-border px-4 pt-4 pb-3 sm:px-6 sm:pt-5">
        <DialogOrSheetTitle mobile={isMobile} className="sr-only">
          {card.title}
        </DialogOrSheetTitle>
        <div className="flex items-start gap-2 pr-10">
          <CommitInput
            wrap
            aria-label="Task title"
            value={card.title}
            maxLength={200}
            onCommit={(v) => v && update({ title: v })}
            className="h-auto border-transparent bg-transparent px-1 text-h4 font-semibold hover:border-border focus-visible:bg-surface"
          />
        </div>
        <div className="mt-3 -mx-1 overflow-x-auto px-1 pb-1">
          <Segmented
            id={`status-${taskId}`}
            size="sm"
            value={card.status}
            onChange={(s: TaskStatus) => update({ status: s })}
            options={TASK_STATUSES.map((s) => ({
              value: s,
              label: (
                <>
                  <span className={cn("size-1.5 rounded-full", STATUS_META[s].dot)} />
                  {STATUS_META[s].label}
                </>
              ),
            }))}
          />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-caption text-fg-muted">
          {card.archived ? (
            <span className="rounded-full bg-muted px-2 py-0.5">Archived</span>
          ) : null}
          {card.overdue ? (
            <span className="rounded-full bg-danger-soft px-2 py-0.5 text-danger">Overdue</span>
          ) : null}
          {card.recurrence !== "none" ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-accent-text">
              <RepeatIcon className="size-3" /> {card.recurrence}
            </span>
          ) : null}
          <span>
            Created by {ws.memberName(detail.createdBy)} · {timeAgo(detail.createdAt)}
          </span>
        </div>
      </div>

      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as Tab)}
        className="flex min-h-0 flex-1 flex-col gap-0"
      >
        <div className="overflow-x-auto border-b border-border px-2 sm:px-4">
          <TabsList variant="line" className="h-11 w-max gap-1 border-b-0">
            <TabsTrigger value="details" className={TRIGGER}>
              Details
            </TabsTrigger>
            <TabsTrigger value="budget" className={TRIGGER}>
              Budget & cuts
            </TabsTrigger>
            <TabsTrigger value="discussion" className={TRIGGER}>
              Discussion
              {card.unread > 0 ? (
                <span className="ml-1.5 rounded-full bg-accent px-1.5 text-[10px] font-semibold text-accent-fg">
                  {card.unread}
                </span>
              ) : card.commentCount > 0 ? (
                <span className="ml-1.5 text-fg-subtle">{card.commentCount}</span>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="files" className={TRIGGER}>
              Files
              {detail.attachments.length ? (
                <span className="ml-1.5 text-fg-subtle">{detail.attachments.length}</span>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="activity" className={TRIGGER}>
              Activity
            </TabsTrigger>
          </TabsList>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <TabsContent value="details" className="p-4 sm:p-6">
            <DetailsTab detail={detail} update={update} reload={load} />
          </TabsContent>
          <TabsContent value="budget" className="p-4 sm:p-6">
            <BudgetTab detail={detail} update={update} reload={load} />
          </TabsContent>
          <TabsContent value="discussion" className="flex min-h-full flex-col">
            <DiscussionTab detail={detail} reload={load} typing={typing} />
          </TabsContent>
          <TabsContent value="files" className="p-4 sm:p-6">
            <FilesTab detail={detail} reload={load} />
          </TabsContent>
          <TabsContent value="activity" className="p-4 sm:p-6">
            <ActivityTab detail={detail} />
          </TabsContent>
        </div>
      </Tabs>

      {/* Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
        <HoldButton
          tone="accent"
          label={card.archived ? "Restore task" : "Archive task"}
          onConfirm={() => update({ archived: !card.archived })}
        >
          {card.archived ? (
            <ArchiveRestoreIcon className="size-4" />
          ) : (
            <ArchiveIcon className="size-4" />
          )}
          {card.archived ? "Restore" : "Archive"}
        </HoldButton>
        <HoldButton
          label="Delete task"
          ms={1200}
          onConfirm={async () => {
            const r = await ws.mutate(
              () => wsDeleteTask({ id: taskId }),
              (b) => ({ ...b, tasks: b.tasks.filter((t) => t.id !== taskId) }),
              { success: "Task deleted" },
            );
            if (r) onClose();
          }}
        >
          <Trash2Icon className="size-4" /> Delete
        </HoldButton>
      </div>
    </div>
  );
}

function DialogOrSheetTitle({
  mobile,
  className,
  children,
}: {
  mobile: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return mobile ? (
    <>
      <SheetTitle className={className}>{children}</SheetTitle>
      <SheetDescription className="sr-only">Task details</SheetDescription>
    </>
  ) : (
    <>
      <DialogTitle className={className}>{children}</DialogTitle>
      <DialogDescription className="sr-only">Task details</DialogDescription>
    </>
  );
}

function applyPatch(d: WsTaskDetail, p: Omit<Patch, "id">): WsTaskDetail {
  const next: WsTaskDetail = { ...d, card: { ...d.card } };
  const c = next.card as unknown as Record<string, unknown>;
  const raw = p as Record<string, unknown>;
  for (const k of [
    "title",
    "status",
    "priority",
    "assigneeId",
    "dueDate",
    "groupId",
    "recurrence",
    "currency",
  ]) {
    if (raw[k] !== undefined) c[k] = raw[k];
  }
  if (p.archived !== undefined) next.card.archived = p.archived;
  if (p.description !== undefined) next.description = p.description ?? null;
  if (p.proposedMinor !== undefined) next.proposedMinor = p.proposedMinor ?? null;
  if (p.acceptedMinor !== undefined) next.acceptedMinor = p.acceptedMinor ?? null;
  if (p.discountType !== undefined) next.discountType = p.discountType;
  if (p.discountValue !== undefined) next.discountValue = p.discountValue;
  if (p.advanceMinor !== undefined) next.advanceMinor = p.advanceMinor;
  if (p.paid !== undefined) next.paid = p.paid;
  next.card.budget = summarizeBudget({
    proposedMinor: next.proposedMinor,
    discountType: next.discountType,
    discountValue: next.discountValue,
    acceptedMinor: next.acceptedMinor,
    advanceMinor: next.advanceMinor,
    paid: next.paid,
    costs: next.costs,
    splits: next.splits,
  });
  return next;
}

// ---------------------------------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------------------------------

function DetailsTab({
  detail,
  update,
  reload,
}: {
  detail: WsTaskDetail;
  update: (p: Omit<Patch, "id">) => void;
  reload: () => Promise<void>;
}) {
  const ws = useWs();
  const card = detail.card;
  const [newItem, setNewItem] = React.useState("");
  const [items, setItems] = React.useState(detail.checklist);
  React.useEffect(() => setItems(detail.checklist), [detail.checklist]);
  const done = items.filter((i) => i.done).length;

  const addItem = async () => {
    const text = newItem.trim();
    if (!text) return;
    setNewItem("");
    setItems((x) => [...x, { id: `tmp-${Date.now()}`, text, done: false, position: 1e9 }]);
    await ws.mutate(() => wsAddChecklistItem({ taskId: card.id, text }));
    void reload();
  };

  return (
    <div className="grid gap-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Assignee">
          <NativeSelect
            value={card.assigneeId ?? ""}
            onChange={(e) => update({ assigneeId: e.target.value || null })}
          >
            <option value="">Unassigned</option>
            {ws.board.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id === ws.board.me ? `${m.name} (me)` : m.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Due date">
          <div className="relative">
            <input
              type="date"
              value={card.dueDate ?? ""}
              onChange={(e) => update({ dueDate: e.target.value || null })}
              className={cn(fieldClass, card.overdue && "border-danger text-danger")}
            />
            <CalendarIcon className="pointer-events-none absolute top-3 right-3 hidden size-4 text-fg-subtle" />
          </div>
        </Field>
        <Field label="Group / project">
          <NativeSelect
            value={card.groupId ?? ""}
            onChange={(e) => update({ groupId: e.target.value || null })}
          >
            <option value="">No group</option>
            {ws.board.groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
                {g.archived ? " (archived)" : ""}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Repeats" hint="When marked done, the next one is created automatically.">
          <NativeSelect
            value={card.recurrence}
            onChange={(e) =>
              update({ recurrence: e.target.value as "none" | "weekly" | "monthly" })
            }
          >
            <option value="none">Does not repeat</option>
            <option value="weekly">Every week</option>
            <option value="monthly">Every month</option>
          </NativeSelect>
        </Field>
      </div>
      <Field label="Priority" group>
        <Segmented
          id={`prio-${card.id}`}
          value={card.priority}
          onChange={(p) => update({ priority: p })}
          options={(["low", "medium", "high"] as const).map((p) => ({
            value: p,
            label: PRIORITY_META[p].label,
          }))}
        />
      </Field>
      <Field label="Description">
        <CommitInput
          multiline
          aria-label="Description"
          value={detail.description ?? ""}
          placeholder="Scope, deliverables, links, anything the other partner should know…"
          onCommit={(v) => update({ description: v })}
        />
      </Field>

      <section className="grid gap-3">
        <div className="flex items-center justify-between">
          <h3 className="text-body-sm font-semibold">Checklist</h3>
          {items.length ? (
            <span className="text-caption text-fg-muted tabular-nums">
              {done}/{items.length}
            </span>
          ) : null}
        </div>
        {items.length ? (
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <motion.div
              className="h-full rounded-full bg-success"
              initial={false}
              animate={{ width: `${items.length ? (done / items.length) * 100 : 0}%` }}
              transition={{ type: "spring", stiffness: 200, damping: 30 }}
            />
          </div>
        ) : null}
        <ul className="grid gap-1">
          <AnimatePresence initial={false}>
            {items.map((i) => (
              <motion.li
                key={i.id}
                layout
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, height: 0 }}
                className="group flex min-h-11 items-center gap-3 rounded-lg px-2 hover:bg-muted"
              >
                <Checkbox
                  checked={i.done}
                  aria-label={i.text}
                  disabled={i.id.startsWith("tmp-")}
                  onCheckedChange={async (v) => {
                    setItems((x) => x.map((y) => (y.id === i.id ? { ...y, done: v === true } : y)));
                    await ws.mutate(() => wsUpdateChecklistItem({ id: i.id, done: v === true }));
                  }}
                />
                <span
                  className={cn(
                    "flex-1 text-body-sm transition-colors",
                    i.done && "text-fg-subtle line-through",
                  )}
                >
                  {i.text}
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${i.text}`}
                  disabled={i.id.startsWith("tmp-")}
                  onClick={async () => {
                    setItems((x) => x.filter((y) => y.id !== i.id));
                    await ws.mutate(() => wsDeleteChecklistItem({ id: i.id }));
                  }}
                  className="inline-flex size-9 items-center justify-center rounded-md text-fg-subtle opacity-100 hover:bg-danger-soft hover:text-danger sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100"
                >
                  <XIcon className="size-4" />
                </button>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void addItem();
          }}
          className="flex gap-2"
        >
          <input
            value={newItem}
            maxLength={300}
            onChange={(e) => setNewItem(e.target.value)}
            placeholder="Add an item"
            aria-label="New checklist item"
            className={fieldClass}
          />
          <button
            type="submit"
            aria-label="Add checklist item"
            disabled={!newItem.trim()}
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-fg disabled:opacity-40"
          >
            <PlusIcon className="size-4" />
          </button>
        </form>
      </section>
    </div>
  );
}

/**
 * Local editable copy of a server list. Realtime reloads replace it only while the user has
 * no unsaved edits, so the other admin's changes never wipe what you are typing.
 */
function useSyncedDraft<T>(
  server: T,
): [T, React.Dispatch<React.SetStateAction<T>>, boolean, () => void] {
  const [draft, setDraft] = React.useState(server);
  const base = React.useRef(server);
  const serverKey = JSON.stringify(server);
  React.useEffect(() => {
    setDraft((cur) => (JSON.stringify(cur) === JSON.stringify(base.current) ? server : cur));
    base.current = server;
  }, [serverKey]);
  const dirty = JSON.stringify(draft) !== serverKey;
  return [draft, setDraft, dirty, () => setDraft(base.current)];
}

// ---------------------------------------------------------------------------------------------
// Budget & cuts
// ---------------------------------------------------------------------------------------------

function BudgetTab({
  detail,
  update,
  reload,
}: {
  detail: WsTaskDetail;
  update: (p: Omit<Patch, "id">) => void;
  reload: () => Promise<void>;
}) {
  const ws = useWs();
  const cur = detail.card.currency;
  const b = detail.card.budget;
  const money = React.useCallback((n: number) => fmtMoney(n, cur), [cur]);

  const [costs, setCosts, costsDirty, resetCosts] = useSyncedDraft(detail.costs);
  const [splits, setSplits, splitsDirty, resetSplits] = useSyncedDraft(detail.splits);
  const splitTotal = splits.reduce((a, s) => a + s.bps, 0);

  const saveCosts = async () => {
    const r = await ws.mutate(
      () =>
        wsSetCosts({
          taskId: detail.card.id,
          costs: costs
            .filter((c) => c.label.trim())
            .map((c) => ({ label: c.label.trim(), kind: c.kind, amountMinor: c.amountMinor })),
        }),
      undefined,
      { success: "Costs saved" },
    );
    if (r) void reload();
  };
  const saveSplits = async () => {
    const r = await ws.mutate(
      () => wsSetSplits({ taskId: detail.card.id, splits: splits.filter((s) => s.bps > 0) }),
      undefined,
      { success: "Split saved" },
    );
    if (r) void reload();
  };
  const splitEqually = () => {
    const ids = ws.board.members.map((m) => m.id);
    const base = Math.floor(10_000 / ids.length);
    setSplits(
      ids.map((userId, i) => ({ userId, bps: base + (i < 10_000 - base * ids.length ? 1 : 0) })),
    );
  };

  const pay = PAYMENT_META[b.paymentStatus];

  return (
    <div className="grid gap-6">
      {/* Summary */}
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <SummaryTile label="Final amount" value={b.finalMinor} format={money} emphasis />
        <SummaryTile label="Costs" value={b.costsMinor} format={money} />
        <SummaryTile
          label="Net to partners"
          value={b.netMinor}
          format={money}
          tone={b.netMinor < 0 ? "danger" : "success"}
        />
        <SummaryTile
          label="Balance due"
          value={b.dueMinor}
          format={money}
          tone={b.dueMinor > 0 ? "warning" : undefined}
        />
      </div>

      {/* Pricing */}
      <section className="grid gap-4 rounded-xl border border-border p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-body-sm font-semibold">Pricing</h3>
          <NativeSelect
            aria-label="Currency"
            value={cur}
            onChange={(e) => update({ currency: e.target.value as "INR" })}
            className="h-8 w-24 text-caption"
          >
            {["INR", "USD", "EUR", "GBP", "CAD"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </NativeSelect>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Proposed budget">
            <MoneyInput
              ariaLabel="Proposed budget"
              currency={cur}
              value={detail.proposedMinor}
              onCommit={(v) => update({ proposedMinor: v })}
            />
          </Field>
          <Field
            group
            label="Discount we can give"
            hint={b.discountMinor > 0 ? `= ${money(b.discountMinor)}` : undefined}
          >
            <div className="flex gap-2">
              <Segmented
                id={`disc-${detail.card.id}`}
                size="sm"
                className="shrink-0"
                value={detail.discountType}
                onChange={(t) => update({ discountType: t, discountValue: 0 })}
                options={[
                  { value: "amount" as const, label: cur === "INR" ? "₹" : cur },
                  { value: "percent" as const, label: "%" },
                ]}
              />
              {detail.discountType === "amount" ? (
                <MoneyInput
                  ariaLabel="Discount amount"
                  currency={cur}
                  allowNull={false}
                  value={detail.discountValue}
                  onCommit={(v) => update({ discountValue: v ?? 0 })}
                />
              ) : (
                <PercentInput
                  ariaLabel="Discount percent"
                  bps={detail.discountValue}
                  onCommit={(bps) => update({ discountValue: bps })}
                />
              )}
            </div>
          </Field>
          <Field label="Accepted budget" hint="Leave empty until the client agrees.">
            <MoneyInput
              ariaLabel="Accepted budget"
              currency={cur}
              value={detail.acceptedMinor}
              onCommit={(v) => update({ acceptedMinor: v })}
            />
          </Field>
        </div>
      </section>

      {/* Costs */}
      <section className="grid gap-3 rounded-xl border border-border p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-body-sm font-semibold">Costs (freelancers, ads, tools)</h3>
          <span className="text-caption text-fg-muted tabular-nums">{money(b.costsMinor)}</span>
        </div>
        <AnimatePresence initial={false}>
          {costs.map((c, idx) => (
            <motion.div
              key={c.id}
              layout
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97 }}
              className="grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[1fr_9rem_9rem_auto]"
            >
              <input
                aria-label="Cost label"
                value={c.label}
                maxLength={120}
                placeholder="e.g. Video editor"
                onChange={(e) =>
                  setCosts((x) =>
                    x.map((y, i) => (i === idx ? { ...y, label: e.target.value } : y)),
                  )
                }
                className={cn(fieldClass, "col-span-2 sm:col-span-1")}
              />
              <NativeSelect
                aria-label="Cost type"
                value={c.kind}
                onChange={(e) =>
                  setCosts((x) =>
                    x.map((y, i) =>
                      i === idx ? { ...y, kind: e.target.value as (typeof COST_KINDS)[number] } : y,
                    ),
                  )
                }
              >
                {COST_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k[0]?.toUpperCase() + k.slice(1)}
                  </option>
                ))}
              </NativeSelect>
              <MoneyInput
                ariaLabel="Cost amount"
                currency={cur}
                allowNull={false}
                value={c.amountMinor}
                onCommit={(v) =>
                  setCosts((x) => x.map((y, i) => (i === idx ? { ...y, amountMinor: v ?? 0 } : y)))
                }
                className="col-start-1 row-start-2 sm:col-start-auto sm:row-start-auto"
              />
              <button
                type="button"
                aria-label="Remove cost"
                onClick={() => setCosts((x) => x.filter((_, i) => i !== idx))}
                className="inline-flex size-10 items-center justify-center rounded-lg text-fg-subtle hover:bg-danger-soft hover:text-danger"
              >
                <XIcon className="size-4" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() =>
              setCosts((x) => [
                ...x,
                { id: `new-${Date.now()}`, label: "", kind: "freelancer", amountMinor: 0 },
              ])
            }
            className="inline-flex h-10 items-center gap-1.5 rounded-lg px-3 text-body-sm text-accent-text hover:bg-accent-soft"
          >
            <PlusIcon className="size-4" /> Add cost
          </button>
          <SaveBar dirty={costsDirty} onSave={saveCosts} onReset={resetCosts} />
        </div>
      </section>

      {/* Splits */}
      <section className="grid gap-3 rounded-xl border border-border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-body-sm font-semibold">Partner split of net</h3>
          <button
            type="button"
            onClick={splitEqually}
            className="h-8 rounded-full px-3 text-caption text-accent-text hover:bg-accent-soft"
          >
            Split equally
          </button>
        </div>
        <div className="grid gap-2">
          {ws.board.members.map((m) => {
            const s = splits.find((x) => x.userId === m.id);
            const share = b.shares.find((x) => x.userId === m.id);
            return (
              <div key={m.id} className="flex items-center gap-3">
                <Initials name={m.name} />
                <span className="min-w-0 flex-1 truncate text-body-sm">{m.name}</span>
                <PercentInput
                  ariaLabel={`${m.name} share percent`}
                  bps={s?.bps ?? 0}
                  className="w-20 shrink-0 sm:w-24"
                  onCommit={(bps) =>
                    setSplits((x) => {
                      const rest = x.filter((y) => y.userId !== m.id);
                      return bps > 0 ? [...rest, { userId: m.id, bps }] : rest;
                    })
                  }
                />
                <span className="w-20 shrink-0 truncate text-right text-body-sm text-fg-muted tabular-nums sm:w-28">
                  {share && !splitsDirty ? money(share.amountMinor) : "—"}
                </span>
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            className={cn(
              "text-caption tabular-nums",
              splitTotal === 10_000 || splitTotal === 0 ? "text-fg-muted" : "text-danger",
            )}
          >
            Total {(splitTotal / 100).toString()}%
            {splitTotal !== 10_000 && splitTotal !== 0 ? " — must be 100%" : ""}
          </span>
          <SaveBar
            dirty={splitsDirty}
            disabled={splitTotal !== 10_000 && splitTotal !== 0}
            onSave={saveSplits}
            onReset={resetSplits}
          />
        </div>
      </section>

      {/* Payment */}
      <section className="grid gap-4 rounded-xl border border-border p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-body-sm font-semibold">Payment</h3>
          {pay ? (
            <span className={cn("rounded-full px-2.5 py-0.5 text-caption font-medium", pay.cls)}>
              {pay.label}
            </span>
          ) : null}
        </div>
        <div className="grid items-end gap-4 sm:grid-cols-2">
          <Field label="Advance received">
            <MoneyInput
              ariaLabel="Advance received"
              currency={cur}
              allowNull={false}
              value={detail.advanceMinor}
              onCommit={(v) => update({ advanceMinor: v ?? 0 })}
            />
          </Field>
          <div className="flex h-10 items-center justify-between gap-3 rounded-lg bg-muted px-3">
            <span className="text-body-sm">Fully paid</span>
            <IosToggle
              label="Fully paid"
              checked={detail.paid}
              onChange={(v) => update({ paid: v })}
            />
          </div>
        </div>
      </section>
    </div>
  );
}

function SummaryTile({
  label,
  value,
  format,
  tone,
  emphasis,
}: {
  label: string;
  value: number;
  format: (n: number) => string;
  tone?: "success" | "danger" | "warning";
  emphasis?: boolean;
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-xl border border-border p-3",
        emphasis ? "bg-accent-soft" : "bg-surface",
      )}
    >
      <div className="text-caption text-fg-muted">{label}</div>
      <AnimatedNumber
        value={value}
        format={format}
        className={cn(
          "mt-1 block truncate text-body font-semibold",
          tone === "success" && "text-success",
          tone === "danger" && "text-danger",
          tone === "warning" && "text-warning",
        )}
      />
    </div>
  );
}

function SaveBar({
  dirty,
  disabled,
  onSave,
  onReset,
}: {
  dirty: boolean;
  disabled?: boolean;
  onSave: () => void;
  onReset: () => void;
}) {
  return (
    <AnimatePresence>
      {dirty ? (
        <motion.div
          initial={{ opacity: 0, x: 8 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 8 }}
          className="flex gap-2"
        >
          <button
            type="button"
            onClick={onReset}
            className="h-9 rounded-lg px-3 text-body-sm text-fg-muted hover:bg-muted"
          >
            Undo
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={onSave}
            className="h-9 rounded-lg bg-accent px-4 text-body-sm font-medium text-accent-fg disabled:opacity-40"
          >
            Save
          </button>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

/** Percent input (e.g. "12.5") ⇄ basis points. */
function PercentInput({
  bps,
  onCommit,
  ariaLabel,
  className,
}: {
  bps: number;
  onCommit: (bps: number) => void;
  ariaLabel: string;
  className?: string;
}) {
  const shown = bps ? (bps / 100).toString() : "";
  const [text, setText] = React.useState(shown);
  const [error, setError] = React.useState(false);
  React.useEffect(() => setText(shown), [shown]);
  const commit = () => {
    const t = text.trim();
    if (t === "") {
      setError(false);
      if (bps !== 0) onCommit(0);
      return;
    }
    const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(t);
    if (!m) return setError(true);
    const v =
      Number.parseInt(m[1] ?? "0", 10) * 100 +
      Number.parseInt((m[2] ?? "").padEnd(2, "0") || "0", 10);
    if (v > 10_000) return setError(true);
    setError(false);
    if (v !== bps) onCommit(v);
  };
  return (
    <div className={cn("relative", className)}>
      <input
        inputMode="decimal"
        aria-label={ariaLabel}
        aria-invalid={error || undefined}
        value={text}
        placeholder="0"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        className={cn(fieldClass, "pr-7 tabular-nums", error && "border-danger")}
      />
      <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-caption text-fg-subtle">
        %
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Discussion
// ---------------------------------------------------------------------------------------------

function renderBody(body: string, names: string[]) {
  if (!names.length) return body;
  const esc = names
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .sort((a, b) => b.length - a.length);
  const re = new RegExp(`(@(?:${esc.join("|")}))`, "g");
  return body.split(re).map((part, i) =>
    re.test(part) || names.some((n) => part === `@${n}`) ? (
      <span key={i} className="rounded bg-accent-soft px-1 font-medium text-accent-text">
        {part}
      </span>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    ),
  );
}

function DiscussionTab({
  detail,
  reload,
  typing,
}: {
  detail: WsTaskDetail;
  reload: () => Promise<void>;
  typing: string[];
}) {
  const ws = useWs();
  const taskId = detail.card.id;
  const [comments, setComments] = React.useState(detail.comments);
  const [text, setText] = React.useState("");
  const [mentionQuery, setMentionQuery] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState<string | null>(null);
  const [editText, setEditText] = React.useState("");
  const endRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLTextAreaElement | null>(null);
  const lastTyping = React.useRef(0);
  React.useEffect(() => setComments(detail.comments), [detail.comments]);

  // Opening the discussion marks it read.
  React.useEffect(() => {
    if (detail.card.unread > 0) {
      void wsMarkRead({ taskId }).then(() => ws.refresh());
    }
  }, [detail.card.unread, taskId, ws]);

  React.useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [comments.length, typing.length]);

  const names = ws.board.members.map((m) => m.name);
  const others = ws.board.members.filter((m) => m.id !== ws.board.me);
  const suggestions =
    mentionQuery === null
      ? []
      : others.filter((m) => m.name.toLowerCase().includes(mentionQuery.toLowerCase()));

  const onChange = (v: string) => {
    setText(v);
    const caret = inputRef.current?.selectionStart ?? v.length;
    const m = /(?:^|\s)@([\w ]{0,20})$/.exec(v.slice(0, caret));
    setMentionQuery(m ? (m[1] ?? "") : null);
    const now = Date.now();
    if (v.trim() && now - lastTyping.current > 2500) {
      lastTyping.current = now;
      void wsSignalTyping({ taskId });
    }
  };

  const pickMention = (name: string) => {
    const caret = inputRef.current?.selectionStart ?? text.length;
    const before = text.slice(0, caret).replace(/@([\w ]{0,20})$/, `@${name} `);
    const next = before + text.slice(caret);
    setText(next);
    setMentionQuery(null);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(before.length, before.length);
    });
  };

  const send = async () => {
    const body = text.trim();
    if (!body) return;
    const mentions = ws.board.members
      .filter((m) => m.id !== ws.board.me && body.includes(`@${m.name}`))
      .map((m) => m.id);
    const temp = {
      id: `tmp-${Date.now()}`,
      authorId: ws.board.me,
      body,
      mentions,
      editedAt: null,
      deleted: false,
      createdAt: new Date().toISOString(),
    };
    setComments((c) => [...c, temp]);
    setText("");
    setMentionQuery(null);
    const r = await ws.mutate(() => wsAddComment({ taskId, body, mentions }));
    if (!r) {
      setComments((c) => c.filter((x) => x.id !== temp.id));
      setText(body);
    } else void reload();
  };

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <div className="flex-1 space-y-4 p-4 sm:p-6">
        {comments.length === 0 ? (
          <div className="grid place-items-center py-12 text-center text-body-sm text-fg-muted">
            No messages yet. Start the discussion — type @ to mention a partner.
          </div>
        ) : null}
        <AnimatePresence initial={false}>
          {comments.map((c) => {
            const mine = c.authorId === ws.board.me;
            const pending = c.id.startsWith("tmp-");
            return (
              <motion.div
                key={c.id}
                layout="position"
                initial={{ opacity: 0, y: 10, scale: 0.98 }}
                animate={{ opacity: pending ? 0.6 : 1, y: 0, scale: 1 }}
                className={cn("group flex gap-2.5", mine && "flex-row-reverse")}
              >
                <Initials name={ws.memberName(c.authorId)} />
                <div className={cn("max-w-[85%] min-w-0", mine && "items-end text-right")}>
                  <div
                    className={cn(
                      "flex items-baseline gap-2 text-caption text-fg-muted",
                      mine && "justify-end",
                    )}
                  >
                    <span className="font-medium text-fg">{ws.memberName(c.authorId)}</span>
                    <span>{pending ? "sending…" : timeAgo(c.createdAt)}</span>
                    {c.editedAt ? <span>(edited)</span> : null}
                  </div>
                  {editing === c.id ? (
                    <div className="mt-1 grid gap-2">
                      <textarea
                        aria-label="Edit message"
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                        className={cn(fieldClass, "min-h-20 py-2 text-left")}
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditing(null)}
                          className="h-8 rounded-lg px-3 text-caption hover:bg-muted"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={!editText.trim()}
                          onClick={async () => {
                            const body = editText.trim();
                            setComments((x) =>
                              x.map((y) =>
                                y.id === c.id
                                  ? { ...y, body, editedAt: new Date().toISOString() }
                                  : y,
                              ),
                            );
                            setEditing(null);
                            await ws.mutate(() => wsEditComment({ id: c.id, body }));
                          }}
                          className="h-8 rounded-lg bg-accent px-3 text-caption font-medium text-accent-fg"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div
                      className={cn(
                        "mt-1 inline-block rounded-2xl px-3.5 py-2 text-left text-body-sm break-words whitespace-pre-wrap",
                        c.deleted
                          ? "bg-muted text-fg-subtle italic"
                          : mine
                            ? "rounded-tr-md bg-accent text-accent-fg"
                            : "rounded-tl-md bg-muted text-fg",
                      )}
                    >
                      {c.deleted ? "Message deleted" : mine ? c.body : renderBody(c.body, names)}
                    </div>
                  )}
                  {mine && !c.deleted && !pending && editing !== c.id ? (
                    <div className="mt-1 flex justify-end gap-1 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
                      <button
                        type="button"
                        aria-label="Edit message"
                        onClick={() => {
                          setEditing(c.id);
                          setEditText(c.body);
                        }}
                        className="inline-flex size-8 items-center justify-center rounded-md text-fg-subtle hover:bg-muted hover:text-fg"
                      >
                        <PencilIcon className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Delete message"
                        onClick={async () => {
                          setComments((x) =>
                            x.map((y) => (y.id === c.id ? { ...y, deleted: true, body: "" } : y)),
                          );
                          await ws.mutate(() => wsDeleteComment({ id: c.id }));
                        }}
                        className="inline-flex size-8 items-center justify-center rounded-md text-fg-subtle hover:bg-danger-soft hover:text-danger"
                      >
                        <Trash2Icon className="size-3.5" />
                      </button>
                    </div>
                  ) : null}
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
        <AnimatePresence>
          {typing.length ? (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="flex items-center gap-2 text-caption text-fg-muted"
              aria-live="polite"
            >
              <span className="flex gap-0.5">
                {[0, 1, 2].map((i) => (
                  <motion.span
                    key={i}
                    className="size-1.5 rounded-full bg-fg-subtle"
                    animate={{ y: [0, -3, 0] }}
                    transition={{ repeat: Infinity, duration: 0.9, delay: i * 0.15 }}
                  />
                ))}
              </span>
              {typing.join(", ")} typing…
            </motion.div>
          ) : null}
        </AnimatePresence>
        <div ref={endRef} />
      </div>

      <div className="sticky bottom-0 border-t border-border bg-elevated p-3 sm:px-6">
        <div className="relative">
          <AnimatePresence>
            {suggestions.length ? (
              <motion.ul
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                className="absolute bottom-full left-0 mb-2 w-64 overflow-hidden rounded-xl border border-border bg-popover p-1 shadow-3"
                role="listbox"
                aria-label="Mention a partner"
              >
                {suggestions.map((m) => (
                  <li key={m.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={false}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        pickMention(m.name);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-body-sm hover:bg-accent-soft"
                    >
                      <Initials name={m.name} className="size-6" />
                      {m.name}
                    </button>
                  </li>
                ))}
              </motion.ul>
            ) : null}
          </AnimatePresence>
          <div className="flex items-end gap-2">
            <textarea
              ref={inputRef}
              rows={1}
              value={text}
              maxLength={5000}
              aria-label="Write a message"
              placeholder="Message… (@ to mention, Enter to send)"
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (suggestions.length && suggestions[0]) pickMention(suggestions[0].name);
                  else void send();
                }
                if (e.key === "Escape") setMentionQuery(null);
              }}
              className={cn(
                fieldClass,
                "field-sizing-content max-h-40 min-h-11 resize-none py-2.5",
              )}
            />
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              aria-label="Send message"
              disabled={!text.trim()}
              onClick={() => void send()}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg shadow-2 disabled:opacity-40"
            >
              <SendIcon className="size-4" />
            </motion.button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------------------------

function FilesTab({ detail, reload }: { detail: WsTaskDetail; reload: () => Promise<void> }) {
  const ws = useWs();
  const taskId = detail.card.id;
  const [name, setName] = React.useState("");
  const [url, setUrl] = React.useState("");
  const [uploading, setUploading] = React.useState<string | null>(null);
  const fileRef = React.useRef<HTMLInputElement | null>(null);

  const addLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const href = url.trim();
    if (!href) return;
    const label = name.trim() || href.replace(/^https?:\/\//, "").slice(0, 60);
    const r = await ws.mutate(() => wsAddLink({ taskId, name: label, url: href }), undefined, {
      success: "Link added",
    });
    if (r) {
      setName("");
      setUrl("");
      void reload();
    }
  };

  const upload = async (file: File) => {
    if (file.size > 25 * 1024 * 1024) {
      toast.error("Files must be under 25 MB");
      return;
    }
    setUploading(file.name);
    try {
      const req = await wsRequestUpload({
        taskId,
        name: file.name,
        contentType: file.type || "application/octet-stream",
        sizeBytes: file.size,
      });
      if (!req.ok) throw new Error(req.error.message);
      const put = await fetch(req.data.url, {
        method: "PUT",
        body: file,
        headers: { "Content-Type": file.type || "application/octet-stream" },
      });
      if (!put.ok) throw new Error("Upload failed");
      const done = await wsConfirmUpload({ taskId, key: req.data.key, name: file.name });
      if (!done.ok) throw new Error(done.error.message);
      toast.success("File uploaded");
      void reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <div className="grid gap-6">
      <div className="grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={uploading !== null}
          className="flex min-h-28 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border-strong p-4 text-body-sm text-fg-muted transition-colors hover:border-accent hover:bg-accent-soft hover:text-accent-text disabled:opacity-60"
        >
          {uploading ? (
            <>
              <Loader2Icon className="size-5 animate-spin" /> Uploading {uploading}…
            </>
          ) : (
            <>
              <UploadIcon className="size-5" /> Upload a file (max 25 MB)
            </>
          )}
        </button>
        <input
          ref={fileRef}
          type="file"
          className="hidden"
          aria-label="Choose file"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
          }}
        />
        <form onSubmit={addLink} className="grid gap-2 rounded-xl border border-border p-3">
          <input
            type="url"
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://drive.google.com/…"
            aria-label="Link URL"
            className={fieldClass}
          />
          <div className="flex gap-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Name (optional)"
              aria-label="Link name"
              className={fieldClass}
            />
            <button
              type="submit"
              disabled={!url.trim()}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-accent px-3 text-body-sm font-medium text-accent-fg disabled:opacity-40"
            >
              <LinkIcon className="size-4" /> Add
            </button>
          </div>
        </form>
      </div>

      {detail.attachments.length === 0 ? (
        <p className="text-center text-body-sm text-fg-muted">
          No files yet. Add quotes, briefs or Drive links.
        </p>
      ) : (
        <ul className="grid gap-2">
          {detail.attachments.map((a) => (
            <li key={a.id} className="flex items-center gap-3 rounded-xl border border-border p-3">
              <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                {a.kind === "link" ? (
                  <LinkIcon className="size-4" />
                ) : (
                  <FileIcon className="size-4" />
                )}
              </span>
              <a href={a.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1">
                <span className="block truncate text-body-sm font-medium hover:underline">
                  {a.name}
                </span>
                <span className="block text-caption text-fg-muted">
                  {ws.memberName(a.createdBy)} · {timeAgo(a.createdAt)}
                  {a.sizeBytes ? ` · ${Math.max(1, Math.round(a.sizeBytes / 1024))} KB` : ""}
                </span>
              </a>
              <HoldButton
                label={`Delete ${a.name}`}
                className="h-9 px-2"
                ms={700}
                onConfirm={async () => {
                  const r = await ws.mutate(() => wsDeleteAttachment({ id: a.id }));
                  if (r) void reload();
                }}
              >
                <Trash2Icon className="size-4" />
              </HoldButton>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Activity
// ---------------------------------------------------------------------------------------------

const FIELD_LABEL: Record<string, string> = {
  title: "title",
  status: "status",
  priority: "priority",
  assigneeId: "assignee",
  dueDate: "due date",
  groupId: "group",
  proposedMinor: "proposed budget",
  acceptedMinor: "accepted budget",
  discountValue: "discount",
  discountType: "discount type",
  advanceMinor: "advance",
  currency: "currency",
  recurrence: "repeat",
};

function describe(
  a: WsTaskDetail["activity"][number],
  name: (id: string | null | undefined) => string,
  money: (n: number) => string,
): string {
  const d = (a.detail ?? {}) as Record<string, unknown>;
  switch (a.action) {
    case "task.created":
      return "created this task";
    case "assigned":
      return `assigned it to ${name(d.to as string)}`;
    case "task.archived":
      return "archived the task";
    case "task.restored":
      return "restored the task";
    case "task.recurred":
      return "created this as the next recurring task";
    case "payment.marked_paid":
      return "marked it fully paid";
    case "payment.marked_unpaid":
      return "marked it not paid";
    case "costs.updated":
      return `updated costs (${money(Number(d.totalMinor ?? 0))})`;
    case "splits.updated":
      return "updated the partner split";
    case "attachment.added":
      return `added ${String(d.name ?? "a file")}`;
    case "task.updated": {
      const parts = Object.entries(d).map(([k, v]) => {
        const to = (v as { to: unknown }).to;
        const label = FIELD_LABEL[k] ?? k;
        if (k === "status") return `moved to ${STATUS_META[to as TaskStatus]?.label ?? String(to)}`;
        if (k === "assigneeId") return `changed assignee to ${name(to as string | null)}`;
        if (k.endsWith("Minor") && typeof to === "number") return `set ${label} to ${money(to)}`;
        if (to === null || to === "") return `cleared ${label}`;
        return `set ${label} to ${String(to)}`;
      });
      return parts.join(", ") || "updated the task";
    }
    default:
      return a.action;
  }
}

function ActivityTab({ detail }: { detail: WsTaskDetail }) {
  const ws = useWs();
  const money = (n: number) => fmtMoney(n, detail.card.currency);
  if (!detail.activity.length) {
    return <p className="text-center text-body-sm text-fg-muted">No activity yet.</p>;
  }
  return (
    <ol className="relative grid gap-4 border-l border-border pl-5">
      {detail.activity.map((a) => (
        <li key={a.id} className="relative">
          <span className="absolute top-1.5 -left-[25px] size-2.5 rounded-full bg-accent ring-4 ring-elevated" />
          <p className="text-body-sm">
            <span className="font-medium">{ws.memberName(a.actorId)}</span>{" "}
            {describe(a, ws.memberName, money)}
          </p>
          <p className="text-caption text-fg-muted">{timeAgo(a.createdAt)}</p>
        </li>
      ))}
    </ol>
  );
}
