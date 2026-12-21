"use server";

/**
 * Workspace (admin Tasks) server actions, called directly by the client UI. Each one resolves
 * the admin request context, validates the input with Zod and calls the service, which asserts
 * `super_admin` itself. No `revalidatePath`: the board updates through optimistic state plus the
 * realtime stream, so other admin pages are never re-rendered by workspace edits.
 */
import type { z } from "zod";
import { fail, ok, validateInput, type ActionResult } from "@/lib/actions/envelope";
import type { Context } from "@/lib/authz/context";
import * as T from "./types";

async function run<S extends z.ZodType, R>(
  schema: S,
  raw: unknown,
  fn: (ctx: Context, input: z.output<S>) => Promise<R>,
): Promise<ActionResult<R>> {
  try {
    const { getAdminRequestContext } = await import("@/lib/authz/admin-request-context");
    const ctx = await getAdminRequestContext();
    const input = validateInput(schema, raw);
    return ok(await fn(ctx, input));
  } catch (err) {
    return fail(err);
  }
}

const svc = () => import("./service");

export async function wsCreateGroup(raw: unknown) {
  return run(T.createGroupInput, raw, async (c, i) => (await svc()).createGroup(c, i));
}
export async function wsUpdateGroup(raw: unknown) {
  return run(T.updateGroupInput, raw, async (c, i) => (await svc()).updateGroup(c, i));
}
export async function wsDeleteGroup(raw: unknown) {
  return run(T.deleteByIdInput, raw, async (c, i) => (await svc()).deleteGroup(c, i));
}

export async function wsCreateTask(raw: unknown) {
  return run(T.createTaskInput, raw, async (c, i) => (await svc()).createTask(c, i));
}
export async function wsUpdateTask(raw: unknown) {
  return run(T.updateTaskInput, raw, async (c, i) => (await svc()).updateTask(c, i));
}
export async function wsMoveTask(raw: unknown) {
  return run(T.moveTaskInput, raw, async (c, i) => (await svc()).moveTask(c, i));
}
export async function wsDeleteTask(raw: unknown) {
  return run(T.deleteByIdInput, raw, async (c, i) => (await svc()).deleteTask(c, i));
}

export async function wsAddChecklistItem(raw: unknown) {
  return run(T.checklistAddInput, raw, async (c, i) => (await svc()).addChecklistItem(c, i));
}
export async function wsUpdateChecklistItem(raw: unknown) {
  return run(T.checklistUpdateInput, raw, async (c, i) => (await svc()).updateChecklistItem(c, i));
}
export async function wsDeleteChecklistItem(raw: unknown) {
  return run(T.deleteByIdInput, raw, async (c, i) => (await svc()).deleteChecklistItem(c, i));
}

export async function wsSetCosts(raw: unknown) {
  return run(T.setCostsInput, raw, async (c, i) => (await svc()).setCosts(c, i));
}
export async function wsSetSplits(raw: unknown) {
  return run(T.setSplitsInput, raw, async (c, i) => (await svc()).setSplits(c, i));
}

export async function wsAddComment(raw: unknown) {
  return run(T.addCommentInput, raw, async (c, i) => (await svc()).addComment(c, i));
}
export async function wsEditComment(raw: unknown) {
  return run(T.editCommentInput, raw, async (c, i) => (await svc()).editComment(c, i));
}
export async function wsDeleteComment(raw: unknown) {
  return run(T.deleteByIdInput, raw, async (c, i) => (await svc()).deleteComment(c, i));
}
export async function wsMarkRead(raw: unknown) {
  return run(T.taskIdInput, raw, async (c, i) => (await svc()).markRead(c, i));
}
export async function wsSignalTyping(raw: unknown) {
  return run(T.taskIdInput, raw, async (c, i) => (await svc()).signalTyping(c, i));
}

export async function wsAddLink(raw: unknown) {
  return run(T.addLinkInput, raw, async (c, i) => (await svc()).addLink(c, i));
}
export async function wsRequestUpload(raw: unknown) {
  return run(T.requestUploadInput, raw, async (c, i) => (await svc()).requestUpload(c, i));
}
export async function wsConfirmUpload(raw: unknown) {
  return run(T.confirmUploadInput, raw, async (c, i) => (await svc()).confirmUpload(c, i));
}
export async function wsDeleteAttachment(raw: unknown) {
  return run(T.deleteByIdInput, raw, async (c, i) => (await svc()).deleteAttachment(c, i));
}

export async function wsGetTask(raw: unknown) {
  return run(T.taskIdInput, raw, async (c, i) => (await svc()).getTask(c, i));
}
export async function wsGetBoard() {
  return run(T.emptyInput, {}, async (c) => (await svc()).getBoard(c));
}
export async function wsGetCards(raw: unknown) {
  return run(T.taskIdsInput, raw, async (c, i) => (await svc()).getTaskCards(c, i.ids));
}
