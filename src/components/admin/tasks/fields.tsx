"use client";

/** Small form pieces shared by the Tasks dialogs and panel. Native selects for mobile comfort. */
import * as React from "react";
import { cn } from "@/components/ui/_utils";
import { parseMinor, isCurrency, toDecimalString } from "@/lib/money";

export const fieldClass =
  "h-10 w-full rounded-lg border border-border bg-surface px-3 text-body-sm text-fg outline-none transition-colors placeholder:text-fg-subtle focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50";

export function Field({
  label,
  children,
  hint,
  className,
  group,
}: {
  label: string;
  children: React.ReactNode;
  hint?: React.ReactNode;
  className?: string;
  /** Render a labelled group instead of a <label> (for segmented controls / several inputs). */
  group?: boolean;
}) {
  const inner = (
    <>
      <span className="text-caption font-medium text-fg-muted">{label}</span>
      {children}
      {hint ? <span className="text-caption text-fg-subtle">{hint}</span> : null}
    </>
  );
  return group ? (
    <div role="group" aria-label={label} className={cn("grid gap-1.5", className)}>
      {inner}
    </div>
  ) : (
    <label className={cn("grid gap-1.5", className)}>{inner}</label>
  );
}

export function NativeSelect({ className, children, ...props }: React.ComponentProps<"select">) {
  return (
    <select className={cn(fieldClass, "appearance-auto pr-8", className)} {...props}>
      {children}
    </select>
  );
}

/**
 * Money input in major units ("42,000.50"); reports integer minor units, or null when empty.
 * Commits on blur / Enter so partial typing never saves a wrong number.
 */
export function MoneyInput({
  value,
  currency,
  onCommit,
  placeholder,
  ariaLabel,
  allowNull = true,
  className,
}: {
  value: number | null;
  currency: string;
  onCommit: (minor: number | null) => void;
  placeholder?: string;
  ariaLabel: string;
  allowNull?: boolean;
  className?: string;
}) {
  const cur = isCurrency(currency) ? currency : "INR";
  const shown = value === null ? "" : toDecimalString(value).replace(/\.00$/, "");
  const [text, setText] = React.useState(shown);
  const [error, setError] = React.useState(false);
  React.useEffect(() => setText(shown), [shown]);

  const commit = () => {
    const trimmed = text.trim();
    if (trimmed === "") {
      setError(false);
      if (allowNull) {
        if (value !== null) onCommit(null);
      } else {
        setText(shown);
      }
      return;
    }
    try {
      const minor = parseMinor(trimmed, cur);
      if (minor < 0) throw new Error("negative");
      setError(false);
      if (minor !== value) onCommit(minor);
    } catch {
      setError(true);
    }
  };

  return (
    <input
      inputMode="decimal"
      aria-label={ariaLabel}
      aria-invalid={error || undefined}
      placeholder={placeholder ?? "0"}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      className={cn(fieldClass, "tabular-nums", error && "border-danger", className)}
    />
  );
}

/** Text input that saves on blur/Enter only when changed. */
export function CommitInput({
  value,
  onCommit,
  className,
  multiline,
  wrap,
  ...props
}: Omit<React.ComponentProps<"input">, "value" | "onChange"> & {
  value: string;
  onCommit: (v: string) => void;
  multiline?: boolean;
  /** Single-line value that wraps onto more lines instead of scrolling (titles on phones). */
  wrap?: boolean;
}) {
  const [text, setText] = React.useState(value);
  React.useEffect(() => setText(value), [value]);
  const commit = () => {
    if (text.trim() !== value.trim()) onCommit(text.trim());
  };
  if (wrap) {
    return (
      <textarea
        rows={1}
        value={text}
        maxLength={props.maxLength}
        aria-label={props["aria-label"]}
        onChange={(e) => setText(e.target.value.replace(/\n/g, " "))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            (e.target as HTMLTextAreaElement).blur();
          }
          if (e.key === "Escape") {
            setText(value);
            (e.target as HTMLTextAreaElement).blur();
          }
        }}
        className={cn(fieldClass, "field-sizing-content resize-none py-1 leading-snug", className)}
      />
    );
  }
  if (multiline) {
    return (
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        placeholder={props.placeholder}
        aria-label={props["aria-label"]}
        className={cn(fieldClass, "min-h-28 resize-y py-2 leading-relaxed", className)}
      />
    );
  }
  return (
    <input
      {...props}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") {
          setText(value);
          (e.target as HTMLInputElement).blur();
        }
      }}
      className={cn(fieldClass, className)}
    />
  );
}

export const STATUS_META = {
  todo: { label: "To do", dot: "bg-fg-subtle" },
  in_progress: { label: "In progress", dot: "bg-info" },
  review: { label: "Review", dot: "bg-warning" },
  done: { label: "Done", dot: "bg-success" },
} as const;

export const PRIORITY_META = {
  low: { label: "Low", cls: "bg-muted text-fg-muted" },
  medium: { label: "Medium", cls: "bg-info-soft text-info" },
  high: { label: "High", cls: "bg-danger-soft text-danger" },
} as const;

export const PAYMENT_META = {
  none: null,
  unpaid: { label: "Unpaid", cls: "bg-warning-soft text-warning" },
  partial: { label: "Partly paid", cls: "bg-info-soft text-info" },
  paid: { label: "Paid", cls: "bg-success-soft text-success" },
} as const;

export const GROUP_DOT: Record<string, string> = {
  "chart-1": "bg-chart-1",
  "chart-2": "bg-chart-2",
  "chart-3": "bg-chart-3",
  "chart-4": "bg-chart-4",
  "chart-5": "bg-chart-5",
};

export function fmtDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}
