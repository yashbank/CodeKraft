"use client";

/**
 * Premium interaction primitives for the admin Tasks workspace, built on Motion
 * (motion.dev). Patterns adapted from React Bits / 21st.dev ideas (hold-to-confirm, magnetic
 * buttons, iOS toggles, spotlight cards, rolling numbers), rewritten on design tokens only.
 * Every animation respects `prefers-reduced-motion`.
 */
import * as React from "react";
import {
  animate,
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from "motion/react";
import { cn } from "@/components/ui/_utils";

// ---------------------------------------------------------------------------------------------
// Hold to confirm: press and hold for `ms`; a fill sweeps across, release early cancels.
// Keyboard: hold Enter/Space. Used for delete, archive, mark paid.
// ---------------------------------------------------------------------------------------------

export function HoldButton({
  onConfirm,
  children,
  ms = 900,
  tone = "danger",
  className,
  disabled,
  label,
}: {
  onConfirm: () => void;
  children: React.ReactNode;
  ms?: number;
  tone?: "danger" | "accent" | "success";
  className?: string;
  disabled?: boolean;
  /** Accessible name; the visible text says "Hold to …". */
  label: string;
}) {
  const progress = useMotionValue(0);
  const reduce = useReducedMotion();
  const ctrl = React.useRef<ReturnType<typeof animate> | null>(null);
  const [holding, setHolding] = React.useState(false);
  const width = useTransform(progress, (v) => `${v * 100}%`);

  const start = () => {
    if (disabled) return;
    setHolding(true);
    ctrl.current?.stop();
    ctrl.current = animate(progress, 1, {
      duration: (reduce ? ms * 0.6 : ms) / 1000,
      ease: "linear",
      onComplete: () => {
        setHolding(false);
        if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate?.(12);
        onConfirm();
        progress.set(0);
      },
    });
  };
  const cancel = () => {
    setHolding(false);
    ctrl.current?.stop();
    animate(progress, 0, { duration: 0.2 });
  };

  const fill =
    tone === "danger" ? "bg-danger-solid" : tone === "success" ? "bg-success" : "bg-accent";

  return (
    <button
      type="button"
      aria-label={`${label} (press and hold)`}
      disabled={disabled}
      onPointerDown={start}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onKeyDown={(e) => {
        if ((e.key === "Enter" || e.key === " ") && !e.repeat) {
          e.preventDefault();
          start();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === "Enter" || e.key === " ") cancel();
      }}
      onContextMenu={(e) => e.preventDefault()}
      className={cn(
        "relative inline-flex h-10 min-w-[44px] touch-none items-center justify-center gap-2 overflow-hidden rounded-lg border px-4 text-body-sm font-medium select-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50",
        tone === "danger"
          ? "border-danger/40 text-danger hover:bg-danger-soft"
          : tone === "success"
            ? "border-success/40 text-success hover:bg-success-soft"
            : "border-accent/40 text-accent-text hover:bg-accent-soft",
        className,
      )}
    >
      <motion.span
        aria-hidden
        className={cn("absolute inset-y-0 left-0 opacity-25", fill)}
        style={{ width }}
      />
      <span className="relative z-10 inline-flex items-center gap-2">
        {children}
        <span className="text-caption opacity-70">{holding ? "keep holding…" : "hold"}</span>
      </span>
    </button>
  );
}

// ---------------------------------------------------------------------------------------------
// Magnetic button: drifts toward the pointer (fine pointers only), springs back on leave.
// ---------------------------------------------------------------------------------------------

export const MagneticButton = React.forwardRef<
  HTMLButtonElement,
  React.ComponentProps<"button"> & { strength?: number }
>(function MagneticButton({ className, strength = 0.3, children, ...props }, ref) {
  const reduce = useReducedMotion();
  const x = useSpring(0, { stiffness: 300, damping: 20, mass: 0.4 });
  const y = useSpring(0, { stiffness: 300, damping: 20, mass: 0.4 });
  const inner = React.useRef<HTMLButtonElement | null>(null);
  React.useImperativeHandle(ref, () => inner.current as HTMLButtonElement);

  const onMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (reduce || e.pointerType !== "mouse" || !inner.current) return;
    const r = inner.current.getBoundingClientRect();
    x.set((e.clientX - (r.left + r.width / 2)) * strength);
    y.set((e.clientY - (r.top + r.height / 2)) * strength);
  };
  const reset = () => {
    x.set(0);
    y.set(0);
  };

  return (
    <motion.button
      ref={inner}
      style={{ x, y }}
      whileTap={reduce ? undefined : { scale: 0.96 }}
      onPointerMove={onMove}
      onPointerLeave={reset}
      className={cn(
        "relative inline-flex h-11 items-center justify-center gap-2 overflow-hidden rounded-full bg-accent px-5 text-body-sm font-semibold text-accent-fg shadow-2 transition-shadow hover:shadow-glow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50",
        className,
      )}
      {...(props as React.ComponentProps<typeof motion.button>)}
    >
      {children}
    </motion.button>
  );
});

// ---------------------------------------------------------------------------------------------
// iOS-style toggle: springy knob that stretches while pressed.
// ---------------------------------------------------------------------------------------------

export function IosToggle({
  checked,
  onChange,
  label,
  disabled,
  tone = "success",
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
  tone?: "success" | "accent";
}) {
  const [pressed, setPressed] = React.useState(false);
  const reduce = useReducedMotion();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      onPointerDown={() => setPressed(true)}
      onPointerUp={() => setPressed(false)}
      onPointerLeave={() => setPressed(false)}
      className={cn(
        "relative inline-flex h-[31px] w-[51px] shrink-0 items-center rounded-full p-[2px] transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50",
        checked ? (tone === "success" ? "bg-success" : "bg-accent") : "bg-border-strong",
      )}
    >
      <motion.span
        layout={!reduce}
        transition={{ type: "spring", stiffness: 600, damping: 32 }}
        className={cn(
          "block h-[27px] rounded-full bg-surface shadow-2",
          checked ? "ml-auto" : "mr-auto",
        )}
        animate={{ width: pressed && !reduce ? 33 : 27 }}
      />
    </button>
  );
}

// ---------------------------------------------------------------------------------------------
// Animated number: springs between values (money, counts).
// ---------------------------------------------------------------------------------------------

export function AnimatedNumber({
  value,
  format,
  className,
}: {
  value: number;
  format: (n: number) => string;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const mv = useSpring(value, { stiffness: 140, damping: 22 });
  const [text, setText] = React.useState(() => format(value));
  React.useEffect(() => {
    if (reduce) {
      setText(format(value));
      return;
    }
    mv.set(value);
  }, [value, reduce, mv, format]);
  React.useEffect(() => {
    if (reduce) return;
    // Spring output is fractional; format the rounded integer (minor units or counts).
    return mv.on("change", (v) => setText(format(Math.round(v))));
  }, [mv, reduce, format]);
  return (
    <span className={cn("tabular-nums", className)} aria-live="polite">
      {text}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// Spotlight card: soft radial highlight follows the pointer; lifts on hover.
// ---------------------------------------------------------------------------------------------

export function SpotlightCard({ className, children, ...props }: React.ComponentProps<"div">) {
  const mx = useMotionValue(-200);
  const my = useMotionValue(-200);
  const bg = useMotionTemplate`radial-gradient(220px circle at ${mx}px ${my}px, var(--color-accent-soft), transparent 70%)`;
  return (
    <div
      onPointerMove={(e) => {
        if (e.pointerType !== "mouse") return;
        const r = e.currentTarget.getBoundingClientRect();
        mx.set(e.clientX - r.left);
        my.set(e.clientY - r.top);
      }}
      onPointerLeave={() => {
        mx.set(-200);
        my.set(-200);
      }}
      className={cn("group/spot relative overflow-hidden", className)}
      {...props}
    >
      <motion.div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover/spot:opacity-100"
        style={{ background: bg }}
      />
      <div className="relative">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Segmented control with a sliding pill (iOS style).
// ---------------------------------------------------------------------------------------------

export function Segmented<V extends string>({
  value,
  onChange,
  options,
  id,
  className,
  size = "md",
}: {
  value: V;
  onChange: (v: V) => void;
  options: readonly { value: V; label: React.ReactNode }[];
  /** Unique per instance so the pill animation does not jump between controls. */
  id: string;
  className?: string;
  size?: "sm" | "md";
}) {
  return (
    <div
      role="radiogroup"
      className={cn("inline-flex rounded-full border border-border bg-surface p-1", className)}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={cn(
              "relative rounded-full font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              size === "sm" ? "h-8 px-3 text-caption" : "h-9 px-4 text-body-sm",
              active ? "text-accent-fg" : "text-fg-muted hover:text-fg",
            )}
          >
            {active ? (
              <motion.span
                layoutId={`seg-${id}`}
                className="absolute inset-0 rounded-full bg-accent shadow-1"
                transition={{ type: "spring", stiffness: 500, damping: 38 }}
              />
            ) : null}
            <span className="relative z-10 inline-flex items-center gap-1.5">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Small round avatar with initials, colour from a stable chart token. */
export function Initials({
  name,
  className,
  title,
}: {
  name: string;
  className?: string;
  title?: string;
}) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
  const tones = ["bg-chart-1", "bg-chart-2", "bg-chart-3", "bg-chart-4", "bg-chart-5"];
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (
    <span
      title={title ?? name}
      className={cn(
        "inline-flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-inverse-fg ring-2 ring-elevated",
        tones[h % tones.length],
        className,
      )}
    >
      {initials || "?"}
    </span>
  );
}
