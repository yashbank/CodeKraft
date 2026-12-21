"use client";

/**
 * Client state for the Tasks workspace: the board snapshot, live updates over SSE, and an
 * optimistic `mutate` helper. Own edits apply instantly; the server confirms and the stream
 * brings in the other admin's edits about a second later. When SSE is unavailable the hook
 * falls back to polling every 4 s while the tab is visible.
 */
import * as React from "react";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/actions/envelope";
import { money as formatMoney } from "@/components/admin/format";
import { isCurrency } from "@/lib/money";
import { wsGetBoard } from "@/modules/workspace/admin-mutations";
import type { WsBoard, WsChanges } from "@/modules/workspace/types";

/** Task budgets stay in the currency the partners agreed (no viewer conversion). */
export function fmtMoney(minor: number, currency = "INR"): string {
  return formatMoney({ amountMinor: minor, currency: isCurrency(currency) ? currency : "INR" });
}

/** Compact form for cards: ₹42k, ₹1.2L style is avoided to stay currency-neutral. */
export function fmtMoneyShort(minor: number, currency = "INR"): string {
  const full = fmtMoney(minor, currency);
  return full.replace(/\.00$/, "");
}

type Listener = (changes: WsChanges) => void;

export interface Workspace {
  board: WsBoard;
  setBoard: React.Dispatch<React.SetStateAction<WsBoard>>;
  refresh: () => Promise<void>;
  /** Apply `optimistic` now, run `call`, roll back (refresh) and toast on failure. */
  mutate: <T>(
    call: () => Promise<ActionResult<T>>,
    optimistic?: (b: WsBoard) => WsBoard,
    opts?: { success?: string },
  ) => Promise<T | null>;
  subscribe: (fn: Listener) => () => void;
  typing: Map<string, Set<string>>;
  live: "connecting" | "live" | "polling";
  memberName: (id: string | null | undefined) => string;
}

export function useWorkspace(initial: WsBoard): Workspace {
  const [board, setBoard] = React.useState(initial);
  const [live, setLive] = React.useState<Workspace["live"]>("connecting");
  const [typing, setTyping] = React.useState<Map<string, Set<string>>>(new Map());
  const listeners = React.useRef(new Set<Listener>());
  const cursorRef = React.useRef(initial.cursor);
  const inflight = React.useRef<Promise<void> | null>(null);
  const again = React.useRef(false);

  const refresh = React.useCallback(async () => {
    // Coalesce bursts: one fetch in flight, at most one queued behind it.
    if (inflight.current) {
      again.current = true;
      return inflight.current;
    }
    const run = (async () => {
      do {
        again.current = false;
        const res = await wsGetBoard();
        if (res.ok) {
          cursorRef.current = Math.max(cursorRef.current, res.data.cursor);
          setBoard(res.data);
        }
      } while (again.current);
    })();
    inflight.current = run;
    try {
      await run;
    } finally {
      inflight.current = null;
    }
  }, []);

  const handleChanges = React.useCallback(
    (c: WsChanges) => {
      cursorRef.current = Math.max(cursorRef.current, c.cursor);
      if (c.typing.length) {
        setTyping((prev) => {
          const next = new Map(prev);
          for (const t of c.typing) {
            const set = new Set(next.get(t.taskId) ?? []);
            set.add(t.userId);
            next.set(t.taskId, set);
            window.setTimeout(() => {
              setTyping((p) => {
                const m = new Map(p);
                const s = new Set(m.get(t.taskId) ?? []);
                s.delete(t.userId);
                if (s.size) m.set(t.taskId, s);
                else m.delete(t.taskId);
                return m;
              });
            }, 4000);
          }
          return next;
        });
      }
      if (c.taskIds.length || c.groupsChanged) {
        void refresh();
        for (const fn of listeners.current) fn(c);
      }
    },
    [refresh],
  );

  // Live connection: SSE while visible, polling fallback.
  React.useEffect(() => {
    let es: EventSource | null = null;
    let poll: number | null = null;
    let failures = 0;
    let stopped = false;

    const startPolling = () => {
      if (poll !== null) return;
      setLive("polling");
      poll = window.setInterval(() => {
        if (document.visibilityState === "visible") void refresh();
      }, 4000);
    };
    const open = () => {
      if (stopped || es || typeof EventSource === "undefined") {
        if (typeof EventSource === "undefined") startPolling();
        return;
      }
      setLive("connecting");
      es = new EventSource(`/api/admin/workspace/stream?cursor=${cursorRef.current}`);
      es.onopen = () => {
        failures = 0;
        setLive("live");
        if (poll !== null) {
          window.clearInterval(poll);
          poll = null;
        }
      };
      es.onmessage = (ev) => {
        try {
          handleChanges(JSON.parse(ev.data as string) as WsChanges);
        } catch {
          // ignore malformed frame
        }
      };
      es.onerror = () => {
        failures += 1;
        if (failures >= 3) {
          es?.close();
          es = null;
          startPolling();
          // Try SSE again later.
          window.setTimeout(open, 30_000);
        }
      };
    };
    const close = () => {
      es?.close();
      es = null;
    };
    const onVis = () => {
      if (document.visibilityState === "visible") {
        void refresh();
        open();
      } else close();
    };
    open();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("online", onVis);
    return () => {
      stopped = true;
      close();
      if (poll !== null) window.clearInterval(poll);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("online", onVis);
    };
  }, [handleChanges, refresh]);

  const mutate = React.useCallback<Workspace["mutate"]>(
    async (call, optimistic, opts) => {
      if (optimistic) setBoard((b) => optimistic(b));
      const res = await call();
      if (!res.ok) {
        toast.error(res.error.message || "Could not save. Please try again.");
        void refresh();
        return null;
      }
      if (opts?.success) toast.success(opts.success);
      void refresh();
      return res.data;
    },
    [refresh],
  );

  const subscribe = React.useCallback((fn: Listener) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);

  const names = React.useMemo(
    () => new Map(board.members.map((m) => [m.id, m.name])),
    [board.members],
  );
  const memberName = React.useCallback(
    (id: string | null | undefined) => (id ? (names.get(id) ?? "Former admin") : "Unassigned"),
    [names],
  );

  return { board, setBoard, refresh, mutate, subscribe, typing, live, memberName };
}

export const WorkspaceContext = React.createContext<Workspace | null>(null);

export function useWs(): Workspace {
  const ws = React.useContext(WorkspaceContext);
  if (!ws) throw new Error("useWs outside WorkspaceContext");
  return ws;
}
