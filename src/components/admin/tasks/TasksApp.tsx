"use client";

/**
 * Admin Tasks workspace (super admins only). Board on tablet/laptop (drag between columns),
 * list on phones (switchable), group chips, filters synced to the URL, stats strip, inbox of
 * mentions/assignments, CSV export and a printable summary.
 */
import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlertTriangleIcon,
  AtSignIcon,
  BellIcon,
  CalendarIcon,
  CheckSquareIcon,
  DownloadIcon,
  FolderPlusIcon,
  KanbanSquareIcon,
  ListIcon,
  MessageCircleIcon,
  PencilIcon,
  PlusIcon,
  PrinterIcon,
  RepeatIcon,
  SearchIcon,
  UserPlusIcon,
  WalletIcon,
  CircleDotIcon,
} from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/components/ui/_utils";
import { toDecimalString } from "@/lib/money";
import { useIsMobile } from "@/components/ui/_use-mobile";
import { wsMoveTask } from "@/modules/workspace/admin-mutations";
import {
  TASK_STATUSES,
  type TaskStatus,
  type WsBoard,
  type WsTaskCard,
} from "@/modules/workspace/types";
import { GroupDialog, NewTaskDialog } from "./dialogs";
import {
  GROUP_DOT,
  NativeSelect,
  PAYMENT_META,
  PRIORITY_META,
  STATUS_META,
  fieldClass,
  fmtDate,
  timeAgo,
} from "./fields";
import {
  AnimatedNumber,
  Initials,
  IosToggle,
  MagneticButton,
  Segmented,
  SpotlightCard,
} from "./primitives";
import { TaskPanel } from "./TaskPanel";
import { WorkspaceContext, fmtMoney, fmtMoneyShort, useWorkspace, useWs } from "./use-workspace";

type View = "board" | "list";

export function TasksApp({ initial }: { initial: WsBoard }) {
  const ws = useWorkspace(initial);
  return (
    <WorkspaceContext.Provider value={ws}>
      <TasksScreen />
    </WorkspaceContext.Provider>
  );
}

function useUrlState() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const get = (k: string) => params.get(k) ?? "";
  const set = React.useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === "") next.delete(k);
        else next.set(k, v);
      }
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );
  return { get, set };
}

function TasksScreen() {
  const ws = useWs();
  const { board } = ws;
  const isMobile = useIsMobile();
  const url = useUrlState();

  const group = url.get("group"); // "" = all, "none" = ungrouped, else id
  const who = url.get("who"); // "" all, "me", "<id>", "none"
  const status = url.get("status") as TaskStatus | "";
  const due = url.get("due"); // "", "overdue", "week"
  const q = url.get("q");
  const archived = url.get("archived") === "1";
  const openTask = url.get("task") || null;
  const [view, setView] = React.useState<View>("board");
  const [viewChosen, setViewChosen] = React.useState(false);
  React.useEffect(() => {
    if (!viewChosen) setView(isMobile ? "list" : "board");
  }, [isMobile, viewChosen]);

  const [search, setSearch] = React.useState(q);
  React.useEffect(() => {
    const t = window.setTimeout(() => {
      if (search !== q) url.set({ q: search || null });
    }, 250);
    return () => window.clearTimeout(t);
  }, [search, q, url]);

  const [newTaskOpen, setNewTaskOpen] = React.useState(false);
  const [newTaskStatus, setNewTaskStatus] = React.useState<TaskStatus>("todo");
  const [groupDialog, setGroupDialog] = React.useState<{ open: boolean; id: string | null }>({
    open: false,
    id: null,
  });

  const weekAhead = React.useMemo(
    () => new Date(Date.now() + (330 + 7 * 24 * 60) * 60_000).toISOString().slice(0, 10),
    [],
  );

  const visibleGroups = board.groups.filter((g) => archived || !g.archived);

  const filtered = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    const archivedGroupIds = new Set(board.groups.filter((g) => g.archived).map((g) => g.id));
    return board.tasks.filter((t) => {
      if (!archived && (t.archived || (t.groupId && archivedGroupIds.has(t.groupId)))) return false;
      if (group === "none" ? t.groupId !== null : group && t.groupId !== group) return false;
      if (
        who === "me"
          ? t.assigneeId !== board.me
          : who === "none"
            ? t.assigneeId !== null
            : who && t.assigneeId !== who
      )
        return false;
      if (status && t.status !== status) return false;
      if (due === "overdue" && !t.overdue) return false;
      if (due === "week" && (!t.dueDate || t.dueDate > weekAhead || t.status === "done"))
        return false;
      if (needle && !t.title.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [board.tasks, board.groups, board.me, archived, group, who, status, due, q, weekAhead]);

  const filtersActive = Boolean(who || status || due || q || group);
  const groupById = React.useMemo(
    () => new Map(board.groups.map((g) => [g.id, g])),
    [board.groups],
  );
  const editingGroup = groupDialog.id ? (groupById.get(groupDialog.id) ?? null) : null;

  const openNewTask = (s: TaskStatus = "todo") => {
    setNewTaskStatus(s);
    setNewTaskOpen(true);
  };

  // Keyboard: "n" new task, "/" search.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "n") {
        e.preventDefault();
        openNewTask();
      }
      if (e.key === "/") {
        e.preventDefault();
        document.getElementById("ws-search")?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="mx-auto w-full max-w-[1600px] pb-24 sm:pb-8">
      {/* Header */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-h2">Tasks</h1>
            <LiveDot state={ws.live} />
          </div>
          <p className="text-body-sm text-fg-muted">
            Private to super admins. Work, budgets and cuts for{" "}
            {board.members.map((m) => m.name.split(" ")[0]).join(" & ")}.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Inbox onOpen={(id) => url.set({ task: id })} />
          <ExportMenu tasks={filtered} />
          <button
            type="button"
            onClick={() => setGroupDialog({ open: true, id: null })}
            className="hidden h-11 items-center gap-2 rounded-full border border-border-strong px-4 text-body-sm font-medium hover:border-accent hover:text-accent-text sm:inline-flex"
          >
            <FolderPlusIcon className="size-4" /> Group
          </button>
          <MagneticButton
            onClick={() => openNewTask()}
            className="hidden sm:inline-flex"
            aria-keyshortcuts="n"
          >
            <PlusIcon className="size-4" /> New task
          </MagneticButton>
        </div>
      </div>

      {/* Stats */}
      <Stats />

      {/* Groups */}
      <div className="-mx-4 mb-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <LayoutGroup id="groups">
          <div className="flex w-max items-center gap-2 pb-1">
            <GroupChip
              active={group === ""}
              onClick={() => url.set({ group: null })}
              label="All"
              count={board.tasks.filter((t) => !t.archived).length}
            />
            {visibleGroups.map((g) => (
              <GroupChip
                key={g.id}
                active={group === g.id}
                onClick={() => url.set({ group: g.id })}
                onEdit={() => setGroupDialog({ open: true, id: g.id })}
                label={g.name}
                count={g.openCount}
                dot={GROUP_DOT[g.color] ?? "bg-chart-1"}
                muted={g.archived}
                sub={g.acceptedTotalMinor > 0 ? fmtMoneyShort(g.acceptedTotalMinor) : undefined}
              />
            ))}
            {board.tasks.some((t) => t.groupId === null && !t.archived) ? (
              <GroupChip
                active={group === "none"}
                onClick={() => url.set({ group: "none" })}
                label="No group"
              />
            ) : null}
            <button
              type="button"
              onClick={() => setGroupDialog({ open: true, id: null })}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-dashed border-border-strong px-3 text-body-sm text-fg-muted hover:border-accent hover:text-accent-text"
            >
              <PlusIcon className="size-4" /> Group
            </button>
          </div>
        </LayoutGroup>
      </div>
      {group && group !== "none" && groupById.get(group) ? <GroupInfo id={group} /> : null}

      {/* Toolbar */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-56">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-subtle" />
          <input
            id="ws-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tasks  ( / )"
            aria-label="Search tasks"
            className={cn(fieldClass, "pl-9")}
          />
        </div>
        <NativeSelect
          aria-label="Assignee"
          value={who}
          onChange={(e) => url.set({ who: e.target.value || null })}
          className="w-auto min-w-0 flex-1 basis-32 sm:flex-none"
        >
          <option value="">Everyone</option>
          <option value="me">Assigned to me</option>
          {board.members
            .filter((m) => m.id !== board.me)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          <option value="none">Unassigned</option>
        </NativeSelect>
        <NativeSelect
          aria-label="Due"
          value={due}
          onChange={(e) => url.set({ due: e.target.value || null })}
          className="w-auto min-w-0 flex-1 basis-32 sm:flex-none"
        >
          <option value="">Any due date</option>
          <option value="overdue">Overdue</option>
          <option value="week">Due in 7 days</option>
        </NativeSelect>
        {view === "list" ? (
          <NativeSelect
            aria-label="Status"
            value={status}
            onChange={(e) => url.set({ status: e.target.value || null })}
            className="w-auto min-w-0 flex-1 basis-32 sm:flex-none"
          >
            <option value="">All statuses</option>
            {TASK_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_META[s].label}
              </option>
            ))}
          </NativeSelect>
        ) : null}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 text-body-sm text-fg-muted">
            <IosToggle
              label="Show archived"
              tone="accent"
              checked={archived}
              onChange={(v) => url.set({ archived: v ? "1" : null })}
            />
            <span className="hidden md:inline" aria-hidden>
              Archived
            </span>
          </div>
          <Segmented
            id="view"
            size="sm"
            value={view}
            onChange={(v) => {
              setViewChosen(true);
              setView(v);
              if (v === "board") url.set({ status: null });
            }}
            options={[
              {
                value: "board" as const,
                label: (
                  <>
                    <KanbanSquareIcon className="size-3.5" />
                    <span className="sr-only sm:not-sr-only">Board</span>
                  </>
                ),
              },
              {
                value: "list" as const,
                label: (
                  <>
                    <ListIcon className="size-3.5" />
                    <span className="sr-only sm:not-sr-only">List</span>
                  </>
                ),
              },
            ]}
          />
        </div>
        {filtersActive ? (
          <button
            type="button"
            onClick={() => {
              setSearch("");
              url.set({ who: null, status: null, due: null, q: null, group: null });
            }}
            className="h-9 rounded-full px-3 text-caption text-accent-text hover:bg-accent-soft"
          >
            Clear filters
          </button>
        ) : null}
      </div>

      {board.tasks.length === 0 ? (
        <EmptyBoard
          onNew={() => openNewTask()}
          onGroup={() => setGroupDialog({ open: true, id: null })}
        />
      ) : view === "board" ? (
        <Board
          tasks={filtered}
          canDrag={!filtersActive || Boolean(group && !who && !due && !q)}
          onOpen={(id) => url.set({ task: id })}
          onAdd={openNewTask}
        />
      ) : (
        <ListView tasks={filtered} onOpen={(id) => url.set({ task: id })} />
      )}

      {/* Mobile floating action button */}
      <div className="fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 sm:hidden">
        <motion.button
          type="button"
          whileTap={{ scale: 0.9 }}
          onClick={() => openNewTask()}
          aria-label="New task"
          className="inline-flex size-14 items-center justify-center rounded-full bg-accent text-accent-fg shadow-4"
        >
          <PlusIcon className="size-6" />
        </motion.button>
      </div>

      <NewTaskDialog
        open={newTaskOpen}
        onOpenChange={setNewTaskOpen}
        defaults={{ groupId: group && group !== "none" ? group : null, status: newTaskStatus }}
        onCreated={(id) => url.set({ task: id })}
      />
      <GroupDialog
        open={groupDialog.open}
        onOpenChange={(v) => setGroupDialog((s) => ({ ...s, open: v }))}
        group={editingGroup}
        onSaved={(id) => {
          if (id === null) url.set({ group: null });
        }}
      />
      <TaskPanel taskId={openTask} onClose={() => url.set({ task: null })} />
    </div>
  );
}

function LiveDot({ state }: { state: "connecting" | "live" | "polling" }) {
  const label = state === "live" ? "Live" : state === "polling" ? "Syncing" : "Connecting";
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-caption text-fg-muted"
      title={label}
    >
      <span className="relative flex size-2">
        {state === "live" ? (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60 motion-reduce:hidden" />
        ) : null}
        <span
          className={cn(
            "relative inline-flex size-2 rounded-full",
            state === "live" ? "bg-success" : "bg-warning",
          )}
        />
      </span>
      {label}
    </span>
  );
}

function Stats() {
  const { board } = useWs();
  const s = board.stats;
  const count = React.useCallback((n: number) => n.toLocaleString("en-IN"), []);
  const money = React.useCallback((n: number) => fmtMoneyShort(n), []);
  const tiles = [
    { label: "Open tasks", value: s.open, fmt: count, icon: CircleDotIcon, tone: "text-info" },
    {
      label: "Overdue",
      value: s.overdue,
      fmt: count,
      icon: AlertTriangleIcon,
      tone: s.overdue ? "text-danger" : "text-fg-subtle",
    },
    {
      label: "Accepted this month",
      value: s.acceptedThisMonthMinor,
      fmt: money,
      icon: CheckSquareIcon,
      tone: "text-success",
    },
    {
      label: "Pending payments",
      value: s.pendingPaymentsMinor,
      fmt: money,
      icon: WalletIcon,
      tone: s.pendingPaymentsMinor ? "text-warning" : "text-fg-subtle",
    },
  ];
  return (
    <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {tiles.map((t, i) => (
        <motion.div
          key={t.label}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: i * 0.05 }}
        >
          <SpotlightCard className="rounded-2xl border border-border bg-surface p-4 shadow-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-caption text-fg-muted">{t.label}</span>
              <t.icon className={cn("size-4", t.tone)} />
            </div>
            <AnimatedNumber
              value={t.value}
              format={t.fmt}
              className="mt-1.5 block truncate text-h3 font-semibold"
            />
          </SpotlightCard>
        </motion.div>
      ))}
    </div>
  );
}

function GroupChip({
  active,
  onClick,
  onEdit,
  label,
  count,
  dot,
  muted,
  sub,
}: {
  active: boolean;
  onClick: () => void;
  onEdit?: () => void;
  label: string;
  count?: number;
  dot?: string;
  muted?: boolean;
  sub?: string;
}) {
  return (
    <div className={cn("group/chip relative flex items-center", muted && "opacity-60")}>
      <button
        type="button"
        onClick={onClick}
        aria-pressed={active}
        className={cn(
          "relative inline-flex h-10 items-center gap-2 rounded-full border px-3.5 text-body-sm font-medium whitespace-nowrap transition-colors",
          active
            ? "border-transparent text-accent-fg"
            : "border-border bg-surface text-fg hover:border-border-strong",
          onEdit && "pr-9",
        )}
      >
        {active ? (
          <motion.span
            layoutId="group-pill"
            className="absolute inset-0 rounded-full bg-accent"
            transition={{ type: "spring", stiffness: 500, damping: 40 }}
          />
        ) : null}
        <span className="relative z-10 inline-flex items-center gap-2">
          {dot ? <span className={cn("size-2.5 rounded-full", dot)} /> : null}
          {label}
          {count !== undefined ? (
            <span className={cn("tabular-nums", active ? "opacity-80" : "text-fg-muted")}>
              {count}
            </span>
          ) : null}
          {sub ? (
            <span
              className={cn(
                "hidden text-caption md:inline",
                active ? "opacity-80" : "text-fg-subtle",
              )}
            >
              · {sub}
            </span>
          ) : null}
        </span>
      </button>
      {onEdit ? (
        <button
          type="button"
          onClick={onEdit}
          aria-label={`Edit ${label}`}
          className={cn(
            "absolute right-1 z-10 inline-flex size-8 items-center justify-center rounded-full",
            active
              ? "text-accent-fg hover:bg-accent-hover"
              : "text-fg-subtle hover:bg-muted hover:text-fg",
          )}
        >
          <PencilIcon className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

function GroupInfo({ id }: { id: string }) {
  const { board } = useWs();
  const g = board.groups.find((x) => x.id === id);
  if (!g || !(g.clientName || g.clientContact || g.clientNotes)) return null;
  return (
    <motion.div
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: "auto" }}
      className="mb-4 overflow-hidden"
    >
      <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-xl border border-border bg-surface px-4 py-3 text-body-sm">
        {g.clientName ? (
          <span>
            <span className="text-fg-muted">Client:</span> {g.clientName}
          </span>
        ) : null}
        {g.clientContact ? (
          <span>
            <span className="text-fg-muted">Contact:</span> {g.clientContact}
          </span>
        ) : null}
        {g.clientNotes ? (
          <span className="w-full whitespace-pre-wrap text-fg-muted">{g.clientNotes}</span>
        ) : null}
      </div>
    </motion.div>
  );
}

// ---------------------------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------------------------

function TaskCardView({
  task,
  onOpen,
  dragging,
}: {
  task: WsTaskCard;
  onOpen?: () => void;
  dragging?: boolean;
}) {
  const ws = useWs();
  const g = task.groupId ? ws.board.groups.find((x) => x.id === task.groupId) : undefined;
  const pay = PAYMENT_META[task.budget.paymentStatus];
  const typing = ws.typing.get(task.id);
  return (
    <SpotlightCard
      className={cn(
        "rounded-xl border border-border bg-elevated shadow-1 transition-[box-shadow,transform] hover:-translate-y-0.5 hover:shadow-3",
        dragging && "rotate-[1.5deg] shadow-4 ring-2 ring-accent",
        task.archived && "opacity-60",
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        className="block w-full p-3.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          {g ? (
            <span className="inline-flex min-w-0 items-center gap-1.5 text-caption text-fg-muted">
              <span
                className={cn("size-2 shrink-0 rounded-full", GROUP_DOT[g.color] ?? "bg-chart-1")}
              />
              <span className="truncate">{g.name}</span>
            </span>
          ) : (
            <span />
          )}
          <span
            className={cn(
              "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium",
              PRIORITY_META[task.priority].cls,
            )}
          >
            {PRIORITY_META[task.priority].label}
          </span>
        </div>
        <p
          className={cn(
            "text-body-sm leading-snug font-medium",
            task.status === "done" && "text-fg-muted line-through",
          )}
        >
          {task.title}
        </p>

        {task.checklistTotal > 0 ? (
          <div className="mt-2.5 flex items-center gap-2">
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-success transition-[width] duration-500"
                style={{ width: `${(task.checklistDone / task.checklistTotal) * 100}%` }}
              />
            </div>
            <span className="text-[11px] text-fg-muted tabular-nums">
              {task.checklistDone}/{task.checklistTotal}
            </span>
          </div>
        ) : null}

        {task.budget.finalMinor > 0 ? (
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <span className="text-body-sm font-semibold tabular-nums">
              {fmtMoneyShort(task.budget.finalMinor, task.currency)}
            </span>
            {pay ? (
              <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", pay.cls)}>
                {pay.label}
              </span>
            ) : null}
          </div>
        ) : null}

        <div className="mt-3 flex items-center justify-between gap-2 text-caption text-fg-muted">
          <div className="flex items-center gap-3">
            {task.dueDate ? (
              <span
                className={cn(
                  "inline-flex items-center gap-1",
                  task.overdue && "font-medium text-danger",
                )}
              >
                <CalendarIcon className="size-3.5" />
                {fmtDate(task.dueDate)}
              </span>
            ) : null}
            {task.recurrence !== "none" ? (
              <RepeatIcon className="size-3.5" aria-label={`Repeats ${task.recurrence}`} />
            ) : null}
            {task.commentCount > 0 || typing ? (
              <span
                className={cn(
                  "inline-flex items-center gap-1",
                  task.unread > 0 && "font-semibold text-accent-text",
                )}
              >
                <MessageCircleIcon className="size-3.5" />
                {typing ? "typing…" : task.commentCount}
                {task.unread > 0 ? (
                  <span
                    className="size-1.5 rounded-full bg-accent"
                    aria-label={`${task.unread} unread`}
                  />
                ) : null}
              </span>
            ) : null}
          </div>
          {task.assigneeId ? (
            <Initials name={ws.memberName(task.assigneeId)} className="size-6 text-[10px]" />
          ) : (
            <UserPlusIcon className="size-4 text-fg-subtle" aria-label="Unassigned" />
          )}
        </div>
      </button>
    </SpotlightCard>
  );
}

// ---------------------------------------------------------------------------------------------
// Board (drag and drop)
// ---------------------------------------------------------------------------------------------

type Columns = Record<TaskStatus, string[]>;

function toColumns(tasks: WsTaskCard[]): Columns {
  const cols: Columns = { todo: [], in_progress: [], review: [], done: [] };
  for (const t of [...tasks].sort((a, b) => a.position - b.position)) cols[t.status].push(t.id);
  return cols;
}

function Board({
  tasks,
  canDrag,
  onOpen,
  onAdd,
}: {
  tasks: WsTaskCard[];
  canDrag: boolean;
  onOpen: (id: string) => void;
  onAdd: (s: TaskStatus) => void;
}) {
  const ws = useWs();
  const byId = React.useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const [cols, setCols] = React.useState<Columns>(() => toColumns(tasks));
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const dragging = activeId !== null;
  React.useEffect(() => {
    if (!dragging) setCols(toColumns(tasks));
  }, [tasks, dragging]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const findCol = (id: string): TaskStatus | null => {
    if ((TASK_STATUSES as readonly string[]).includes(id)) return id as TaskStatus;
    return (Object.keys(cols) as TaskStatus[]).find((k) => cols[k].includes(id)) ?? null;
  };

  const onDragStart = (e: DragStartEvent) => setActiveId(String(e.active.id));
  const onDragOver = (e: DragOverEvent) => {
    const { active, over } = e;
    if (!over) return;
    const from = findCol(String(active.id));
    const to = findCol(String(over.id));
    if (!from || !to || from === to) return;
    setCols((c) => {
      const fromItems = c[from].filter((x) => x !== active.id);
      const overIdx = c[to].indexOf(String(over.id));
      const toItems = [...c[to]];
      toItems.splice(overIdx < 0 ? toItems.length : overIdx, 0, String(active.id));
      return { ...c, [from]: fromItems, [to]: toItems };
    });
  };
  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    setActiveId(null);
    if (!over) {
      setCols(toColumns(tasks));
      return;
    }
    const id = String(active.id);
    const col = findCol(id);
    if (!col) return;
    let ordered = cols[col];
    const overIdx = ordered.indexOf(String(over.id));
    const curIdx = ordered.indexOf(id);
    if (overIdx >= 0 && curIdx !== overIdx) ordered = arrayMove(ordered, curIdx, overIdx);
    const original = byId.get(id);
    const unchanged =
      original?.status === col && JSON.stringify(toColumns(tasks)[col]) === JSON.stringify(ordered);
    setCols((c) => ({ ...c, [col]: ordered }));
    if (unchanged) return;
    // Full column order (including tasks hidden by filters keeps their relative place at the end).
    const hidden = ws.board.tasks
      .filter((t) => t.status === col && !ordered.includes(t.id) && t.id !== id)
      .sort((a, b) => a.position - b.position)
      .map((t) => t.id);
    const orderedIds = [...ordered, ...hidden];
    void ws.mutate(
      () => wsMoveTask({ id, status: col, orderedIds }),
      (b) => ({
        ...b,
        tasks: b.tasks.map((t) => {
          const idx = orderedIds.indexOf(t.id);
          return idx >= 0 ? { ...t, status: col, position: (idx + 1) * 1024 } : t;
        }),
      }),
    );
  };

  const active = activeId ? byId.get(activeId) : undefined;

  return (
    <DndContext
      id="ws-board"
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        setActiveId(null);
        setCols(toColumns(tasks));
      }}
    >
      <div className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-4 sm:mx-0 sm:px-0 lg:grid lg:snap-none lg:grid-cols-4 lg:overflow-visible">
        {TASK_STATUSES.map((s) => (
          <Column
            key={s}
            status={s}
            ids={cols[s]}
            byId={byId}
            canDrag={canDrag}
            onOpen={onOpen}
            onAdd={() => onAdd(s)}
          />
        ))}
      </div>
      <DragOverlay dropAnimation={{ duration: 220, easing: "cubic-bezier(0.2, 0, 0, 1)" }}>
        {active ? <TaskCardView task={active} dragging /> : null}
      </DragOverlay>
    </DndContext>
  );
}

function Column({
  status,
  ids,
  byId,
  canDrag,
  onOpen,
  onAdd,
}: {
  status: TaskStatus;
  ids: string[];
  byId: Map<string, WsTaskCard>;
  canDrag: boolean;
  onOpen: (id: string) => void;
  onAdd: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  const total = ids.reduce((a, id) => a + (byId.get(id)?.budget.finalMinor ?? 0), 0);
  return (
    <section
      ref={setNodeRef}
      aria-label={STATUS_META[status].label}
      className={cn(
        "flex w-[82vw] max-w-[340px] shrink-0 snap-start flex-col rounded-2xl border border-border bg-muted/40 p-2.5 transition-colors sm:w-[300px] lg:w-auto lg:max-w-none",
        isOver && "border-accent bg-accent-soft",
      )}
    >
      <header className="mb-2 flex items-center justify-between px-1.5 pt-1">
        <div className="flex items-center gap-2">
          <span className={cn("size-2 rounded-full", STATUS_META[status].dot)} />
          <h2 className="text-body-sm font-semibold">{STATUS_META[status].label}</h2>
          <span className="rounded-full bg-surface px-2 text-caption text-fg-muted tabular-nums">
            {ids.length}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {total > 0 ? (
            <span className="hidden text-caption text-fg-muted tabular-nums xl:inline">
              {fmtMoneyShort(total)}
            </span>
          ) : null}
          <button
            type="button"
            onClick={onAdd}
            aria-label={`Add task to ${STATUS_META[status].label}`}
            className="inline-flex size-8 items-center justify-center rounded-lg text-fg-muted hover:bg-surface hover:text-fg"
          >
            <PlusIcon className="size-4" />
          </button>
        </div>
      </header>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <div className="flex min-h-24 flex-1 flex-col gap-2.5">
          {ids.map((id) => {
            const t = byId.get(id);
            return t ? (
              <SortableCard key={id} task={t} disabled={!canDrag} onOpen={() => onOpen(id)} />
            ) : null;
          })}
          {ids.length === 0 ? (
            <div className="grid flex-1 place-items-center rounded-xl border border-dashed border-border py-8 text-caption text-fg-subtle">
              Drop tasks here
            </div>
          ) : null}
        </div>
      </SortableContext>
    </section>
  );
}

function SortableCard({
  task,
  disabled,
  onOpen,
}: {
  task: WsTaskCard;
  disabled: boolean;
  onOpen: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled,
  });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("touch-manipulation", isDragging && "opacity-30")}
      {...attributes}
      {...listeners}
      role="listitem"
      aria-roledescription="Draggable task"
    >
      <TaskCardView task={task} onOpen={onOpen} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------------------------

function ListView({ tasks, onOpen }: { tasks: WsTaskCard[]; onOpen: (id: string) => void }) {
  const ws = useWs();
  const sections = TASK_STATUSES.map((s) => ({
    status: s,
    items: tasks
      .filter((t) => t.status === s)
      .sort(
        (a, b) =>
          (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.position - b.position,
      ),
  })).filter((s) => s.items.length);

  if (!sections.length) {
    return (
      <p className="py-16 text-center text-body-sm text-fg-muted">No tasks match these filters.</p>
    );
  }
  return (
    <div className="grid gap-6">
      {sections.map((sec) => (
        <section key={sec.status}>
          <h2 className="mb-2 flex items-center gap-2 px-1 text-body-sm font-semibold">
            <span className={cn("size-2 rounded-full", STATUS_META[sec.status].dot)} />
            {STATUS_META[sec.status].label}
            <span className="text-fg-muted">{sec.items.length}</span>
          </h2>
          <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            <AnimatePresence initial={false}>
              {sec.items.map((t) => (
                <motion.li
                  key={t.id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                >
                  <TaskCardView task={t} onOpen={() => onOpen(t.id)} />
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        </section>
      ))}
      <span className="sr-only">{ws.board.tasks.length} tasks total</span>
    </div>
  );
}

function EmptyBoard({ onNew, onGroup }: { onNew: () => void; onGroup: () => void }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      className="grid place-items-center rounded-3xl border border-dashed border-border-strong px-6 py-16 text-center"
    >
      <div className="mb-4 inline-flex size-14 items-center justify-center rounded-2xl bg-accent-soft text-accent-text">
        <KanbanSquareIcon className="size-7" />
      </div>
      <h2 className="text-h4 font-semibold">Your shared task board</h2>
      <p className="mt-1 max-w-md text-body-sm text-fg-muted">
        Add new work, record the proposed and accepted budget, split the net between partners and
        discuss it right here.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <button
          type="button"
          onClick={onGroup}
          className="inline-flex h-11 items-center gap-2 rounded-full border border-border-strong px-4 text-body-sm font-medium hover:border-accent"
        >
          <FolderPlusIcon className="size-4" /> Create a group
        </button>
        <MagneticButton onClick={onNew}>
          <PlusIcon className="size-4" /> Add first task
        </MagneticButton>
      </div>
    </motion.div>
  );
}

// ---------------------------------------------------------------------------------------------
// Inbox and export
// ---------------------------------------------------------------------------------------------

function Inbox({ onOpen }: { onOpen: (id: string) => void }) {
  const ws = useWs();
  const items = ws.board.inbox;
  const overdueMine = ws.board.tasks.filter(
    (t) => t.overdue && !t.archived && t.assigneeId === ws.board.me,
  ).length;
  const n = items.length + (overdueMine ? 1 : 0);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Inbox, ${n} new`}
          className="relative inline-flex size-11 items-center justify-center rounded-full border border-border bg-surface hover:border-border-strong"
        >
          <BellIcon className="size-5" />
          <AnimatePresence>
            {n > 0 ? (
              <motion.span
                key={n}
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0 }}
                transition={{ type: "spring", stiffness: 600, damping: 20 }}
                className="absolute -top-0.5 -right-0.5 inline-flex min-w-5 items-center justify-center rounded-full bg-danger-solid px-1 text-[11px] font-semibold text-danger-fg"
              >
                {n}
              </motion.span>
            ) : null}
          </AnimatePresence>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,360px)] p-0">
        <div className="border-b border-border px-4 py-3 text-body-sm font-semibold">For you</div>
        <ul className="max-h-[60dvh] overflow-y-auto p-1">
          {overdueMine ? (
            <li className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-body-sm text-danger">
              <AlertTriangleIcon className="size-4 shrink-0" /> {overdueMine} of your tasks{" "}
              {overdueMine === 1 ? "is" : "are"} overdue
            </li>
          ) : null}
          {items.map((i) => (
            <li key={`${i.kind}-${i.taskId}-${i.at}`}>
              <button
                type="button"
                onClick={() => onOpen(i.taskId)}
                className="flex w-full gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-accent-soft"
              >
                <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-text">
                  {i.kind === "mention" ? (
                    <AtSignIcon className="size-3.5" />
                  ) : (
                    <UserPlusIcon className="size-3.5" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-body-sm">
                    <span className="font-medium">{ws.memberName(i.actorId)}</span>{" "}
                    {i.kind === "mention" ? "mentioned you in" : "assigned you"}{" "}
                    <span className="font-medium">{i.taskTitle}</span>
                  </span>
                  {i.excerpt ? (
                    <span className="line-clamp-2 block text-caption text-fg-muted">
                      {i.excerpt}
                    </span>
                  ) : null}
                  <span className="block text-caption text-fg-subtle">{timeAgo(i.at)}</span>
                </span>
              </button>
            </li>
          ))}
          {n === 0 ? (
            <li className="px-3 py-8 text-center text-body-sm text-fg-muted">
              You&apos;re all caught up.
            </li>
          ) : null}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function csvCell(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? "" : String(v);
  // Neutralise spreadsheet formula injection.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function ExportMenu({ tasks }: { tasks: WsTaskCard[] }) {
  const ws = useWs();
  const groupName = (id: string | null) => ws.board.groups.find((g) => g.id === id)?.name ?? "";
  const major = (minor: number) => toDecimalString(minor);

  const downloadCsv = () => {
    const head = [
      "Group",
      "Task",
      "Status",
      "Priority",
      "Assignee",
      "Due",
      "Currency",
      "Final",
      "Costs",
      "Net",
      "Due amount",
      "Payment",
      ...ws.board.members.map((m) => `${m.name} share`),
    ];
    const rows = tasks.map((t) => [
      groupName(t.groupId),
      t.title,
      STATUS_META[t.status].label,
      PRIORITY_META[t.priority].label,
      t.assigneeId ? ws.memberName(t.assigneeId) : "",
      t.dueDate ?? "",
      t.currency,
      major(t.budget.finalMinor),
      major(t.budget.costsMinor),
      major(t.budget.netMinor),
      major(t.budget.dueMinor),
      PAYMENT_META[t.budget.paymentStatus]?.label ?? "",
      ...ws.board.members.map((m) => {
        const s = t.budget.shares.find((x) => x.userId === m.id);
        return s ? major(s.amountMinor) : "";
      }),
    ]);
    const csv = [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\n");
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `tasks-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const printSummary = () => {
    const esc = (v: string) =>
      v.replace(
        /[&<>"']/g,
        (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
      );
    const byGroup = new Map<string, WsTaskCard[]>();
    for (const t of tasks) {
      const k = groupName(t.groupId) || "No group";
      byGroup.set(k, [...(byGroup.get(k) ?? []), t]);
    }
    const sections = [...byGroup.entries()]
      .map(([name, list]) => {
        const rows = list
          .map(
            (t) =>
              `<tr><td>${esc(t.title)}</td><td>${esc(STATUS_META[t.status].label)}</td><td>${esc(t.assigneeId ? ws.memberName(t.assigneeId) : "")}</td><td>${esc(t.dueDate ?? "")}</td><td class="n">${esc(fmtMoney(t.budget.finalMinor, t.currency))}</td><td class="n">${esc(fmtMoney(t.budget.costsMinor, t.currency))}</td><td class="n">${esc(fmtMoney(t.budget.netMinor, t.currency))}</td><td class="n">${esc(fmtMoney(t.budget.dueMinor, t.currency))}</td></tr>`,
          )
          .join("");
        const sum = (f: (t: WsTaskCard) => number) => list.reduce((a, t) => a + f(t), 0);
        return `<h2>${esc(name)}</h2><table><thead><tr><th>Task</th><th>Status</th><th>Assignee</th><th>Due</th><th class="n">Final</th><th class="n">Costs</th><th class="n">Net</th><th class="n">Balance due</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><td colspan="4">Total</td><td class="n">${esc(fmtMoney(sum((t) => t.budget.finalMinor)))}</td><td class="n">${esc(fmtMoney(sum((t) => t.budget.costsMinor)))}</td><td class="n">${esc(fmtMoney(sum((t) => t.budget.netMinor)))}</td><td class="n">${esc(fmtMoney(sum((t) => t.budget.dueMinor)))}</td></tr></tfoot></table>`;
      })
      .join("");
    const w = window.open("", "_blank");
    if (!w) return;
    w.document.write(
      `<!doctype html><html><head><title>Tasks summary</title><style>body{font:13px system-ui,sans-serif;margin:32px}h1{font-size:20px}h2{font-size:15px;margin-top:24px}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid currentColor;padding:6px 8px;text-align:left;vertical-align:top}th{font-size:11px;text-transform:uppercase;opacity:.7}.n{text-align:right;white-space:nowrap}tfoot td{font-weight:600}</style></head><body><h1>Tasks summary</h1><p>${esc(new Date().toLocaleString("en-IN"))} · ${tasks.length} tasks · amounts in task currency, totals assume INR</p>${sections || "<p>No tasks.</p>"}</body></html>`,
    );
    w.document.close();
    w.focus();
    w.print();
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Export"
          className="inline-flex size-11 items-center justify-center rounded-full border border-border bg-surface hover:border-border-strong"
        >
          <DownloadIcon className="size-5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 p-1">
        <button
          type="button"
          onClick={downloadCsv}
          className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-body-sm hover:bg-accent-soft"
        >
          <DownloadIcon className="size-4" /> Download CSV ({tasks.length})
        </button>
        <button
          type="button"
          onClick={printSummary}
          className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-body-sm hover:bg-accent-soft"
        >
          <PrinterIcon className="size-4" /> Print / save as PDF
        </button>
      </PopoverContent>
    </Popover>
  );
}
