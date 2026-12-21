# Admin Tasks workspace — build plan

Status: planned 2026-12-21, awaiting approval. Branch: `feat/admin-tasks` (from `fix/responsive` HEAD).

## Goal

A private `/admin/tasks` area, visible only to `super_admin`, where partners record work,
budgets, cuts and payments, group tasks by project, and discuss them in near-real time.
Fully isolated: new tables only, no reads or writes to any existing business table.

## Isolation and safety rules

- New tables only, all prefixed `ws_` (workspace). Only FK out is `users.id` (author/assignee).
  No existing table, column, index or enum is altered.
- One additive migration `0012_admin_tasks.sql`. Tested on a Neon branch first; applied to
  production only on explicit user approval.
- New module `src/modules/workspace/` with its own service, contracts, actions. Nothing
  outside it imports from it except the new route, the nav entry and the route guard.
- Access: new guard value `"super_admin"` in `src/lib/authz/admin-routes.ts` (route + nav),
  plus `assertSuperAdmin(ctx)` inside every server action and API route. UI hiding is not
  the security boundary.
- Feature flag `FEATURE_ADMIN_TASKS` (default on in dev, off in prod until approved) so the
  nav entry and route can be switched off without a redeploy of code changes.
- Existing gate (`pnpm gate`) and existing e2e must stay green; baselines stay at 0.

## Data model (Drizzle, `drizzle/schema/workspace.ts`)

| Table | Key fields |
|---|---|
| `ws_groups` | id, name, color, client_name, client_contact, client_notes, archived_at, created_by, timestamps |
| `ws_tasks` | id, group_id, title, description, status (todo/in_progress/review/done), priority (low/med/high), assignee_id, due_date, position (for board order), recurrence (none/weekly/monthly), archived_at, created_by, timestamps |
| `ws_task_checklist` | id, task_id, text, done, position |
| `ws_task_budget` | task_id (PK), currency, proposed, discount_type (amount/percent), discount_value, accepted, advance_received, balance_paid_at, payment_status (unpaid/partial/paid) |
| `ws_task_costs` | id, task_id, label, kind (freelancer/ads/tools/other), amount |
| `ws_task_splits` | id, task_id, user_id, percent (sum must be 100) |
| `ws_comments` | id, task_id, author_id, body, mentions uuid[], edited_at, deleted_at, created_at |
| `ws_attachments` | id, task_id, kind (file/link), url/storage_key, name, size, created_by |
| `ws_activity` | id, task_id, group_id, actor_id, action, before jsonb, after jsonb, created_at |
| `ws_reads` | user_id, task_id, last_read_at (unread badges) |
| `ws_events` | id bigserial, created_at — monotonic change cursor for realtime |

Money stored as integer minor units (paise), matching `src/lib/money.ts`.
Derived values are never stored: final = accepted (or proposed − discount); net = final −
Σcosts; each partner share = net × percent. Computed in one pure function, unit-tested.

## Realtime ("super quick")

- Optimistic UI on every action, so your own changes show instantly.
- SSE endpoint `GET /api/admin/workspace/stream`: holds the connection, checks
  `max(ws_events.id)` about every 1 s (a single indexed read), pushes the changed task ids,
  the client refetches only those. Reconnects automatically with the last cursor.
  Node runtime on Fluid Compute; no new infra, no third-party service.
- Expected latency between two admins: about 1–1.5 s. Typing indicator reuses the
  existing `typing-indicator.tsx`.

## Notifications

- In-app: reuse existing `notifications` table and admin bell (type `workspace.assigned`,
  `workspace.mention`, `workspace.overdue`). Existing service, no schema change there.
- Email: reuse existing Resend `email_outbox` flow, with a new React Email template.
- WhatsApp: existing channel is a stub behind `FEATURE_WHATSAPP_CHANNEL`; wire the
  event now, deliver once Meta Business API is approved.
- Overdue + recurring: one daily Vercel Schedule hitting a cron-auth route
  (`src/lib/cron-auth.ts` already exists).

## UI

Route `/admin/tasks` (board) and `/admin/tasks/[groupId]`. Task opens in a dialog on desktop
and a bottom sheet on mobile (existing `dialog.tsx` / `sheet.tsx`).

- Dashboard strip: open, overdue, accepted this month, pending payments.
- Groups sidebar (laptop) / horizontal chip scroller (mobile), archive toggle.
- Board: Kanban with drag between columns (`@dnd-kit`) on ≥1024 px; tablet 2-column
  board with horizontal scroll; mobile grouped list with swipe/segmented status.
- Filters + search (group, assignee, status, due) synced to URL params.
- Task panel tabs: Details · Budget & cuts · Discussion · Files · Activity.
- Comments: @mention autocomplete (`cmdk`, already installed), edit/delete own.
- Export: CSV via `exceljs` (installed), PDF via existing `src/pdf` renderer pattern.

Premium layer:
- `motion` (motion.dev) for layout animations, card drag lift, shared-element task open,
  number tickers on totals, list stagger. Respects `prefers-reduced-motion`.
- Custom components in `src/components/workspace/ui/`: hold-to-confirm button (delete,
  archive, mark paid), magnetic button (primary CTA, pointer devices only), iOS-style
  toggle (extends existing Radix `switch.tsx`), spotlight/tilt cards, animated counters.
  Selected React Bits / 21st.dev patterns are adapted into these files, not bulk-copied.
- Breakpoints verified: 375, 768, 1024, 1440 px. Touch targets ≥44 px.

## New dependencies

`motion`, `@dnd-kit/core`, `@dnd-kit/sortable`. All MIT, React 19 compatible. Loaded only on
`/admin/tasks` (route-level code split), so no bundle impact on the public site.

## Build order (parallel where independent)

1. Schema + migration + pure budget math + unit tests (~45 min)
2. Service + server actions + guard + integration tests (~60 min) ‖ UI primitives (~45 min)
3. Pages: board, filters, task panel, budget/cuts, comments (~75 min)
4. SSE realtime + notifications + schedule (~40 min)
5. Export, attachments, archive, recurring (~30 min)
6. Verification (~45 min): `pnpm gate`, new Playwright spec at 375/768/1440 including a
   two-browser-context test (admin A comments, admin B sees it within 2 s; non-super admin
   gets 403/redirect), existing e2e suite, axe a11y scan.

Estimated total: about 5–6 hours of agent time, then the user's UI checklist pass.

## Open items for the user

- Confirm both partners' accounts hold the `super_admin` role.
- Approve the production migration after the Neon branch test.
- Optional: 21st.dev Magic MCP needs an API key from 21st.dev to be added.
