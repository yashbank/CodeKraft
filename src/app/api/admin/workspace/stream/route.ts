/**
 * GET /api/admin/workspace/stream?cursor=<n> — Server-Sent Events for the admin Tasks board.
 * Super admins only. Checks the `ws_events` cursor about once a second (one indexed read) and
 * pushes `{ cursor, taskIds, groupsChanged, typing }` when something moved. The connection is
 * closed after ~4.5 minutes, under the function limit; EventSource reconnects on its own and
 * resumes from the last cursor via `Last-Event-ID`.
 */
import { resolveRouteContext } from "@/lib/authz/resolve-route-context";
import { ErrorCode, isAppError } from "@/lib/errors";
import { assertSuperAdmin, changesSince } from "@/modules/workspace/service";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const TICK_MS = 1000;
const HEARTBEAT_MS = 15_000;
const LIFETIME_MS = 270_000;

function parseCursor(v: string | null): number | null {
  if (v === null) return null;
  const n = Number.parseInt(v, 10);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

export async function GET(req: Request) {
  let ctx;
  try {
    ctx = await resolveRouteContext(req);
    assertSuperAdmin(ctx);
  } catch (caught) {
    const status = isAppError(caught) ? caught.httpStatus : 500;
    const code = isAppError(caught) ? caught.code : ErrorCode.INTERNAL;
    return Response.json({ ok: false, error: { code } }, { status });
  }
  const authed = ctx;
  const url = new URL(req.url);
  let cursor =
    parseCursor(req.headers.get("last-event-id")) ??
    parseCursor(url.searchParams.get("cursor")) ??
    0;

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const started = Date.now();
      let lastBeat = started;
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // already closed by the client
        }
      };
      req.signal.addEventListener("abort", close);
      const send = (text: string) => {
        if (!closed) controller.enqueue(encoder.encode(text));
      };
      send(`retry: 1500\n\n`);
      while (!closed && Date.now() - started < LIFETIME_MS) {
        try {
          const changes = await changesSince(authed, cursor);
          if (changes.cursor !== cursor || changes.typing.length > 0) {
            cursor = changes.cursor;
            send(`id: ${cursor}\ndata: ${JSON.stringify(changes)}\n\n`);
            lastBeat = Date.now();
          } else if (Date.now() - lastBeat > HEARTBEAT_MS) {
            send(`: ping\n\n`);
            lastBeat = Date.now();
          }
        } catch {
          // Transient DB error: skip this tick; the client keeps its state.
        }
        await new Promise((r) => setTimeout(r, TICK_MS));
      }
      close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
