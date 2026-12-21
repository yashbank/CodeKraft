import { beforeAll, describe, expect, it } from "vitest";
import { buildContext } from "@/lib/authz/context";
import { ErrorCode } from "@/lib/errors";
import * as ws from "@/modules/workspace/service";
import { migrateTestDb } from "../../setup/migrate";
import { truncateAll } from "../../setup/db";
import { createAdmin, createSuperAdmin } from "../../factories/users";

const ctxFor = (id: string, roles: string[]) =>
  buildContext({ user: { id }, session: { id: `s-${id}` }, roles });

describe("admin workspace (Tasks)", () => {
  let a: ReturnType<typeof ctxFor>;
  let b: ReturnType<typeof ctxFor>;
  let plainAdmin: ReturnType<typeof ctxFor>;
  let aId: string;
  let bId: string;

  beforeAll(async () => {
    await migrateTestDb();
    await truncateAll();
    const ua = await createSuperAdmin();
    const ub = await createSuperAdmin();
    const uc = await createAdmin();
    aId = ua.id;
    bId = ub.id;
    a = ctxFor(ua.id, ["super_admin"]);
    b = ctxFor(ub.id, ["super_admin"]);
    plainAdmin = ctxFor(uc.id, ["admin"]);
  });

  it("refuses non-super-admins on every entry point", async () => {
    await expect(ws.getBoard(plainAdmin)).rejects.toMatchObject({ code: ErrorCode.FORBIDDEN });
    await expect(ws.createGroup(plainAdmin, { name: "x" })).rejects.toMatchObject({
      code: ErrorCode.FORBIDDEN,
    });
    await expect(ws.changesSince(plainAdmin, 0)).rejects.toMatchObject({
      code: ErrorCode.FORBIDDEN,
    });
  });

  it("members are super admins only", async () => {
    const members = await ws.listMembers();
    expect(members.map((m) => m.id).sort()).toEqual([aId, bId].sort());
  });

  it("full flow: group, task, budget, cuts, comment with mention, realtime feed", async () => {
    const start = await ws.currentCursor((await import("@/lib/db")).getDb());
    const g = await ws.createGroup(a, { name: "Acme social", clientName: "Acme" });
    const t = await ws.createTask(a, {
      title: "Instagram month 1",
      groupId: g.id,
      assigneeId: bId,
      dueDate: "2000-01-01",
      checklist: ["Plan", "Shoot", "Post"],
    });
    await ws.updateTask(a, {
      id: t.id,
      proposedMinor: 50_000_00,
      discountType: "percent",
      discountValue: 1_000,
      acceptedMinor: 42_000_00,
      advanceMinor: 10_000_00,
    });
    await ws.setCosts(a, {
      taskId: t.id,
      costs: [{ label: "Editor", kind: "freelancer", amountMinor: 12_000_00 }],
    });
    await ws.setSplits(a, {
      taskId: t.id,
      splits: [
        { userId: aId, bps: 6_000 },
        { userId: bId, bps: 4_000 },
      ],
    });
    await ws.addComment(a, { taskId: t.id, body: "@B please start", mentions: [bId] });

    const boardB = await ws.getBoard(b);
    const card = boardB.tasks.find((x) => x.id === t.id)!;
    expect(card.overdue).toBe(true);
    expect(card.checklistTotal).toBe(3);
    expect(card.unread).toBe(1);
    expect(card.budget).toMatchObject({
      discountMinor: 5_000_00,
      finalMinor: 42_000_00,
      netMinor: 30_000_00,
      dueMinor: 32_000_00,
      paymentStatus: "partial",
    });
    expect(card.budget.shares.map((s) => s.amountMinor)).toEqual([18_000_00, 12_000_00]);
    expect(boardB.inbox.map((i) => i.kind).sort()).toEqual(["assigned", "mention"]);
    expect(boardB.groups[0]).toMatchObject({ name: "Acme social", openCount: 1 });

    const feed = await ws.changesSince(b, start);
    expect(feed.taskIds).toContain(t.id);
    expect(feed.groupsChanged).toBe(true);
    expect(feed.cursor).toBeGreaterThan(start);

    await ws.markRead(b, { taskId: t.id });
    const after = await ws.getBoard(b);
    expect(after.tasks.find((x) => x.id === t.id)!.unread).toBe(0);
    expect(after.inbox).toEqual([]);
  });

  it("typing shows to the other admin only", async () => {
    const { tasks } = await ws.getBoard(a);
    const from = (await ws.changesSince(a, 0)).cursor;
    await ws.signalTyping(a, { taskId: tasks[0]!.id });
    expect((await ws.changesSince(a, from)).typing).toEqual([]);
    expect((await ws.changesSince(b, from)).typing).toEqual([
      { taskId: tasks[0]!.id, userId: aId },
    ]);
  });

  it("rejects non-members as assignee, split or mention", async () => {
    const { tasks } = await ws.getBoard(a);
    const id = tasks[0]!.id;
    await expect(ws.updateTask(a, { id, assigneeId: plainAdmin.userId! })).rejects.toMatchObject({
      code: ErrorCode.VALIDATION,
    });
    await expect(
      ws.addComment(a, { taskId: id, body: "hi", mentions: [plainAdmin.userId!] }),
    ).rejects.toMatchObject({ code: ErrorCode.VALIDATION });
  });

  it("only the author can edit or delete a comment", async () => {
    const { tasks } = await ws.getBoard(a);
    const c = await ws.addComment(a, { taskId: tasks[0]!.id, body: "mine" });
    await expect(ws.editComment(b, { id: c.id, body: "hacked" })).rejects.toMatchObject({
      code: ErrorCode.FORBIDDEN,
    });
    await ws.editComment(a, { id: c.id, body: "edited" });
    await ws.deleteComment(a, { id: c.id });
    const detail = await ws.getTask(a, { taskId: tasks[0]!.id });
    expect(detail.comments.find((x) => x.id === c.id)).toMatchObject({ deleted: true, body: "" });
  });

  it("move reorders a column and done spawns the next recurring task once", async () => {
    const t1 = await ws.createTask(a, { title: "Weekly report", dueDate: "2030-01-07" });
    await ws.updateTask(a, { id: t1.id, recurrence: "weekly" });
    await ws.moveTask(a, { id: t1.id, status: "done", orderedIds: [t1.id] });
    await ws.moveTask(a, { id: t1.id, status: "done", orderedIds: [t1.id] });
    const { tasks } = await ws.getBoard(a);
    const copies = tasks.filter((x) => x.title === "Weekly report");
    expect(copies).toHaveLength(2);
    expect(copies.find((x) => x.status === "todo")?.dueDate).toBe("2030-01-14");
  });

  it("archive hides from stats; delete group keeps its tasks", async () => {
    const g = await ws.createGroup(a, { name: "Temp" });
    const t = await ws.createTask(a, { title: "Temp task", groupId: g.id });
    await ws.updateTask(a, { id: t.id, archived: true });
    expect((await ws.getBoard(a)).tasks.find((x) => x.id === t.id)?.archived).toBe(true);
    await ws.deleteGroup(a, { id: g.id });
    const board = await ws.getBoard(a);
    expect(board.groups.some((x) => x.id === g.id)).toBe(false);
    expect(board.tasks.find((x) => x.id === t.id)?.groupId).toBeNull();
    await ws.deleteTask(a, { id: t.id });
    expect((await ws.getBoard(a)).tasks.some((x) => x.id === t.id)).toBe(false);
  });
});
