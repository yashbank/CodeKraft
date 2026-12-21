/**
 * Workspace (admin Tasks) service. Super-admin only, enforced here on every call (the route
 * guard and the hidden nav item are conveniences, not the boundary). Reads and writes only the
 * `ws_*` tables; the one outside read is the super-admin member list (users + user_roles).
 *
 * Every mutation appends to `ws_events` in the same transaction, which is what the realtime
 * stream watches, and writes a human-readable `ws_activity` row where useful.
 */
import { and, asc, desc, eq, gt, inArray, isNull, max, sql } from "drizzle-orm";
import { getDb, type DbOrTx, type TxCtx, withTx } from "@/lib/db";
import { AppError, ErrorCode } from "@/lib/errors";
import { isAuthenticated, type Context, type RequestContext } from "@/lib/authz/context";
import { getPrivateBucketName, getStorageDriver } from "@/lib/storage";
import { users, userRoles } from "../../../drizzle/schema/auth";
import {
  type WsTask,
  wsActivity,
  wsAttachments,
  wsChecklist,
  wsComments,
  wsCosts,
  wsEvents,
  wsGroups,
  wsReads,
  wsSplits,
  wsTasks,
} from "../../../drizzle/schema/workspace";
import { summarizeBudget } from "./budget";
import type {
  WsBoard,
  WsChanges,
  WsGroupView,
  WsInboxItem,
  WsMember,
  WsStats,
  WsTaskCard,
  WsTaskDetail,
} from "./types";
import type { z } from "zod";
import type * as T from "./types";

type In<S extends z.ZodType> = z.output<S>;

const POSITION_GAP = 1024;
const TYPING_WINDOW_MS = 5_000;
const FILE_MAX_BYTES = 25 * 1024 * 1024;

// ---------------------------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------------------------

export function isSuperAdmin(ctx: Context): boolean {
  return isAuthenticated(ctx) && ctx.roles.includes("super_admin");
}

export function assertSuperAdmin(ctx: Context): asserts ctx is RequestContext {
  if (!isAuthenticated(ctx)) throw new AppError(ErrorCode.UNAUTHENTICATED);
  if (!ctx.roles.includes("super_admin")) {
    throw new AppError(ErrorCode.FORBIDDEN, undefined, { cause: { missing: "super_admin" } });
  }
}

export async function listMembers(db: DbOrTx = getDb()): Promise<WsMember[]> {
  const rows = await db
    .selectDistinct({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .where(and(eq(userRoles.roleKey, "super_admin"), eq(users.status, "active")));
  return rows
    .map((r) => ({ id: r.id, name: r.name || r.email, email: r.email }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function assertMembers(tx: DbOrTx, ids: readonly (string | null | undefined)[]) {
  const wanted = [...new Set(ids.filter((v): v is string => typeof v === "string"))];
  if (wanted.length === 0) return;
  const members = new Set((await listMembers(tx)).map((m) => m.id));
  const bad = wanted.filter((v) => !members.has(v));
  if (bad.length > 0) {
    throw new AppError(ErrorCode.VALIDATION, "Only super admins can be assigned or mentioned");
  }
}

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

/** A row the database just returned; absence is a bug, not a user error. */
function must<V>(value: V | undefined): V {
  if (value === undefined) throw new AppError(ErrorCode.INTERNAL, "Expected a database row");
  return value;
}

/**
 * Email a partner about an assignment or mention. Fire-and-forget after the commit: a slow or
 * failing mail provider never blocks or rolls back the workspace write.
 */
export function sendAlert(
  toUserId: string,
  fromUserId: string,
  kind: "assigned" | "mention",
  task: { id: string; title: string },
  excerpt?: string,
): void {
  if (toUserId === fromUserId || process.env.WORKSPACE_EMAIL_ALERTS === "off") return;
  void (async () => {
    try {
      const members = await listMembers();
      const to = members.find((m) => m.id === toUserId);
      const from = members.find((m) => m.id === fromUserId)?.name ?? "A partner";
      if (!to) return;
      const { sendEmail } = await import("@/lib/email/transport");
      const subject =
        kind === "mention"
          ? `${from} mentioned you: ${task.title}`
          : `${from} assigned you: ${task.title}`;
      await sendEmail({
        to: to.email,
        subject,
        template: "workspace-alert",
        priority: 5,
        data: {
          subject,
          line:
            kind === "mention"
              ? `${from} mentioned you on “${task.title}”.`
              : `${from} assigned “${task.title}” to you.`,
          excerpt: excerpt ? excerpt.slice(0, 280) : undefined,
          url: `/admin/tasks?task=${task.id}`,
        },
      });
    } catch {
      // Logged by the transport; the in-app inbox still shows the alert.
    }
  })();
}

/** Today in IST as YYYY-MM-DD (the business runs on IST). */
export function todayIst(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

function addPeriod(date: string | null, recurrence: "weekly" | "monthly", now: Date): string {
  const base = date ?? todayIst(now);
  const d = new Date(`${base}T00:00:00Z`);
  if (recurrence === "weekly") d.setUTCDate(d.getUTCDate() + 7);
  else {
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + 1);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  }
  return d.toISOString().slice(0, 10);
}

async function bump(
  tx: DbOrTx,
  actorId: string,
  kind: string,
  taskId: string | null,
  groupId: string | null = null,
) {
  await tx.insert(wsEvents).values({ kind, taskId, groupId, actorId });
}

async function log(
  tx: DbOrTx,
  actorId: string,
  action: string,
  taskId: string | null,
  groupId: string | null,
  detail?: Record<string, unknown>,
) {
  await tx.insert(wsActivity).values({ actorId, action, taskId, groupId, detail: detail ?? null });
}

async function loadTask(tx: DbOrTx, id: string): Promise<WsTask> {
  const [row] = await tx.select().from(wsTasks).where(eq(wsTasks.id, id)).limit(1);
  if (!row) throw new AppError(ErrorCode.NOT_FOUND, "Task not found");
  return row;
}

async function nextPosition(tx: DbOrTx, status: T.TaskStatus): Promise<number> {
  const [row] = await tx
    .select({ p: sql<number>`coalesce(max(${wsTasks.position}), 0)` })
    .from(wsTasks)
    .where(eq(wsTasks.status, status));
  return Number(row?.p ?? 0) + POSITION_GAP;
}

// ---------------------------------------------------------------------------------------------
// Groups
// ---------------------------------------------------------------------------------------------

export async function createGroup(ctx: Context, input: In<typeof T.createGroupInput>) {
  assertSuperAdmin(ctx);
  return withTx(async (tx) => {
    const [row] = await tx
      .insert(wsGroups)
      .values({
        name: input.name,
        color: input.color ?? "chart-1",
        clientName: input.clientName ?? null,
        clientContact: input.clientContact ?? null,
        clientNotes: input.clientNotes ?? null,
        createdBy: ctx.userId,
      })
      .returning({ id: wsGroups.id });
    const groupId = must(row).id;
    await log(tx, ctx.userId, "group.created", null, groupId, { name: input.name });
    await bump(tx, ctx.userId, "group", null, groupId);
    return { id: groupId };
  });
}

export async function updateGroup(ctx: Context, input: In<typeof T.updateGroupInput>) {
  assertSuperAdmin(ctx);
  return withTx(async (tx) => {
    const { id, archived, ...rest } = input;
    const patch: Partial<typeof wsGroups.$inferInsert> = { updatedAt: new Date() };
    if (rest.name !== undefined) patch.name = rest.name;
    if (rest.color !== undefined) patch.color = rest.color;
    if (rest.clientName !== undefined) patch.clientName = rest.clientName;
    if (rest.clientContact !== undefined) patch.clientContact = rest.clientContact;
    if (rest.clientNotes !== undefined) patch.clientNotes = rest.clientNotes;
    if (archived !== undefined) patch.archivedAt = archived ? new Date() : null;
    const done = await tx
      .update(wsGroups)
      .set(patch)
      .where(eq(wsGroups.id, id))
      .returning({ id: wsGroups.id });
    if (done.length === 0) throw new AppError(ErrorCode.NOT_FOUND, "Group not found");
    if (archived !== undefined) {
      await log(tx, ctx.userId, archived ? "group.archived" : "group.restored", null, id);
    }
    await bump(tx, ctx.userId, "group", null, id);
    return { id };
  });
}

/** Deleting a group keeps its tasks (they become ungrouped). */
export async function deleteGroup(ctx: Context, input: In<typeof T.deleteByIdInput>) {
  assertSuperAdmin(ctx);
  return withTx(async (tx) => {
    const done = await tx
      .delete(wsGroups)
      .where(eq(wsGroups.id, input.id))
      .returning({ id: wsGroups.id });
    if (done.length === 0) throw new AppError(ErrorCode.NOT_FOUND, "Group not found");
    await bump(tx, ctx.userId, "group", null, null);
    return { id: input.id };
  });
}

// ---------------------------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------------------------

export async function createTask(ctx: Context, input: In<typeof T.createTaskInput>) {
  assertSuperAdmin(ctx);
  const created = await withTx(async (tx) => {
    await assertMembers(tx, [input.assigneeId]);
    const status = input.status ?? "todo";
    const [row] = await tx
      .insert(wsTasks)
      .values({
        title: input.title,
        groupId: input.groupId ?? null,
        status,
        priority: input.priority ?? "medium",
        assigneeId: input.assigneeId ?? null,
        dueDate: input.dueDate ?? null,
        description: input.description ?? null,
        position: await nextPosition(tx, status),
        completedAt: status === "done" ? new Date() : null,
        createdBy: ctx.userId,
      })
      .returning({ id: wsTasks.id });
    const taskId = must(row).id;
    if (input.checklist?.length) {
      await tx
        .insert(wsChecklist)
        .values(input.checklist.map((text, i) => ({ taskId, text, position: i * POSITION_GAP })));
    }
    await log(tx, ctx.userId, "task.created", taskId, input.groupId ?? null, {
      title: input.title,
    });
    if (input.assigneeId && input.assigneeId !== ctx.userId) {
      await log(tx, ctx.userId, "assigned", taskId, null, { to: input.assigneeId });
    }
    await bump(tx, ctx.userId, "task", taskId, input.groupId ?? null);
    return { id: taskId };
  });
  if (input.assigneeId) {
    sendAlert(input.assigneeId, ctx.userId, "assigned", { id: created.id, title: input.title });
  }
  return created;
}

const TRACKED: ReadonlyArray<keyof WsTask> = [
  "title",
  "status",
  "priority",
  "assigneeId",
  "dueDate",
  "groupId",
  "proposedMinor",
  "acceptedMinor",
  "discountValue",
  "discountType",
  "advanceMinor",
  "currency",
  "recurrence",
];

export async function updateTask(
  ctx: Context,
  input: In<typeof T.updateTaskInput>,
  now = new Date(),
) {
  assertSuperAdmin(ctx);
  let alert: { to: string; title: string } | null = null;
  const out = await withTx(async (tx) => {
    const before = await loadTask(tx, input.id);
    await assertMembers(tx, [input.assigneeId]);
    const { id, archived, paid, ...fields } = input;
    const patch: Partial<typeof wsTasks.$inferInsert> = { updatedAt: now };
    for (const [k, v] of Object.entries(fields)) {
      if (v !== undefined) (patch as Record<string, unknown>)[k] = v;
    }
    if (archived !== undefined) patch.archivedAt = archived ? now : null;
    if (paid !== undefined) patch.paidAt = paid ? now : null;
    if (input.status && input.status !== before.status) {
      patch.position = await nextPosition(tx, input.status);
      patch.completedAt = input.status === "done" ? now : null;
    }
    await tx.update(wsTasks).set(patch).where(eq(wsTasks.id, id));

    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const k of TRACKED) {
      const to = (patch as Record<string, unknown>)[k];
      if (to !== undefined && to !== before[k]) changes[k] = { from: before[k], to };
    }
    if (Object.keys(changes).length > 0) {
      await log(tx, ctx.userId, "task.updated", id, null, changes);
    }
    if (paid !== undefined && paid !== (before.paidAt !== null)) {
      await log(tx, ctx.userId, paid ? "payment.marked_paid" : "payment.marked_unpaid", id, null);
    }
    if (archived !== undefined) {
      await log(tx, ctx.userId, archived ? "task.archived" : "task.restored", id, null);
    }
    if (
      input.assigneeId &&
      input.assigneeId !== before.assigneeId &&
      input.assigneeId !== ctx.userId
    ) {
      await log(tx, ctx.userId, "assigned", id, null, { to: input.assigneeId });
      alert = { to: input.assigneeId, title: input.title ?? before.title };
    }
    const spawned = await maybeSpawnRecurring(tx, ctx.userId, { ...before, ...patch }, now);
    await bump(tx, ctx.userId, "task", id, before.groupId);
    return { id, spawnedId: spawned };
  });
  const a = alert as { to: string; title: string } | null;
  if (a) sendAlert(a.to, ctx.userId, "assigned", { id: input.id, title: a.title });
  return out;
}

/** A recurring task moved to done spawns its next occurrence once. */
async function maybeSpawnRecurring(
  tx: TxCtx,
  actorId: string,
  task: WsTask,
  now: Date,
): Promise<string | null> {
  if (task.status !== "done" || task.recurrence === "none" || task.recurredAt) return null;
  const [row] = await tx
    .insert(wsTasks)
    .values({
      title: task.title,
      description: task.description,
      groupId: task.groupId,
      priority: task.priority,
      assigneeId: task.assigneeId,
      recurrence: task.recurrence,
      dueDate: addPeriod(task.dueDate, task.recurrence, now),
      position: await nextPosition(tx, "todo"),
      currency: task.currency,
      proposedMinor: task.proposedMinor,
      discountType: task.discountType,
      discountValue: task.discountValue,
      acceptedMinor: task.acceptedMinor,
      createdBy: actorId,
    })
    .returning({ id: wsTasks.id });
  const nextId = must(row).id;
  const items = await tx
    .select({ text: wsChecklist.text, position: wsChecklist.position })
    .from(wsChecklist)
    .where(eq(wsChecklist.taskId, task.id));
  if (items.length) {
    await tx.insert(wsChecklist).values(items.map((i) => ({ ...i, taskId: nextId })));
  }
  const splits = await tx
    .select({ userId: wsSplits.userId, bps: wsSplits.bps })
    .from(wsSplits)
    .where(eq(wsSplits.taskId, task.id));
  if (splits.length)
    await tx.insert(wsSplits).values(splits.map((s) => ({ ...s, taskId: nextId })));
  await tx.update(wsTasks).set({ recurredAt: now }).where(eq(wsTasks.id, task.id));
  await log(tx, actorId, "task.recurred", nextId, task.groupId, { from: task.id });
  await bump(tx, actorId, "task", nextId, task.groupId);
  return nextId;
}

export async function moveTask(ctx: Context, input: In<typeof T.moveTaskInput>, now = new Date()) {
  assertSuperAdmin(ctx);
  if (!input.orderedIds.includes(input.id)) {
    throw new AppError(ErrorCode.VALIDATION, "Moved task must be in the ordered list");
  }
  return withTx(async (tx) => {
    const before = await loadTask(tx, input.id);
    const statusChanged = before.status !== input.status;
    await tx
      .update(wsTasks)
      .set({
        status: input.status,
        updatedAt: now,
        ...(statusChanged ? { completedAt: input.status === "done" ? now : null } : {}),
      })
      .where(eq(wsTasks.id, input.id));
    // Renumber the destination column in one statement.
    if (input.orderedIds.length > 0) {
      const cases = sql.join(
        input.orderedIds.map((tid, i) => sql`when ${tid}::uuid then ${(i + 1) * POSITION_GAP}`),
        sql` `,
      );
      await tx
        .update(wsTasks)
        .set({ position: sql`case ${wsTasks.id} ${cases} else ${wsTasks.position} end` })
        .where(and(inArray(wsTasks.id, input.orderedIds), eq(wsTasks.status, input.status)));
    }
    if (statusChanged) {
      await log(tx, ctx.userId, "task.updated", input.id, null, {
        status: { from: before.status, to: input.status },
      });
      await maybeSpawnRecurring(tx, ctx.userId, { ...before, status: input.status }, now);
    }
    await bump(tx, ctx.userId, "task", input.id, before.groupId);
    return { id: input.id };
  });
}

export async function deleteTask(ctx: Context, input: In<typeof T.deleteByIdInput>) {
  assertSuperAdmin(ctx);
  return withTx(async (tx) => {
    const task = await loadTask(tx, input.id);
    const files = await tx
      .select({ ref: wsAttachments.ref })
      .from(wsAttachments)
      .where(and(eq(wsAttachments.taskId, input.id), eq(wsAttachments.kind, "file")));
    await tx.delete(wsTasks).where(eq(wsTasks.id, input.id));
    await log(tx, ctx.userId, "task.deleted", null, task.groupId, { title: task.title });
    await bump(tx, ctx.userId, "task.deleted", input.id, task.groupId);
    if (files.length) {
      // Best effort: the rows are gone either way; orphaned objects are harmless.
      await getStorageDriver()
        .deleteObjects(
          getPrivateBucketName(),
          files.map((f) => f.ref),
        )
        .catch(() => undefined);
    }
    return { id: input.id };
  });
}

// ---------------------------------------------------------------------------------------------
// Checklist, costs, splits
// ---------------------------------------------------------------------------------------------

export async function addChecklistItem(ctx: Context, input: In<typeof T.checklistAddInput>) {
  assertSuperAdmin(ctx);
  return withTx(async (tx) => {
    const task = await loadTask(tx, input.taskId);
    const [p] = await tx
      .select({ p: sql<number>`coalesce(max(${wsChecklist.position}), 0)` })
      .from(wsChecklist)
      .where(eq(wsChecklist.taskId, input.taskId));
    const [row] = await tx
      .insert(wsChecklist)
      .values({
        taskId: input.taskId,
        text: input.text,
        position: Number(p?.p ?? 0) + POSITION_GAP,
      })
      .returning({ id: wsChecklist.id });
    await bump(tx, ctx.userId, "task", input.taskId, task.groupId);
    return { id: must(row).id };
  });
}

export async function updateChecklistItem(ctx: Context, input: In<typeof T.checklistUpdateInput>) {
  assertSuperAdmin(ctx);
  return withTx(async (tx) => {
    const patch: Partial<typeof wsChecklist.$inferInsert> = {};
    if (input.text !== undefined) patch.text = input.text;
    if (input.done !== undefined) patch.done = input.done;
    const [row] = await tx
      .update(wsChecklist)
      .set(patch)
      .where(eq(wsChecklist.id, input.id))
      .returning({ taskId: wsChecklist.taskId });
    if (!row) throw new AppError(ErrorCode.NOT_FOUND, "Checklist item not found");
    await bump(tx, ctx.userId, "task", row.taskId);
    return { id: input.id };
  });
}

export async function deleteChecklistItem(ctx: Context, input: In<typeof T.deleteByIdInput>) {
  assertSuperAdmin(ctx);
  return withTx(async (tx) => {
    const [row] = await tx
      .delete(wsChecklist)
      .where(eq(wsChecklist.id, input.id))
      .returning({ taskId: wsChecklist.taskId });
    if (!row) throw new AppError(ErrorCode.NOT_FOUND, "Checklist item not found");
    await bump(tx, ctx.userId, "task", row.taskId);
    return { id: input.id };
  });
}

export async function setCosts(ctx: Context, input: In<typeof T.setCostsInput>) {
  assertSuperAdmin(ctx);
  return withTx(async (tx) => {
    const task = await loadTask(tx, input.taskId);
    await tx.delete(wsCosts).where(eq(wsCosts.taskId, input.taskId));
    if (input.costs.length) {
      await tx.insert(wsCosts).values(input.costs.map((c) => ({ ...c, taskId: input.taskId })));
    }
    await log(tx, ctx.userId, "costs.updated", input.taskId, null, {
      totalMinor: input.costs.reduce((a, c) => a + c.amountMinor, 0),
      lines: input.costs.length,
    });
    await bump(tx, ctx.userId, "task", input.taskId, task.groupId);
    return { taskId: input.taskId };
  });
}

export async function setSplits(ctx: Context, input: In<typeof T.setSplitsInput>) {
  assertSuperAdmin(ctx);
  return withTx(async (tx) => {
    const task = await loadTask(tx, input.taskId);
    await assertMembers(
      tx,
      input.splits.map((s) => s.userId),
    );
    await tx.delete(wsSplits).where(eq(wsSplits.taskId, input.taskId));
    if (input.splits.length) {
      await tx.insert(wsSplits).values(input.splits.map((s) => ({ ...s, taskId: input.taskId })));
    }
    await log(tx, ctx.userId, "splits.updated", input.taskId, null, { splits: input.splits });
    await bump(tx, ctx.userId, "task", input.taskId, task.groupId);
    return { taskId: input.taskId };
  });
}

// ---------------------------------------------------------------------------------------------
// Comments, reads, typing
// ---------------------------------------------------------------------------------------------

export async function addComment(ctx: Context, input: In<typeof T.addCommentInput>) {
  assertSuperAdmin(ctx);
  const result = await withTx(async (tx) => {
    const task = await loadTask(tx, input.taskId);
    const mentions = [...new Set(input.mentions ?? [])].filter((m) => m !== ctx.userId);
    await assertMembers(tx, mentions);
    const [row] = await tx
      .insert(wsComments)
      .values({ taskId: input.taskId, authorId: ctx.userId, body: input.body, mentions })
      .returning({ id: wsComments.id, createdAt: wsComments.createdAt });
    await markReadTx(tx, ctx.userId, input.taskId);
    await bump(tx, ctx.userId, "comment", input.taskId, task.groupId);
    return {
      id: must(row).id,
      createdAt: must(row).createdAt.toISOString(),
      mentions,
      task: { id: task.id, title: task.title },
    };
  });
  for (const m of result.mentions) sendAlert(m, ctx.userId, "mention", result.task, input.body);
  return { id: result.id, createdAt: result.createdAt, mentions: result.mentions };
}

export async function editComment(ctx: Context, input: In<typeof T.editCommentInput>) {
  assertSuperAdmin(ctx);
  return withTx(async (tx) => {
    const [row] = await tx
      .update(wsComments)
      .set({ body: input.body, editedAt: new Date() })
      .where(
        and(
          eq(wsComments.id, input.id),
          eq(wsComments.authorId, ctx.userId),
          isNull(wsComments.deletedAt),
        ),
      )
      .returning({ taskId: wsComments.taskId });
    if (!row) throw new AppError(ErrorCode.FORBIDDEN, "You can only edit your own comments");
    await bump(tx, ctx.userId, "comment", row.taskId);
    return { id: input.id };
  });
}

export async function deleteComment(ctx: Context, input: In<typeof T.deleteByIdInput>) {
  assertSuperAdmin(ctx);
  return withTx(async (tx) => {
    const [row] = await tx
      .update(wsComments)
      .set({ deletedAt: new Date(), body: "" })
      .where(and(eq(wsComments.id, input.id), eq(wsComments.authorId, ctx.userId)))
      .returning({ taskId: wsComments.taskId });
    if (!row) throw new AppError(ErrorCode.FORBIDDEN, "You can only delete your own comments");
    await bump(tx, ctx.userId, "comment", row.taskId);
    return { id: input.id };
  });
}

async function markReadTx(tx: DbOrTx, userId: string, taskId: string) {
  await tx
    .insert(wsReads)
    .values({ userId, taskId, lastReadAt: new Date() })
    .onConflictDoUpdate({
      target: [wsReads.userId, wsReads.taskId],
      set: { lastReadAt: new Date() },
    });
}

export async function markRead(ctx: Context, input: In<typeof T.taskIdInput>) {
  assertSuperAdmin(ctx);
  await markReadTx(getDb(), ctx.userId, input.taskId);
  return { taskId: input.taskId };
}

export async function signalTyping(ctx: Context, input: In<typeof T.taskIdInput>) {
  assertSuperAdmin(ctx);
  await bump(getDb(), ctx.userId, "typing", input.taskId);
  return { taskId: input.taskId };
}

// ---------------------------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------------------------

export async function addLink(ctx: Context, input: In<typeof T.addLinkInput>) {
  assertSuperAdmin(ctx);
  return withTx(async (tx) => {
    const task = await loadTask(tx, input.taskId);
    const [row] = await tx
      .insert(wsAttachments)
      .values({
        taskId: input.taskId,
        kind: "link",
        name: input.name,
        ref: input.url,
        createdBy: ctx.userId,
      })
      .returning({ id: wsAttachments.id });
    await log(tx, ctx.userId, "attachment.added", input.taskId, null, { name: input.name });
    await bump(tx, ctx.userId, "task", input.taskId, task.groupId);
    return { id: must(row).id };
  });
}

function safeFileName(name: string): string {
  return name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "file";
}

export async function requestUpload(
  ctx: Context,
  input: { taskId: string; name: string; contentType: string; sizeBytes: number },
) {
  assertSuperAdmin(ctx);
  if (input.sizeBytes <= 0 || input.sizeBytes > FILE_MAX_BYTES) {
    throw new AppError(ErrorCode.VALIDATION, "Files must be under 25 MB");
  }
  await loadTask(getDb(), input.taskId);
  const key = `workspace/${input.taskId}/${crypto.randomUUID()}-${safeFileName(input.name)}`;
  const url = await getStorageDriver().createPresignedPut(
    getPrivateBucketName(),
    key,
    input.contentType,
    600,
  );
  return { key, url };
}

export async function confirmUpload(
  ctx: Context,
  input: { taskId: string; key: string; name: string },
) {
  assertSuperAdmin(ctx);
  if (!input.key.startsWith(`workspace/${input.taskId}/`)) {
    throw new AppError(ErrorCode.VALIDATION, "Upload key does not belong to this task");
  }
  const head = await getStorageDriver().headObject(getPrivateBucketName(), input.key);
  return withTx(async (tx) => {
    const task = await loadTask(tx, input.taskId);
    const [row] = await tx
      .insert(wsAttachments)
      .values({
        taskId: input.taskId,
        kind: "file",
        name: input.name.slice(0, 200),
        ref: input.key,
        sizeBytes: head.contentLength,
        createdBy: ctx.userId,
      })
      .returning({ id: wsAttachments.id });
    await log(tx, ctx.userId, "attachment.added", input.taskId, null, { name: input.name });
    await bump(tx, ctx.userId, "task", input.taskId, task.groupId);
    return { id: must(row).id };
  });
}

export async function deleteAttachment(ctx: Context, input: In<typeof T.deleteByIdInput>) {
  assertSuperAdmin(ctx);
  return withTx(async (tx) => {
    const [row] = await tx.delete(wsAttachments).where(eq(wsAttachments.id, input.id)).returning({
      taskId: wsAttachments.taskId,
      kind: wsAttachments.kind,
      ref: wsAttachments.ref,
    });
    if (!row) throw new AppError(ErrorCode.NOT_FOUND, "Attachment not found");
    await bump(tx, ctx.userId, "task", row.taskId);
    if (row.kind === "file") {
      await getStorageDriver()
        .deleteObject(getPrivateBucketName(), row.ref)
        .catch(() => undefined);
    }
    return { id: input.id };
  });
}

// ---------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------

function toCard(
  t: WsTask,
  agg: {
    checklist: Map<string, { done: number; total: number }>;
    comments: Map<string, number>;
    unread: Map<string, number>;
    costs: Map<string, { amountMinor: number }[]>;
    splits: Map<string, { userId: string; bps: number }[]>;
  },
  today: string,
): WsTaskCard {
  const cl = agg.checklist.get(t.id);
  return {
    id: t.id,
    groupId: t.groupId,
    title: t.title,
    status: t.status,
    priority: t.priority,
    assigneeId: t.assigneeId,
    dueDate: t.dueDate,
    position: t.position,
    recurrence: t.recurrence,
    currency: t.currency,
    archived: t.archivedAt !== null,
    overdue: t.status !== "done" && t.dueDate !== null && t.dueDate < today,
    checklistDone: cl?.done ?? 0,
    checklistTotal: cl?.total ?? 0,
    commentCount: agg.comments.get(t.id) ?? 0,
    unread: agg.unread.get(t.id) ?? 0,
    budget: summarizeBudget({
      proposedMinor: t.proposedMinor,
      discountType: t.discountType,
      discountValue: t.discountValue,
      acceptedMinor: t.acceptedMinor,
      advanceMinor: t.advanceMinor,
      paid: t.paidAt !== null,
      costs: agg.costs.get(t.id) ?? [],
      splits: agg.splits.get(t.id) ?? [],
    }),
    updatedAt: t.updatedAt.toISOString(),
  };
}

async function cards(db: DbOrTx, me: string, tasks: WsTask[], now: Date): Promise<WsTaskCard[]> {
  if (tasks.length === 0) return [];
  const ids = tasks.map((t) => t.id);
  const [cl, cm, ur, cs, sp] = await Promise.all([
    db
      .select({
        taskId: wsChecklist.taskId,
        total: sql<number>`count(*)::int`,
        done: sql<number>`count(*) filter (where ${wsChecklist.done})::int`,
      })
      .from(wsChecklist)
      .where(inArray(wsChecklist.taskId, ids))
      .groupBy(wsChecklist.taskId),
    db
      .select({ taskId: wsComments.taskId, n: sql<number>`count(*)::int` })
      .from(wsComments)
      .where(and(inArray(wsComments.taskId, ids), isNull(wsComments.deletedAt)))
      .groupBy(wsComments.taskId),
    db
      .select({ taskId: wsComments.taskId, n: sql<number>`count(*)::int` })
      .from(wsComments)
      .leftJoin(wsReads, and(eq(wsReads.taskId, wsComments.taskId), eq(wsReads.userId, me)))
      .where(
        and(
          inArray(wsComments.taskId, ids),
          isNull(wsComments.deletedAt),
          sql`${wsComments.authorId} is distinct from ${me}::uuid`,
          sql`(${wsReads.lastReadAt} is null or ${wsComments.createdAt} > ${wsReads.lastReadAt})`,
        ),
      )
      .groupBy(wsComments.taskId),
    db
      .select({ taskId: wsCosts.taskId, amountMinor: wsCosts.amountMinor })
      .from(wsCosts)
      .where(inArray(wsCosts.taskId, ids)),
    db
      .select({ taskId: wsSplits.taskId, userId: wsSplits.userId, bps: wsSplits.bps })
      .from(wsSplits)
      .where(inArray(wsSplits.taskId, ids))
      .orderBy(desc(wsSplits.bps)),
  ]);
  const group = <R extends { taskId: string }, V>(rows: R[], pick: (r: R) => V) => {
    const m = new Map<string, V[]>();
    for (const r of rows) m.set(r.taskId, [...(m.get(r.taskId) ?? []), pick(r)]);
    return m;
  };
  const agg = {
    checklist: new Map(cl.map((r) => [r.taskId, { done: r.done, total: r.total }])),
    comments: new Map(cm.map((r) => [r.taskId, r.n])),
    unread: new Map(ur.map((r) => [r.taskId, r.n])),
    costs: group(cs, (r) => ({ amountMinor: r.amountMinor })),
    splits: group(sp, (r) => ({ userId: r.userId, bps: r.bps })),
  };
  const today = todayIst(now);
  return tasks.map((t) => toCard(t, agg, today));
}

async function currentCursor(db: DbOrTx): Promise<number> {
  const [row] = await db.select({ m: max(wsEvents.id) }).from(wsEvents);
  return Number(row?.m ?? 0);
}

export async function getBoard(ctx: Context, now = new Date()): Promise<WsBoard> {
  assertSuperAdmin(ctx);
  const db = getDb();
  const cursor = await currentCursor(db);
  const [members, groups, tasks] = await Promise.all([
    listMembers(db),
    db.select().from(wsGroups).orderBy(asc(wsGroups.name)),
    db.select().from(wsTasks).orderBy(asc(wsTasks.status), asc(wsTasks.position)),
  ]);
  const taskCards = await cards(db, ctx.userId, tasks, now);

  const groupViews: WsGroupView[] = groups.map((g) => {
    const mine = taskCards.filter((t) => t.groupId === g.id && !t.archived);
    return {
      id: g.id,
      name: g.name,
      color: g.color,
      clientName: g.clientName,
      clientContact: g.clientContact,
      clientNotes: g.clientNotes,
      archived: g.archivedAt !== null,
      taskCount: mine.length,
      openCount: mine.filter((t) => t.status !== "done").length,
      acceptedTotalMinor: mine.reduce((a, t) => a + t.budget.finalMinor, 0),
    };
  });

  const monthStart = todayIst(now).slice(0, 7);
  const live = taskCards.filter((t) => !t.archived);
  const accepted = new Map(tasks.map((t) => [t.id, t.acceptedMinor !== null]));
  const stats: WsStats = {
    open: live.filter((t) => t.status !== "done").length,
    overdue: live.filter((t) => t.overdue).length,
    acceptedThisMonthMinor: tasks
      .filter(
        (t) =>
          t.archivedAt === null &&
          t.acceptedMinor !== null &&
          todayIst(t.createdAt).slice(0, 7) === monthStart,
      )
      .reduce((a, t) => a + (t.acceptedMinor ?? 0), 0),
    pendingPaymentsMinor: live
      .filter((t) => accepted.get(t.id) || t.budget.finalMinor > 0)
      .reduce((a, t) => a + t.budget.dueMinor, 0),
  };

  return {
    me: ctx.userId,
    members,
    groups: groupViews,
    tasks: taskCards,
    stats,
    inbox: await getInbox(db, ctx.userId, tasks),
    cursor,
  };
}

async function getInbox(db: DbOrTx, me: string, tasks: WsTask[]): Promise<WsInboxItem[]> {
  const title = new Map(tasks.map((t) => [t.id, t.title]));
  const since = new Date(Date.now() - 14 * 86_400_000);
  const [mentions, assigned, reads] = await Promise.all([
    db
      .select({
        taskId: wsComments.taskId,
        actorId: wsComments.authorId,
        at: wsComments.createdAt,
        body: wsComments.body,
      })
      .from(wsComments)
      .where(
        and(
          sql`${me}::uuid = any(${wsComments.mentions})`,
          isNull(wsComments.deletedAt),
          gt(wsComments.createdAt, since),
        ),
      )
      .orderBy(desc(wsComments.createdAt))
      .limit(30),
    db
      .select({ taskId: wsActivity.taskId, actorId: wsActivity.actorId, at: wsActivity.createdAt })
      .from(wsActivity)
      .where(
        and(
          eq(wsActivity.action, "assigned"),
          sql`${wsActivity.detail}->>'to' = ${me}`,
          gt(wsActivity.createdAt, since),
        ),
      )
      .orderBy(desc(wsActivity.createdAt))
      .limit(30),
    db.select().from(wsReads).where(eq(wsReads.userId, me)),
  ]);
  const lastRead = new Map(reads.map((r) => [r.taskId, r.lastReadAt.getTime()]));
  const items: WsInboxItem[] = [];
  for (const m of mentions) {
    if ((lastRead.get(m.taskId) ?? 0) >= m.at.getTime()) continue;
    items.push({
      kind: "mention",
      taskId: m.taskId,
      taskTitle: title.get(m.taskId) ?? "Task",
      actorId: m.actorId,
      at: m.at.toISOString(),
      excerpt: m.body.slice(0, 140),
    });
  }
  for (const a of assigned) {
    if (!a.taskId || !title.has(a.taskId)) continue;
    if ((lastRead.get(a.taskId) ?? 0) >= a.at.getTime()) continue;
    items.push({
      kind: "assigned",
      taskId: a.taskId,
      taskTitle: title.get(a.taskId) ?? "Task",
      actorId: a.actorId,
      at: a.at.toISOString(),
      excerpt: null,
    });
  }
  return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);
}

export async function getTaskCards(
  ctx: Context,
  ids: readonly string[],
  now = new Date(),
): Promise<WsTaskCard[]> {
  assertSuperAdmin(ctx);
  if (ids.length === 0) return [];
  const db = getDb();
  const rows = await db
    .select()
    .from(wsTasks)
    .where(inArray(wsTasks.id, [...ids]));
  return cards(db, ctx.userId, rows, now);
}

export async function getTask(
  ctx: Context,
  input: In<typeof T.taskIdInput>,
  now = new Date(),
): Promise<WsTaskDetail> {
  assertSuperAdmin(ctx);
  const db = getDb();
  const task = await loadTask(db, input.taskId);
  const [[card], checklist, costs, splits, comments, attachments, activity] = await Promise.all([
    cards(db, ctx.userId, [task], now),
    db
      .select()
      .from(wsChecklist)
      .where(eq(wsChecklist.taskId, task.id))
      .orderBy(asc(wsChecklist.position)),
    db.select().from(wsCosts).where(eq(wsCosts.taskId, task.id)),
    db.select().from(wsSplits).where(eq(wsSplits.taskId, task.id)).orderBy(desc(wsSplits.bps)),
    db
      .select()
      .from(wsComments)
      .where(eq(wsComments.taskId, task.id))
      .orderBy(asc(wsComments.createdAt))
      .limit(500),
    db
      .select()
      .from(wsAttachments)
      .where(eq(wsAttachments.taskId, task.id))
      .orderBy(desc(wsAttachments.createdAt)),
    db
      .select()
      .from(wsActivity)
      .where(eq(wsActivity.taskId, task.id))
      .orderBy(desc(wsActivity.createdAt))
      .limit(100),
  ]);
  const storage = getStorageDriver();
  const bucket = getPrivateBucketName();
  const attachmentViews = await Promise.all(
    attachments.map(async (a) => ({
      id: a.id,
      kind: a.kind,
      name: a.name,
      url:
        a.kind === "link"
          ? a.ref
          : await storage.createPresignedGet(bucket, a.ref, 3600).catch(() => "#"),
      sizeBytes: a.sizeBytes,
      createdBy: a.createdBy,
      createdAt: a.createdAt.toISOString(),
    })),
  );
  return {
    card: must(card),
    description: task.description,
    proposedMinor: task.proposedMinor,
    discountType: task.discountType,
    discountValue: task.discountValue,
    acceptedMinor: task.acceptedMinor,
    advanceMinor: task.advanceMinor,
    paid: task.paidAt !== null,
    createdBy: task.createdBy,
    createdAt: task.createdAt.toISOString(),
    checklist: checklist.map((c) => ({
      id: c.id,
      text: c.text,
      done: c.done,
      position: c.position,
    })),
    costs: costs.map((c) => ({
      id: c.id,
      label: c.label,
      kind: c.kind,
      amountMinor: c.amountMinor,
    })),
    splits: splits.map((s) => ({ userId: s.userId, bps: s.bps })),
    comments: comments.map((c) => ({
      id: c.id,
      authorId: c.authorId,
      body: c.deletedAt ? "" : c.body,
      mentions: c.mentions,
      editedAt: c.editedAt?.toISOString() ?? null,
      deleted: c.deletedAt !== null,
      createdAt: c.createdAt.toISOString(),
    })),
    attachments: attachmentViews,
    activity: activity.map((a) => ({
      id: a.id,
      actorId: a.actorId,
      action: a.action,
      detail: a.detail,
      createdAt: a.createdAt.toISOString(),
    })),
  };
}

/** Change feed for the realtime stream: what moved after `cursor`. */
export async function changesSince(
  ctx: Context,
  cursor: number,
  now = new Date(),
): Promise<WsChanges> {
  assertSuperAdmin(ctx);
  const db = getDb();
  const rows = await db
    .select({
      id: wsEvents.id,
      kind: wsEvents.kind,
      taskId: wsEvents.taskId,
      actorId: wsEvents.actorId,
      createdAt: wsEvents.createdAt,
    })
    .from(wsEvents)
    .where(gt(wsEvents.id, cursor))
    .orderBy(asc(wsEvents.id))
    .limit(500);
  const next = rows.length ? must(rows.at(-1)).id : cursor;
  const taskIds = new Set<string>();
  const typing: WsChanges["typing"] = [];
  let groupsChanged = false;
  for (const r of rows) {
    if (r.kind === "typing") {
      if (
        r.taskId &&
        r.actorId &&
        r.actorId !== ctx.userId &&
        now.getTime() - r.createdAt.getTime() < TYPING_WINDOW_MS
      ) {
        typing.push({ taskId: r.taskId, userId: r.actorId });
      }
      continue;
    }
    if (r.kind === "group" || r.kind === "task.deleted") groupsChanged = true;
    if (r.taskId) taskIds.add(r.taskId);
  }
  return { cursor: next, taskIds: [...taskIds], groupsChanged, typing };
}

/** Housekeeping: keep the change feed small. Safe to run any time. */
export async function pruneEvents(db: DbOrTx = getDb(), now = new Date()) {
  await db
    .delete(wsEvents)
    .where(sql`${wsEvents.createdAt} < ${new Date(now.getTime() - 7 * 86_400_000)}`);
}

/** Test/diagnostic helper: exposed so integration tests can read the cursor. */
export { currentCursor };

// Re-exported for type-only consumers.
export type { WsTaskCard };
