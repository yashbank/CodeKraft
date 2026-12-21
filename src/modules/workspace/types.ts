/**
 * Workspace (admin Tasks) input schemas and view shapes. Zod validates every action input;
 * money is integer minor units, percentages are basis points.
 */
import { z } from "zod";
import type { BudgetSummary } from "./budget";

export const TASK_STATUSES = ["todo", "in_progress", "review", "done"] as const;
export const TASK_PRIORITIES = ["low", "medium", "high"] as const;
export const RECURRENCES = ["none", "weekly", "monthly"] as const;
export const COST_KINDS = ["freelancer", "ads", "tools", "other"] as const;
export const GROUP_COLORS = ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5"] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

const id = z.uuid();
const minor = z.number().int().min(0).max(1_000_000_000_000);
const shortText = (max: number) => z.string().trim().min(1).max(max);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable()
  .optional();

export const createGroupInput = z.strictObject({
  name: shortText(120),
  color: z.enum(GROUP_COLORS).optional(),
  clientName: optText(160),
  clientContact: optText(200),
  clientNotes: optText(4000),
});

export const updateGroupInput = z.strictObject({
  id,
  name: shortText(120).optional(),
  color: z.enum(GROUP_COLORS).optional(),
  clientName: optText(160),
  clientContact: optText(200),
  clientNotes: optText(4000),
  archived: z.boolean().optional(),
});

export const deleteByIdInput = z.strictObject({ id });

export const createTaskInput = z.strictObject({
  title: shortText(200),
  groupId: id.nullable().optional(),
  status: z.enum(TASK_STATUSES).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  assigneeId: id.nullable().optional(),
  dueDate: isoDate,
  description: optText(10_000),
  checklist: z.array(shortText(300)).max(50).optional(),
});

export const updateTaskInput = z.strictObject({
  id,
  title: shortText(200).optional(),
  description: optText(10_000),
  groupId: id.nullable().optional(),
  status: z.enum(TASK_STATUSES).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  assigneeId: id.nullable().optional(),
  dueDate: isoDate,
  recurrence: z.enum(RECURRENCES).optional(),
  currency: z.enum(["INR", "USD", "EUR", "GBP", "CAD"]).optional(),
  proposedMinor: minor.nullable().optional(),
  discountType: z.enum(["amount", "percent"]).optional(),
  discountValue: minor.optional(),
  acceptedMinor: minor.nullable().optional(),
  advanceMinor: minor.optional(),
  paid: z.boolean().optional(),
  archived: z.boolean().optional(),
});

/** Reorder: the full ordered id list of the destination column after the drop. */
export const moveTaskInput = z.strictObject({
  id,
  status: z.enum(TASK_STATUSES),
  orderedIds: z.array(id).max(1000),
});

export const checklistAddInput = z.strictObject({ taskId: id, text: shortText(300) });
export const checklistUpdateInput = z.strictObject({
  id,
  text: shortText(300).optional(),
  done: z.boolean().optional(),
});

export const setCostsInput = z.strictObject({
  taskId: id,
  costs: z
    .array(
      z.strictObject({
        label: shortText(120),
        kind: z.enum(COST_KINDS),
        amountMinor: minor,
      }),
    )
    .max(50),
});

export const setSplitsInput = z
  .strictObject({
    taskId: id,
    splits: z
      .array(z.strictObject({ userId: id, bps: z.number().int().min(0).max(10_000) }))
      .max(20),
  })
  .refine((v) => v.splits.length === 0 || v.splits.reduce((a, s) => a + s.bps, 0) === 10_000, {
    message: "Splits must add up to 100%",
    path: ["splits"],
  })
  .refine((v) => new Set(v.splits.map((s) => s.userId)).size === v.splits.length, {
    message: "Each partner can appear once",
    path: ["splits"],
  });

export const addCommentInput = z.strictObject({
  taskId: id,
  body: shortText(5000),
  mentions: z.array(id).max(20).optional(),
});
export const editCommentInput = z.strictObject({ id, body: shortText(5000) });

export const addLinkInput = z.strictObject({
  taskId: id,
  name: shortText(200),
  url: z.url({ protocol: /^https?$/ }).max(2000),
});

export const taskIdInput = z.strictObject({ taskId: id });
export const taskIdsInput = z.strictObject({ ids: z.array(id).max(200) });
export const emptyInput = z.strictObject({});
export const requestUploadInput = z.strictObject({
  taskId: id,
  name: shortText(200),
  contentType: z.string().trim().min(1).max(200),
  sizeBytes: z.number().int().min(1),
});
export const confirmUploadInput = z.strictObject({
  taskId: id,
  key: z.string().min(1).max(400),
  name: shortText(200),
});
export const changesSinceInput = z.strictObject({ cursor: z.number().int().min(0) });

// ---------------------------------------------------------------------------------------------
// View shapes (serialisable: dates as ISO strings)
// ---------------------------------------------------------------------------------------------

export interface WsMember {
  id: string;
  name: string;
  email: string;
}

export interface WsGroupView {
  id: string;
  name: string;
  color: string;
  clientName: string | null;
  clientContact: string | null;
  clientNotes: string | null;
  archived: boolean;
  taskCount: number;
  openCount: number;
  acceptedTotalMinor: number;
}

export interface WsTaskCard {
  id: string;
  groupId: string | null;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId: string | null;
  dueDate: string | null;
  position: number;
  recurrence: "none" | "weekly" | "monthly";
  currency: string;
  archived: boolean;
  overdue: boolean;
  checklistDone: number;
  checklistTotal: number;
  commentCount: number;
  unread: number;
  budget: BudgetSummary;
  updatedAt: string;
}

export interface WsStats {
  open: number;
  overdue: number;
  acceptedThisMonthMinor: number;
  pendingPaymentsMinor: number;
}

export interface WsBoard {
  me: string;
  members: WsMember[];
  groups: WsGroupView[];
  tasks: WsTaskCard[];
  stats: WsStats;
  inbox: WsInboxItem[];
  cursor: number;
}

export interface WsInboxItem {
  kind: "mention" | "assigned";
  taskId: string;
  taskTitle: string;
  actorId: string | null;
  at: string;
  excerpt: string | null;
}

export interface WsTaskDetail {
  card: WsTaskCard;
  description: string | null;
  proposedMinor: number | null;
  discountType: "amount" | "percent";
  discountValue: number;
  acceptedMinor: number | null;
  advanceMinor: number;
  paid: boolean;
  createdBy: string | null;
  createdAt: string;
  checklist: { id: string; text: string; done: boolean; position: number }[];
  costs: { id: string; label: string; kind: (typeof COST_KINDS)[number]; amountMinor: number }[];
  splits: { userId: string; bps: number }[];
  comments: {
    id: string;
    authorId: string | null;
    body: string;
    mentions: string[];
    editedAt: string | null;
    deleted: boolean;
    createdAt: string;
  }[];
  attachments: {
    id: string;
    kind: "link" | "file";
    name: string;
    url: string;
    sizeBytes: number | null;
    createdBy: string | null;
    createdAt: string;
  }[];
  activity: {
    id: string;
    actorId: string | null;
    action: string;
    detail: unknown;
    createdAt: string;
  }[];
}

export interface WsChanges {
  cursor: number;
  taskIds: string[];
  groupsChanged: boolean;
  /** Task ids someone is typing a comment on, excluding the caller. */
  typing: { taskId: string; userId: string }[];
}
