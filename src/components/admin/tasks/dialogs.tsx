"use client";

/** New task and group create/edit dialogs. */
import * as React from "react";
import { motion } from "motion/react";
import { CheckIcon } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/_utils";
import {
  wsCreateGroup,
  wsCreateTask,
  wsDeleteGroup,
  wsUpdateGroup,
} from "@/modules/workspace/admin-mutations";
import { GROUP_COLORS, type TaskPriority, type TaskStatus } from "@/modules/workspace/types";
import type { WsGroupView } from "@/modules/workspace/types";
import { Field, GROUP_DOT, NativeSelect, PRIORITY_META, STATUS_META, fieldClass } from "./fields";
import { HoldButton, MagneticButton, Segmented } from "./primitives";
import { useWs } from "./use-workspace";

export function NewTaskDialog({
  open,
  onOpenChange,
  defaults,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  defaults: { groupId: string | null; status: TaskStatus };
  onCreated: (id: string) => void;
}) {
  const ws = useWs();
  const [title, setTitle] = React.useState("");
  const [groupId, setGroupId] = React.useState<string>(defaults.groupId ?? "");
  const [assigneeId, setAssigneeId] = React.useState<string>(ws.board.me);
  const [dueDate, setDueDate] = React.useState("");
  const [priority, setPriority] = React.useState<TaskPriority>("medium");
  const [status, setStatus] = React.useState<TaskStatus>(defaults.status);
  const [checklist, setChecklist] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setTitle("");
      setGroupId(defaults.groupId ?? "");
      setAssigneeId(ws.board.me);
      setDueDate("");
      setPriority("medium");
      setStatus(defaults.status);
      setChecklist("");
    }
  }, [open, defaults.groupId, defaults.status, ws.board.me]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    const items = checklist
      .split("\n")
      .map((l) => l.replace(/^[-*•\s]+/, "").trim())
      .filter(Boolean);
    const created = await ws.mutate(
      () =>
        wsCreateTask({
          title: title.trim(),
          groupId: groupId || null,
          assigneeId: assigneeId || null,
          dueDate: dueDate || null,
          priority,
          status,
          checklist: items.length ? items : undefined,
        }),
      undefined,
      { success: "Task added" },
    );
    setBusy(false);
    if (created) {
      onOpenChange(false);
      onCreated(created.id);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md" className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New task</DialogTitle>
          <DialogDescription>Budget, cuts and files can be added after creating.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <Field label="What needs doing?">
            <input
              required
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Acme — Instagram content, December"
              className={fieldClass}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Group / project">
              <NativeSelect value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                <option value="">No group</option>
                {ws.board.groups
                  .filter((g) => !g.archived)
                  .map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
              </NativeSelect>
            </Field>
            <Field label="Assignee">
              <NativeSelect value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
                <option value="">Unassigned</option>
                {ws.board.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id === ws.board.me ? `${m.name} (me)` : m.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Due date">
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className={fieldClass}
              />
            </Field>
            <Field label="Status">
              <NativeSelect
                value={status}
                onChange={(e) => setStatus(e.target.value as TaskStatus)}
              >
                {Object.entries(STATUS_META).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field label="Priority" group>
            <Segmented
              id="new-priority"
              value={priority}
              onChange={setPriority}
              options={(["low", "medium", "high"] as const).map((p) => ({
                value: p,
                label: PRIORITY_META[p].label,
              }))}
            />
          </Field>
          <Field label="Checklist" hint="One item per line. Optional.">
            <textarea
              value={checklist}
              onChange={(e) => setChecklist(e.target.value)}
              placeholder={"Plan content calendar\nShoot reels\nSchedule posts"}
              className={cn(fieldClass, "min-h-24 py-2")}
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <MagneticButton type="submit" disabled={!title.trim() || busy}>
              {busy ? "Adding…" : "Add task"}
            </MagneticButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function GroupDialog({
  open,
  onOpenChange,
  group,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  group: WsGroupView | null;
  onSaved?: (id: string | null) => void;
}) {
  const ws = useWs();
  const [name, setName] = React.useState("");
  const [color, setColor] = React.useState<(typeof GROUP_COLORS)[number]>("chart-1");
  const [clientName, setClientName] = React.useState("");
  const [clientContact, setClientContact] = React.useState("");
  const [clientNotes, setClientNotes] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setName(group?.name ?? "");
    setColor(
      (GROUP_COLORS as readonly string[]).includes(group?.color ?? "")
        ? (group?.color as (typeof GROUP_COLORS)[number])
        : (GROUP_COLORS[ws.board.groups.length % GROUP_COLORS.length] ?? "chart-1"),
    );
    setClientName(group?.clientName ?? "");
    setClientContact(group?.clientContact ?? "");
    setClientNotes(group?.clientNotes ?? "");
  }, [open, group, ws.board.groups.length]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    const payload = {
      name: name.trim(),
      color,
      clientName,
      clientContact,
      clientNotes,
    };
    const res = group
      ? await ws.mutate(() => wsUpdateGroup({ id: group.id, ...payload }), undefined, {
          success: "Group saved",
        })
      : await ws.mutate(() => wsCreateGroup(payload), undefined, { success: "Group created" });
    setBusy(false);
    if (res) {
      onOpenChange(false);
      onSaved?.(res.id);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md" className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{group ? "Edit group" : "New group"}</DialogTitle>
          <DialogDescription>Bundle tasks for one client or project.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <Field label="Name">
            <input
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Acme — Social media retainer"
              className={fieldClass}
            />
          </Field>
          <Field label="Colour" group>
            <div className="flex gap-3">
              {GROUP_COLORS.map((c) => (
                <motion.button
                  key={c}
                  type="button"
                  whileTap={{ scale: 0.85 }}
                  aria-label={`Colour ${c}`}
                  aria-pressed={color === c}
                  onClick={() => setColor(c)}
                  className={cn(
                    "inline-flex size-9 items-center justify-center rounded-full ring-offset-2 ring-offset-elevated transition-shadow",
                    GROUP_DOT[c],
                    color === c && "ring-2 ring-fg",
                  )}
                >
                  {color === c ? <CheckIcon className="size-4 text-inverse-fg" /> : null}
                </motion.button>
              ))}
            </div>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Client name">
              <input
                value={clientName}
                maxLength={160}
                onChange={(e) => setClientName(e.target.value)}
                className={fieldClass}
              />
            </Field>
            <Field label="Client contact">
              <input
                value={clientContact}
                maxLength={200}
                onChange={(e) => setClientContact(e.target.value)}
                placeholder="Phone or email"
                className={fieldClass}
              />
            </Field>
          </div>
          <Field label="Notes">
            <textarea
              value={clientNotes}
              maxLength={4000}
              onChange={(e) => setClientNotes(e.target.value)}
              className={cn(fieldClass, "min-h-20 py-2")}
            />
          </Field>
          <DialogFooter className="flex-col-reverse gap-3 sm:flex-row sm:justify-between">
            {group ? (
              <div className="flex flex-wrap gap-2">
                <HoldButton
                  tone="accent"
                  label={group.archived ? "Restore group" : "Archive group"}
                  onConfirm={async () => {
                    const r = await ws.mutate(
                      () => wsUpdateGroup({ id: group.id, archived: !group.archived }),
                      undefined,
                      { success: group.archived ? "Group restored" : "Group archived" },
                    );
                    if (r) onOpenChange(false);
                  }}
                >
                  {group.archived ? "Restore" : "Archive"}
                </HoldButton>
                <HoldButton
                  label="Delete group"
                  onConfirm={async () => {
                    const r = await ws.mutate(() => wsDeleteGroup({ id: group.id }), undefined, {
                      success: "Group deleted. Its tasks were kept.",
                    });
                    if (r) {
                      onOpenChange(false);
                      onSaved?.(null);
                    }
                  }}
                >
                  Delete
                </HoldButton>
              </div>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <MagneticButton type="submit" disabled={!name.trim() || busy}>
                {busy ? "Saving…" : group ? "Save" : "Create group"}
              </MagneticButton>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
