"use server";

/**
 * Thin wrappers so the Tasks client components can call the workspace actions by name without
 * building a RequestContext. Validation and the super-admin check happen inside each action.
 * No `revalidatePath`: the board updates through optimistic state plus the realtime stream, so
 * workspace edits never re-render other admin pages. Mirrors coupons/admin-mutations.ts.
 */
import type { ActionResult } from "@/lib/actions/envelope";
import { fail } from "@/lib/actions/envelope";
import type { Context } from "@/lib/authz/context";
import * as A from "./actions";

async function withCtx<T>(
  action: (raw: unknown, ctx: Context) => Promise<ActionResult<T>>,
  raw: unknown,
): Promise<ActionResult<T>> {
  try {
    const { getAdminRequestContext } = await import("@/lib/authz/admin-request-context");
    return await action(raw, await getAdminRequestContext());
  } catch (err) {
    return fail(err);
  }
}

export async function wsCreateGroup(raw: unknown) {
  return withCtx(A.wsCreateGroupAction, raw);
}

export async function wsUpdateGroup(raw: unknown) {
  return withCtx(A.wsUpdateGroupAction, raw);
}

export async function wsDeleteGroup(raw: unknown) {
  return withCtx(A.wsDeleteGroupAction, raw);
}

export async function wsCreateTask(raw: unknown) {
  return withCtx(A.wsCreateTaskAction, raw);
}

export async function wsUpdateTask(raw: unknown) {
  return withCtx(A.wsUpdateTaskAction, raw);
}

export async function wsMoveTask(raw: unknown) {
  return withCtx(A.wsMoveTaskAction, raw);
}

export async function wsDeleteTask(raw: unknown) {
  return withCtx(A.wsDeleteTaskAction, raw);
}

export async function wsAddChecklistItem(raw: unknown) {
  return withCtx(A.wsAddChecklistItemAction, raw);
}

export async function wsUpdateChecklistItem(raw: unknown) {
  return withCtx(A.wsUpdateChecklistItemAction, raw);
}

export async function wsDeleteChecklistItem(raw: unknown) {
  return withCtx(A.wsDeleteChecklistItemAction, raw);
}

export async function wsSetCosts(raw: unknown) {
  return withCtx(A.wsSetCostsAction, raw);
}

export async function wsSetSplits(raw: unknown) {
  return withCtx(A.wsSetSplitsAction, raw);
}

export async function wsAddComment(raw: unknown) {
  return withCtx(A.wsAddCommentAction, raw);
}

export async function wsEditComment(raw: unknown) {
  return withCtx(A.wsEditCommentAction, raw);
}

export async function wsDeleteComment(raw: unknown) {
  return withCtx(A.wsDeleteCommentAction, raw);
}

export async function wsMarkRead(raw: unknown) {
  return withCtx(A.wsMarkReadAction, raw);
}

export async function wsSignalTyping(raw: unknown) {
  return withCtx(A.wsSignalTypingAction, raw);
}

export async function wsAddLink(raw: unknown) {
  return withCtx(A.wsAddLinkAction, raw);
}

export async function wsRequestUpload(raw: unknown) {
  return withCtx(A.wsRequestUploadAction, raw);
}

export async function wsConfirmUpload(raw: unknown) {
  return withCtx(A.wsConfirmUploadAction, raw);
}

export async function wsDeleteAttachment(raw: unknown) {
  return withCtx(A.wsDeleteAttachmentAction, raw);
}

export async function wsGetTask(raw: unknown) {
  return withCtx(A.wsGetTaskAction, raw);
}

export async function wsGetBoard() {
  return withCtx(A.wsGetBoardAction, {});
}
