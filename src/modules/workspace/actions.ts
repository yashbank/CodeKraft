"use server";

/**
 * Workspace (admin Tasks) Server Actions, all through `defineAction` (SA-07). No permission
 * string: the workspace is gated by the `super_admin` role, which the service asserts on every
 * call (`assertSuperAdmin`). The service is imported lazily (see coupons/queries.ts for why).
 */
import { defineAction } from "@/lib/actions/envelope";
import * as T from "./types";

const svc = () => import("./service");

export const wsCreateGroupAction = defineAction({
  name: "workspace.createGroup",
  input: T.createGroupInput,
  handler: async (input, ctx) => (await svc()).createGroup(ctx, input),
});

export const wsUpdateGroupAction = defineAction({
  name: "workspace.updateGroup",
  input: T.updateGroupInput,
  handler: async (input, ctx) => (await svc()).updateGroup(ctx, input),
});

export const wsDeleteGroupAction = defineAction({
  name: "workspace.deleteGroup",
  input: T.deleteByIdInput,
  handler: async (input, ctx) => (await svc()).deleteGroup(ctx, input),
});

export const wsCreateTaskAction = defineAction({
  name: "workspace.createTask",
  input: T.createTaskInput,
  handler: async (input, ctx) => (await svc()).createTask(ctx, input),
});

export const wsUpdateTaskAction = defineAction({
  name: "workspace.updateTask",
  input: T.updateTaskInput,
  handler: async (input, ctx) => (await svc()).updateTask(ctx, input),
});

export const wsMoveTaskAction = defineAction({
  name: "workspace.moveTask",
  input: T.moveTaskInput,
  handler: async (input, ctx) => (await svc()).moveTask(ctx, input),
});

export const wsDeleteTaskAction = defineAction({
  name: "workspace.deleteTask",
  input: T.deleteByIdInput,
  handler: async (input, ctx) => (await svc()).deleteTask(ctx, input),
});

export const wsAddChecklistItemAction = defineAction({
  name: "workspace.addChecklistItem",
  input: T.checklistAddInput,
  handler: async (input, ctx) => (await svc()).addChecklistItem(ctx, input),
});

export const wsUpdateChecklistItemAction = defineAction({
  name: "workspace.updateChecklistItem",
  input: T.checklistUpdateInput,
  handler: async (input, ctx) => (await svc()).updateChecklistItem(ctx, input),
});

export const wsDeleteChecklistItemAction = defineAction({
  name: "workspace.deleteChecklistItem",
  input: T.deleteByIdInput,
  handler: async (input, ctx) => (await svc()).deleteChecklistItem(ctx, input),
});

export const wsSetCostsAction = defineAction({
  name: "workspace.setCosts",
  input: T.setCostsInput,
  handler: async (input, ctx) => (await svc()).setCosts(ctx, input),
});

export const wsSetSplitsAction = defineAction({
  name: "workspace.setSplits",
  input: T.setSplitsInput,
  handler: async (input, ctx) => (await svc()).setSplits(ctx, input),
});

export const wsAddCommentAction = defineAction({
  name: "workspace.addComment",
  input: T.addCommentInput,
  handler: async (input, ctx) => (await svc()).addComment(ctx, input),
});

export const wsEditCommentAction = defineAction({
  name: "workspace.editComment",
  input: T.editCommentInput,
  handler: async (input, ctx) => (await svc()).editComment(ctx, input),
});

export const wsDeleteCommentAction = defineAction({
  name: "workspace.deleteComment",
  input: T.deleteByIdInput,
  handler: async (input, ctx) => (await svc()).deleteComment(ctx, input),
});

export const wsMarkReadAction = defineAction({
  name: "workspace.markRead",
  input: T.taskIdInput,
  handler: async (input, ctx) => (await svc()).markRead(ctx, input),
});

export const wsSignalTypingAction = defineAction({
  name: "workspace.signalTyping",
  input: T.taskIdInput,
  handler: async (input, ctx) => (await svc()).signalTyping(ctx, input),
});

export const wsAddLinkAction = defineAction({
  name: "workspace.addLink",
  input: T.addLinkInput,
  handler: async (input, ctx) => (await svc()).addLink(ctx, input),
});

export const wsRequestUploadAction = defineAction({
  name: "workspace.requestUpload",
  input: T.requestUploadInput,
  handler: async (input, ctx) => (await svc()).requestUpload(ctx, input),
});

export const wsConfirmUploadAction = defineAction({
  name: "workspace.confirmUpload",
  input: T.confirmUploadInput,
  handler: async (input, ctx) => (await svc()).confirmUpload(ctx, input),
});

export const wsDeleteAttachmentAction = defineAction({
  name: "workspace.deleteAttachment",
  input: T.deleteByIdInput,
  handler: async (input, ctx) => (await svc()).deleteAttachment(ctx, input),
});

export const wsGetTaskAction = defineAction({
  name: "workspace.getTask",
  input: T.taskIdInput,
  handler: async (input, ctx) => (await svc()).getTask(ctx, input),
});

export const wsGetBoardAction = defineAction({
  name: "workspace.getBoard",
  input: T.emptyInput,
  handler: async (_input, ctx) => (await svc()).getBoard(ctx),
});
