/**
 * Admin workspace ("Tasks"): private super-admin task tracker (docs/plans/admin-tasks.md).
 * Fully isolated from the business domain: every table is prefixed `ws_`, and the only foreign
 * keys pointing out of this file reference `users.id` (author / assignee). Nothing outside
 * `src/modules/workspace` reads or writes these tables.
 *
 * Money is integer minor units (`bigint`, mode number) with a `char(3)` currency, like commerce.
 * Percentages are basis points (10000 = 100%). Derived totals are never stored; they are
 * computed by `src/modules/workspace/budget.ts`.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  char,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const minor = (name: string) => bigint(name, { mode: "number" });

export const wsTaskStatus = pgEnum("ws_task_status", ["todo", "in_progress", "review", "done"]);
export const wsTaskPriority = pgEnum("ws_task_priority", ["low", "medium", "high"]);
export const wsRecurrence = pgEnum("ws_recurrence", ["none", "weekly", "monthly"]);
export const wsDiscountType = pgEnum("ws_discount_type", ["amount", "percent"]);
export const wsCostKind = pgEnum("ws_cost_kind", ["freelancer", "ads", "tools", "other"]);
export const wsAttachmentKind = pgEnum("ws_attachment_kind", ["link", "file"]);

/** ws_groups: a project / client bucket for tasks. */
export const wsGroups = pgTable(
  "ws_groups",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    name: text("name").notNull(),
    /** Design-token key (`chart-1`..`chart-5`), never a colour literal. */
    color: text("color").notNull().default("chart-1"),
    clientName: text("client_name"),
    clientContact: text("client_contact"),
    clientNotes: text("client_notes"),
    archivedAt: ts("archived_at"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("ws_groups_archived_idx").on(t.archivedAt)],
);

/** ws_tasks: one unit of work, with its budget block inline (1:1). */
export const wsTasks = pgTable(
  "ws_tasks",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    groupId: uuid("group_id").references(() => wsGroups.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    description: text("description"),
    status: wsTaskStatus("status").notNull().default("todo"),
    priority: wsTaskPriority("priority").notNull().default("medium"),
    assigneeId: uuid("assignee_id").references(() => users.id, { onDelete: "set null" }),
    dueDate: date("due_date", { mode: "string" }),
    /** Sparse ordering inside a status column (gaps of 1024). */
    position: integer("position").notNull().default(0),
    recurrence: wsRecurrence("recurrence").notNull().default("none"),
    /** Set when the recurring successor has been spawned, so the job never doubles up. */
    recurredAt: ts("recurred_at"),
    // budget
    currency: char("currency", { length: 3 }).notNull().default("INR"),
    proposedMinor: minor("proposed_minor"),
    discountType: wsDiscountType("discount_type").notNull().default("amount"),
    /** Minor units when `amount`, basis points when `percent`. */
    discountValue: minor("discount_value").notNull().default(0),
    acceptedMinor: minor("accepted_minor"),
    advanceMinor: minor("advance_minor").notNull().default(0),
    paidAt: ts("paid_at"),
    archivedAt: ts("archived_at"),
    completedAt: ts("completed_at"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("ws_tasks_group_idx").on(t.groupId),
    index("ws_tasks_status_pos_idx").on(t.status, t.position),
    index("ws_tasks_assignee_idx").on(t.assigneeId),
    index("ws_tasks_due_idx").on(t.dueDate),
  ],
);

export const wsChecklist = pgTable(
  "ws_checklist",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    taskId: uuid("task_id")
      .notNull()
      .references(() => wsTasks.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    done: boolean("done").notNull().default(false),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("ws_checklist_task_idx").on(t.taskId)],
);

/** Cost lines taken out of the accepted budget before partner splits. */
export const wsCosts = pgTable(
  "ws_costs",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    taskId: uuid("task_id")
      .notNull()
      .references(() => wsTasks.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    kind: wsCostKind("kind").notNull().default("other"),
    amountMinor: minor("amount_minor").notNull(),
  },
  (t) => [index("ws_costs_task_idx").on(t.taskId)],
);

/** Partner share of the net amount, in basis points; a task's splits sum to 10000. */
export const wsSplits = pgTable(
  "ws_splits",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => wsTasks.id, { onDelete: "cascade" }),
    /** No FK on purpose: a removed partner's split stays as a historical record, and the
     * site reset never cascades into workspace data. Membership is checked by the service. */
    userId: uuid("user_id").notNull(),
    bps: integer("bps").notNull(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] })],
);

export const wsComments = pgTable(
  "ws_comments",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    taskId: uuid("task_id")
      .notNull()
      .references(() => wsTasks.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    mentions: uuid("mentions")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    editedAt: ts("edited_at"),
    deletedAt: ts("deleted_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("ws_comments_task_created_idx").on(t.taskId, t.createdAt)],
);

export const wsAttachments = pgTable(
  "ws_attachments",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    taskId: uuid("task_id")
      .notNull()
      .references(() => wsTasks.id, { onDelete: "cascade" }),
    kind: wsAttachmentKind("kind").notNull(),
    name: text("name").notNull(),
    /** External URL for links; storage key for files. */
    ref: text("ref").notNull(),
    sizeBytes: integer("size_bytes"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("ws_attachments_task_idx").on(t.taskId)],
);

/** Human-readable history of who changed what. */
export const wsActivity = pgTable(
  "ws_activity",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    taskId: uuid("task_id").references(() => wsTasks.id, { onDelete: "cascade" }),
    groupId: uuid("group_id").references(() => wsGroups.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    detail: jsonb("detail"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("ws_activity_task_created_idx").on(t.taskId, t.createdAt)],
);

/** Last time a user opened a task's discussion; drives unread badges. */
export const wsReads = pgTable(
  "ws_reads",
  {
    /** No FK: read markers are disposable and must not tie workspace data to the users wipe. */
    userId: uuid("user_id").notNull(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => wsTasks.id, { onDelete: "cascade" }),
    lastReadAt: ts("last_read_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.taskId] })],
);

/**
 * Monotonic change feed for realtime. Every workspace mutation appends one row; the SSE stream
 * polls `max(id)` and tells clients which tasks to refetch. Pruned to the last 7 days by the
 * daily job.
 */
export const wsEvents = pgTable(
  "ws_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    taskId: uuid("task_id"),
    groupId: uuid("group_id"),
    kind: text("kind").notNull(),
    actorId: uuid("actor_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("ws_events_created_idx").on(t.createdAt)],
);

export type WsGroup = typeof wsGroups.$inferSelect;
export type WsTask = typeof wsTasks.$inferSelect;
export type WsComment = typeof wsComments.$inferSelect;
export type WsCost = typeof wsCosts.$inferSelect;
export type WsSplit = typeof wsSplits.$inferSelect;
export type WsChecklistItem = typeof wsChecklist.$inferSelect;
export type WsAttachment = typeof wsAttachments.$inferSelect;
export type WsActivity = typeof wsActivity.$inferSelect;
