/**
 * Approvals service implementation (docs/06 §2.7 API-ADM-01..04; MASTER_SPEC §4.5; PHASE-03 P3.2).
 *
 * Implements ApprovalsService with:
 * - Generic dual-admin approval lifecycle
 * - Dynamic approver set computation
 * - Self-approval prevention (service + trigger defence)
 * - Atomic apply execution and retry
 * - Idempotent decision replay
 * - Audit logging on all transitions
 */
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import {
  approvalDecisions,
  approvalRequests,
  type ApprovalType,
} from "../../../drizzle/schema/approvals";
import { users } from "../../../drizzle/schema/auth";
import { emailOutbox, notifications } from "../../../drizzle/schema/notifications";
import type { DbOrTx, TxCtx } from "@/lib/db";
import { AppError, ErrorCode } from "@/lib/errors";
import { assertPermission } from "@/lib/authz/assert";
import type { RequestContext } from "@/lib/authz/context";
import { createNotImplemented } from "@/modules/_shared/not-implemented";
import type { ListResult } from "@/modules/_shared/zod";
import { auditService } from "@/modules/audit/service";
import type { ApplyContext, ApplyHandler, ApprovalsService, RejectHandler } from "./contracts";
import {
  type ApprovalDecisionKind,
  type ApprovalPayload,
  type ApprovalPayloadMap,
  type ApprovalSubject,
  type ApprovalView,
  type ApproveRequestInput,
  type CancelRequestInput,
  type DecideResult,
  type GetApprovalInput,
  type ListApprovalsInput,
  type RejectRequestInput,
  type RetryApplyInput,
  approvalPayloadSchemas,
} from "./types";
import { defaultHandlerRegistry, InMemoryApplyHandlerRegistry } from "./registry";
import {
  approverExclusions,
  computeApproverSet,
  countActiveAdmins,
  describeApprovers,
} from "./approver-set";

/** Preserved for freeze and contract tests (PHASE-02 P2.8). */
export function createNotImplementedApprovalsService(): ApprovalsService {
  return createNotImplemented<ApprovalsService>("approvals", "P3", {
    registerApplyHandler: "sync",
    registerRejectHandler: "sync",
    getApplyHandler: "sync",
    getRejectHandler: "sync",
    request: "async",
    decide: "async",
    execute: "async",
    listApprovals: "async",
    getApproval: "async",
    approveRequest: "async",
    rejectRequest: "async",
    cancelRequest: "async",
    retryApply: "async",
    approverSet: "async",
  });
}

function payloadSummaryFor(type: ApprovalType, payload: Record<string, unknown>): string {
  switch (type) {
    case "product.publish":
      return `Publish product ${String(payload.productId ?? "")}`;
    case "ownership.change":
      return `Update ownership splits for product ${String(payload.productId ?? "")}`;
    case "ledger.adjustment":
      return `Ledger adjustment ${String(payload.reason ?? "")}`;
    case "refund.issue":
      return `Refund ${String(payload.amountMinor ?? "")} for payment ${String(payload.paymentId ?? "")}`;
    case "payout.record":
      return `Payout to partner ${String(payload.partnerId ?? "")}`;
    case "product.archive":
      return `Archive product ${String(payload.productId ?? "")}`;
    case "product.delete":
      return `Delete product ${String(payload.productId ?? "")}`;
    case "admin.user_change":
      return `Admin user change: ${String(payload.kind ?? "")}`;
    case "project_order.split":
      return `Split order ${String(payload.orderId ?? "")}`;
    case "site.reset":
      return `Reset site data: ${Array.isArray(payload.categories) ? payload.categories.join(", ") : ""}`;
    default:
      return `${type} approval request`;
  }
}

async function notifyRequester(
  tx: DbOrTx,
  r: {
    id: string;
    type: string;
    subjectType: string;
    subjectId: string;
    requestedBy: string;
    payload: unknown;
  },
  outcome: "approved" | "rejected",
) {
  await tx.insert(notifications).values({
    userId: r.requestedBy,
    type: `approval.${outcome}`,
    title: outcome === "approved" ? "Approval applied" : "Approval rejected",
    body: `Your ${r.type} request for ${r.subjectType} ${r.subjectId.slice(0, 8)} was ${outcome === "approved" ? "applied" : "rejected"}`,
    link: "/admin/approvals",
    payload: {
      approvalRequestId: r.id,
      kind: r.type,
      status: outcome === "approved" ? "applied" : "rejected",
    },
  });
  const [u] = await tx
    .select({ email: users.email, name: users.name })
    .from(users)
    .where(eq(users.id, r.requestedBy));
  if (u) {
    await tx.insert(emailOutbox).values({
      toEmail: u.email,
      template: "approval-decided",
      payload: {
        kind: r.type,
        summary: payloadSummaryFor(
          r.type as ApprovalType,
          (r.payload ?? {}) as Record<string, unknown>,
        ),
        requesterName: u.name,
        outcome: outcome === "approved" ? "applied" : "rejected",
        url: "/admin/approvals",
      },
      priority: 5,
    });
  }
}

/** drizzle wraps the driver error ("Failed query: ..."); the real reason and constraint are on `cause`. */
function describeApplyError(err: unknown): string {
  if (!(err instanceof Error)) return "Apply execution failed";
  const c = (err.cause ?? err) as Error & { constraint_name?: string; table_name?: string };
  if (c === err) return err.message;
  const where = [c.table_name, c.constraint_name].filter(Boolean).join(" / ");
  return `${c.message}${where ? ` (${where})` : ""}`.slice(0, 500);
}

export class DefaultApprovalsService implements ApprovalsService {
  constructor(
    private readonly registry: InMemoryApplyHandlerRegistry = defaultHandlerRegistry,
    private readonly getCustomDb?: () => DbOrTx,
  ) {}

  private async getDatabase(tx?: TxCtx): Promise<DbOrTx> {
    if (tx) return tx;
    if (this.getCustomDb) return this.getCustomDb();
    const { db } = await import("@/lib/db");
    return db;
  }

  registerApplyHandler<T extends ApprovalType>(
    type: T,
    handler: ApplyHandler<ApprovalPayloadMap[T]>,
  ): void {
    this.registry.registerApplyHandler(type, handler);
  }

  registerRejectHandler<T extends ApprovalType>(
    type: T,
    handler: RejectHandler<ApprovalPayloadMap[T]>,
  ): void {
    this.registry.registerRejectHandler(type, handler);
  }

  getApplyHandler<T extends ApprovalType>(
    type: T,
  ): ApplyHandler<ApprovalPayloadMap[T]> | undefined {
    return this.registry.getApplyHandler(type);
  }

  getRejectHandler<T extends ApprovalType>(
    type: T,
  ): RejectHandler<ApprovalPayloadMap[T]> | undefined {
    return this.registry.getRejectHandler(type);
  }

  async approverSet(requesterId: string, tx: TxCtx): Promise<string[]> {
    return computeApproverSet(requesterId, tx);
  }

  async request<T extends ApprovalType>(
    type: T,
    subject: ApprovalSubject,
    payload: ApprovalPayloadMap[T],
    requesterId: string,
    tx: TxCtx,
  ): Promise<{ approvalRequestId: string }> {
    // Validate payload against schema for this type
    const schema = approvalPayloadSchemas[type];
    schema.parse(payload);

    // FR-ADM-12: Must have at least two active admins in system
    const activeAdmins = await countActiveAdmins(tx);
    if (activeAdmins < 2) {
      throw new AppError(
        ErrorCode.STATE_INVALID,
        "At least two active administrators are required to create an approval request (FR-ADM-12)",
      );
    }

    const [inserted] = await tx
      .insert(approvalRequests)
      .values({
        type,
        subjectType: subject.type,
        subjectId: subject.id,
        payload: payload as Record<string, unknown>,
        requestedBy: requesterId,
        status: "pending",
      })
      .returning({ id: approvalRequests.id });

    if (!inserted) {
      throw new AppError(ErrorCode.INTERNAL, "Failed to create approval request");
    }

    // Audit the creation
    await auditService.log(
      { kind: "system", name: "system" },
      "API-ADM-01 approval.request",
      { type: "approval_request", id: inserted.id },
      null,
      { type, subject, requestedBy: requesterId },
      tx,
    );

    const approverIds = await computeApproverSet(
      requesterId,
      tx,
      approverExclusions(type, payload),
    );
    if (approverIds.length > 0) {
      const [requester] = await tx
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, requesterId));
      const approvers = await tx
        .select({ email: users.email })
        .from(users)
        .where(inArray(users.id, approverIds));
      // In-app bell for every deciding admin (the email alone left the inbox badge-less).
      await tx.insert(notifications).values(
        approverIds.map((userId) => ({
          userId,
          type: "approval.requested",
          title: `Approval required: ${type}`,
          body: `${requester?.name || "An administrator"}: ${payloadSummaryFor(type, payload as Record<string, unknown>)}`,
          link: `/admin/approvals?id=${inserted.id}`,
          payload: { approvalRequestId: inserted.id, kind: type },
        })),
      );
      await tx.insert(emailOutbox).values(
        approvers.map((a) => ({
          toEmail: a.email,
          template: "approval-needed",
          payload: {
            kind: type,
            summary: payloadSummaryFor(type, payload as Record<string, unknown>),
            requesterName: requester?.name ?? "",
            url: "/admin/approvals",
          },
          priority: 5,
        })),
      );
    }

    return { approvalRequestId: inserted.id };
  }

  async decide(
    requestId: string,
    adminId: string,
    decision: ApprovalDecisionKind,
    comment: string | undefined,
    tx: TxCtx,
  ): Promise<DecideResult> {
    const [request] = await tx
      .select()
      .from(approvalRequests)
      .where(eq(approvalRequests.id, requestId))
      .for("update"); // serialise concurrent decisions/cancel on one request

    if (!request) {
      throw new AppError(ErrorCode.NOT_FOUND, "Approval request not found");
    }

    // Defence in depth: Service-level check that requester cannot decide own request
    if (request.requestedBy === adminId) {
      throw new AppError(
        ErrorCode.FORBIDDEN,
        "Requester cannot approve or reject their own approval request (BR-13)",
      );
    }

    // Check existing decisions by this admin
    const existingDecisions = await tx
      .select()
      .from(approvalDecisions)
      .where(eq(approvalDecisions.requestId, requestId));

    const prior = existingDecisions.find((d) => d.decidedBy === adminId);
    if (prior) {
      if (prior.decision === decision) {
        return {
          status: request.status,
          applied: request.status === "applied",
          waitingFor:
            request.status === "pending"
              ? await this.outstandingApprovers(request, existingDecisions, tx)
              : 0,
        };
      }
      throw new AppError(
        ErrorCode.STATE_INVALID,
        "Administrator has already submitted a decision on this approval request",
      );
    }

    // If request already finalised, handle idempotent replay
    if (request.status !== "pending") {
      if (
        (request.status === "approved" || request.status === "applied") &&
        decision === "approve"
      ) {
        return {
          status: request.status,
          applied: request.status === "applied",
        };
      }
      throw new AppError(
        ErrorCode.STATE_INVALID,
        `Cannot decide on request in status: ${request.status}`,
      );
    }

    if (decision === "reject") {
      if (!comment || comment.trim().length === 0) {
        throw new AppError(
          ErrorCode.VALIDATION,
          "Comment is required when rejecting an approval request",
        );
      }

      await tx.insert(approvalDecisions).values({
        requestId,
        decidedBy: adminId,
        decision: "reject",
        comment: comment.trim(),
      });

      await tx
        .update(approvalRequests)
        .set({ status: "rejected" })
        .where(eq(approvalRequests.id, requestId));
      await notifyRequester(tx, request, "rejected");

      // Execute reject handler if registered
      const rejectHandler = this.getRejectHandler(request.type);
      if (rejectHandler) {
        await rejectHandler(
          {
            requestId,
            type: request.type,
            subject: { type: request.subjectType, id: request.subjectId },
            requestedBy: request.requestedBy,
            decidedBy: adminId,
          },
          request.payload as ApprovalPayload,
          tx,
        );
      }

      await auditService.log(
        { kind: "system", name: "system" },
        "API-ADM-03 approval.reject",
        { type: "approval_request", id: requestId },
        { status: "pending" },
        { status: "rejected", decidedBy: adminId, comment },
        tx,
      );

      return { status: "rejected", applied: false };
    }

    // Decision is "approve"
    await tx.insert(approvalDecisions).values({
      requestId,
      decidedBy: adminId,
      decision: "approve",
      comment: comment?.trim() || null,
    });

    const neededApprovers = await computeApproverSet(
      request.requestedBy,
      tx,
      approverExclusions(request.type, request.payload),
    );
    const approvedDecisions = [
      ...existingDecisions.filter((d) => d.decision === "approve").map((d) => d.decidedBy),
      adminId,
    ];

    const allApproved =
      neededApprovers.length > 0 &&
      neededApprovers.every((needed) => approvedDecisions.includes(needed));

    if (allApproved) {
      await tx
        .update(approvalRequests)
        .set({ status: "approved" })
        .where(eq(approvalRequests.id, requestId));

      await auditService.log(
        { kind: "system", name: "system" },
        "API-ADM-02 approval.approve",
        { type: "approval_request", id: requestId },
        { status: "pending" },
        { status: "approved", decidedBy: adminId },
        tx,
      );

      return await this.execute(requestId, tx);
    }

    return {
      status: "pending",
      applied: false,
      waitingFor: neededApprovers.filter((id) => !approvedDecisions.includes(id)).length,
    };
  }

  /** Approvers still owed a decision on this request (approver set minus approve decisions). */
  private async outstandingApprovers(
    request: { requestedBy: string; type: string; payload: unknown },
    decisions: { decidedBy: string; decision: string }[],
    tx: TxCtx,
  ): Promise<number> {
    const needed = await computeApproverSet(
      request.requestedBy,
      tx,
      approverExclusions(request.type, request.payload),
    );
    const approved = decisions.filter((d) => d.decision === "approve").map((d) => d.decidedBy);
    return needed.filter((id) => !approved.includes(id)).length;
  }

  /**
   * Applies a pending request when every current approver has already approved it.
   * Returns true when the request was executed (applied or marked approved with an error).
   */
  private async reconcilePending(requestId: string, requestedBy: string): Promise<boolean> {
    const { withTx } = await import("@/lib/db");
    return await withTx(async (tx) => {
      const [req] = await tx
        .select({
          status: approvalRequests.status,
          type: approvalRequests.type,
          payload: approvalRequests.payload,
        })
        .from(approvalRequests)
        .where(eq(approvalRequests.id, requestId));
      if (!req || req.status !== "pending") return false;

      const needed = await computeApproverSet(
        requestedBy,
        tx,
        approverExclusions(req.type, req.payload),
      );
      if (needed.length === 0) return false;

      const decisions = await tx
        .select({ decidedBy: approvalDecisions.decidedBy, decision: approvalDecisions.decision })
        .from(approvalDecisions)
        .where(eq(approvalDecisions.requestId, requestId));
      const approved = decisions.filter((d) => d.decision === "approve").map((d) => d.decidedBy);
      if (!needed.every((id) => approved.includes(id))) return false;

      await this.execute(requestId, tx);
      return true;
    });
  }

  async execute(requestId: string, tx: TxCtx): Promise<DecideResult> {
    const [request] = await tx
      .select()
      .from(approvalRequests)
      .where(eq(approvalRequests.id, requestId));

    if (!request) {
      throw new AppError(ErrorCode.NOT_FOUND, "Approval request not found");
    }

    if (request.status !== "approved" && request.status !== "pending") {
      throw new AppError(
        ErrorCode.STATE_INVALID,
        `Cannot execute approval in status: ${request.status}`,
      );
    }

    const handler = this.getApplyHandler(request.type);
    if (!handler) {
      throw new AppError(
        ErrorCode.INTERNAL,
        `No apply handler registered for approval type: ${request.type}`,
      );
    }

    const [lastDecision] = await tx
      .select()
      .from(approvalDecisions)
      .where(
        and(eq(approvalDecisions.requestId, requestId), eq(approvalDecisions.decision, "approve")),
      )
      .orderBy(desc(approvalDecisions.createdAt))
      .limit(1);

    const applyContext: ApplyContext = {
      requestId,
      type: request.type,
      subject: { type: request.subjectType, id: request.subjectId },
      requestedBy: request.requestedBy,
      decidedBy: lastDecision?.decidedBy ?? request.requestedBy,
    };

    try {
      // Savepoint: a failed SQL statement poisons the whole transaction, which would also make the
      // status/error update below fail. Rolling back to the savepoint undoes a half-applied handler
      // and leaves the transaction usable so the failure can be recorded.
      await tx.transaction((sp) => handler(applyContext, request.payload as ApprovalPayload, sp));

      await tx
        .update(approvalRequests)
        .set({
          status: "applied",
          appliedAt: sql`now()`,
          error: null,
        })
        .where(eq(approvalRequests.id, requestId));
      await notifyRequester(tx, request, "approved");

      return { status: "applied", applied: true };
    } catch (err: unknown) {
      const errorMessage = describeApplyError(err);
      console.error("approval apply failed", requestId, errorMessage);

      await tx
        .update(approvalRequests)
        .set({
          status: "approved",
          error: errorMessage,
        })
        .where(eq(approvalRequests.id, requestId));

      return { status: "approved", applied: false, error: errorMessage };
    }
  }

  async listApprovals(
    ctx: RequestContext,
    input: ListApprovalsInput,
  ): Promise<ListResult<ApprovalView>> {
    assertPermission(ctx, "approvals.read");

    const database = await this.getDatabase();
    const { limit = 25, filters } = input;
    const conditions = [];

    if (filters?.status) {
      conditions.push(eq(approvalRequests.status, filters.status));
    }
    if (filters?.type) {
      conditions.push(eq(approvalRequests.type, filters.type));
    }
    if (filters?.requestedBy) {
      conditions.push(eq(approvalRequests.requestedBy, filters.requestedBy));
    }
    if (filters?.mine) {
      // Must be pending, not requested by caller
      conditions.push(eq(approvalRequests.status, "pending"));
      conditions.push(ne(approvalRequests.requestedBy, ctx.userId));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const requests = await database
      .select()
      .from(approvalRequests)
      .where(whereClause)
      .orderBy(desc(approvalRequests.createdAt), desc(approvalRequests.id))
      .limit(limit + 1);

    const hasMore = requests.length > limit;
    const items = hasMore ? requests.slice(0, limit) : requests;

    const views: ApprovalView[] = [];

    for (const req of items) {
      // A pending request can become fully approved when the approver set shrinks
      // (e.g. an admin is deactivated) without any new decision. Re-check it here.
      if (req.status === "pending") {
        try {
          if (await this.reconcilePending(req.id, req.requestedBy)) {
            const [fresh] = await database
              .select()
              .from(approvalRequests)
              .where(eq(approvalRequests.id, req.id));
            if (fresh) Object.assign(req, fresh);
          }
        } catch (err: unknown) {
          // Never let a reconcile failure hide the whole inbox.
          console.error("approval reconcile failed", req.id, err);
        }
      }

      const decisions = await database
        .select()
        .from(approvalDecisions)
        .where(eq(approvalDecisions.requestId, req.id))
        .orderBy(approvalDecisions.createdAt);

      // If "mine" filter is requested, filter out requests where caller already decided
      if (filters?.mine && decisions.some((d) => d.decidedBy === ctx.userId)) {
        continue;
      }

      const needed = await computeApproverSet(
        req.requestedBy,
        database,
        approverExclusions(req.type, req.payload),
      );
      const decidedIds = new Set(decisions.map((d) => d.decidedBy));
      const pendingApprovers = needed.filter((id) => !decidedIds.has(id));

      const ageHours = (Date.now() - req.createdAt.getTime()) / (1000 * 60 * 60);

      views.push({
        id: req.id,
        type: req.type,
        subject: { type: req.subjectType, id: req.subjectId },
        payloadSummary: payloadSummaryFor(req.type, req.payload),
        payload: req.payload as ApprovalPayload,
        requestedBy: req.requestedBy,
        status: req.status,
        decisions: decisions.map((d) => ({
          decidedBy: d.decidedBy,
          decision: d.decision as ApprovalDecisionKind,
          comment: d.comment,
          createdAt: d.createdAt.toISOString(),
        })),
        pendingApprovers,
        approvers: await describeApprovers(database, needed, decisions),
        ageHours: Math.max(0, Math.round(ageHours * 10) / 10),
        error: req.error,
        appliedAt: req.appliedAt ? req.appliedAt.toISOString() : null,
      });
    }

    return {
      items: views,
      nextCursor: null,
      total: views.length,
    };
  }

  async getApproval(ctx: RequestContext, input: GetApprovalInput): Promise<ApprovalView> {
    assertPermission(ctx, "approvals.read");

    const database = await this.getDatabase();
    const [req] = await database
      .select()
      .from(approvalRequests)
      .where(eq(approvalRequests.id, input.approvalRequestId));

    if (!req) {
      throw new AppError(ErrorCode.NOT_FOUND, "Approval request not found");
    }

    const decisions = await database
      .select()
      .from(approvalDecisions)
      .where(eq(approvalDecisions.requestId, req.id))
      .orderBy(approvalDecisions.createdAt);

    const needed = await computeApproverSet(
      req.requestedBy,
      database,
      approverExclusions(req.type, req.payload),
    );
    const decidedIds = new Set(decisions.map((d) => d.decidedBy));
    const pendingApprovers = needed.filter((id) => !decidedIds.has(id));

    const ageHours = (Date.now() - req.createdAt.getTime()) / (1000 * 60 * 60);

    return {
      id: req.id,
      type: req.type,
      subject: { type: req.subjectType, id: req.subjectId },
      payloadSummary: payloadSummaryFor(req.type, req.payload),
      payload: req.payload as ApprovalPayload,
      requestedBy: req.requestedBy,
      status: req.status,
      decisions: decisions.map((d) => ({
        decidedBy: d.decidedBy,
        decision: d.decision as ApprovalDecisionKind,
        comment: d.comment,
        createdAt: d.createdAt.toISOString(),
      })),
      pendingApprovers,
      approvers: await describeApprovers(database, needed, decisions),
      ageHours: Math.max(0, Math.round(ageHours * 10) / 10),
      error: req.error,
      appliedAt: req.appliedAt ? req.appliedAt.toISOString() : null,
    };
  }

  async approveRequest(
    ctx: RequestContext,
    input: ApproveRequestInput,
    tx?: TxCtx,
  ): Promise<DecideResult> {
    assertPermission(ctx, "approvals.decide");

    const { withTx } = await import("@/lib/db");
    return await withTx(async (actionTx) => {
      return await this.decide(
        input.approvalRequestId,
        ctx.userId,
        "approve",
        input.comment,
        actionTx,
      );
    }, tx);
  }

  async rejectRequest(
    ctx: RequestContext,
    input: RejectRequestInput,
    tx?: TxCtx,
  ): Promise<DecideResult> {
    assertPermission(ctx, "approvals.decide");

    const { withTx } = await import("@/lib/db");
    return await withTx(async (actionTx) => {
      return await this.decide(
        input.approvalRequestId,
        ctx.userId,
        "reject",
        input.comment,
        actionTx,
      );
    }, tx);
  }

  async cancelRequest(
    ctx: RequestContext,
    input: CancelRequestInput,
    tx?: TxCtx,
  ): Promise<DecideResult> {
    const { withTx } = await import("@/lib/db");
    return await withTx(async (actionTx) => {
      const [req] = await actionTx
        .select()
        .from(approvalRequests)
        .where(eq(approvalRequests.id, input.approvalRequestId))
        .for("update");

      if (!req) {
        throw new AppError(ErrorCode.NOT_FOUND, "Approval request not found");
      }

      if (req.requestedBy !== ctx.userId) {
        throw new AppError(
          ErrorCode.FORBIDDEN,
          "Only the original requester can cancel an approval request",
        );
      }

      if (req.status !== "pending") {
        throw new AppError(
          ErrorCode.STATE_INVALID,
          `Cannot cancel approval request in status: ${req.status}`,
        );
      }

      await actionTx
        .update(approvalRequests)
        .set({ status: "cancelled" })
        .where(eq(approvalRequests.id, req.id));

      // Cancel undoes the request like a reject does (publish -> back to draft). Without this the
      // product stays 'pending_approval' with no request: it cannot be approved or resubmitted.
      const rejectHandler = this.getRejectHandler(req.type);
      if (rejectHandler) {
        await rejectHandler(
          {
            requestId: req.id,
            type: req.type,
            subject: { type: req.subjectType, id: req.subjectId },
            requestedBy: req.requestedBy,
            decidedBy: ctx.userId,
          },
          req.payload as ApprovalPayload,
          actionTx,
        );
      }

      await auditService.log(
        ctx,
        "API-ADM-04 approval.cancel",
        { type: "approval_request", id: req.id },
        { status: "pending" },
        { status: "cancelled" },
        actionTx,
      );

      return { status: "cancelled", applied: false };
    }, tx);
  }

  async retryApply(ctx: RequestContext, input: RetryApplyInput, tx?: TxCtx): Promise<DecideResult> {
    assertPermission(ctx, "approvals.decide");

    if (!ctx.roles.includes("super_admin")) {
      throw new AppError(ErrorCode.FORBIDDEN, "Only super administrators can retry approval apply");
    }

    const { withTx } = await import("@/lib/db");
    return await withTx(async (actionTx) => {
      const [req] = await actionTx
        .select()
        .from(approvalRequests)
        .where(eq(approvalRequests.id, input.approvalRequestId));

      if (!req) {
        throw new AppError(ErrorCode.NOT_FOUND, "Approval request not found");
      }

      if (req.status !== "approved") {
        throw new AppError(
          ErrorCode.STATE_INVALID,
          `Cannot retry apply on request in status: ${req.status}`,
        );
      }

      return await this.execute(req.id, actionTx);
    }, tx);
  }
}

export function createApprovalsService(
  registry?: InMemoryApplyHandlerRegistry,
  getDb?: () => DbOrTx,
): ApprovalsService {
  return new DefaultApprovalsService(registry, getDb);
}

export const approvalsService: ApprovalsService = new DefaultApprovalsService();
