"use client";

import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";

/** Limits of `stringListSchema` (catalog/contracts.ts). */
const MAX_ITEMS = 30;
const MAX_LENGTH = 60;

/** Adds comma- or newline-separated text to a list, skipping blanks and duplicates. */
export function addChips(items: string[], text: string): string[] {
  const next = [...items];
  for (const part of text.split(/[,\n]/)) {
    const v = part.trim().slice(0, MAX_LENGTH);
    if (v && next.length < MAX_ITEMS && !next.some((x) => x.toLowerCase() === v.toLowerCase())) {
      next.push(v);
    }
  }
  return next;
}

/**
 * Short-text chips (industry, tech stack). Enter adds; so does leaving the field, so text typed
 * just before pressing Save is never dropped. Pasting "a, b, c" adds three chips.
 */
export function ChipInput({
  id,
  items,
  onChange,
  placeholder,
}: {
  id: string;
  items: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
}) {
  const [draft, setDraft] = React.useState("");
  function commit() {
    if (!draft.trim()) return;
    onChange(addChips(items, draft));
    setDraft("");
  }
  return (
    <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border border-border-strong bg-surface px-2 py-1">
      {items.map((t) => (
        <Badge key={t} tone="accent" className="gap-1 pr-1">
          {t}
          <button
            type="button"
            aria-label={`Remove ${t}`}
            onClick={() => onChange(items.filter((x) => x !== t))}
            className="grid size-4 place-items-center rounded-full hover:bg-danger-soft"
          >
            ×
          </button>
        </Badge>
      ))}
      <Input
        id={id}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
        placeholder={placeholder}
        className="h-7 min-w-32 flex-1 border-0 px-1"
      />
    </div>
  );
}
