"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import { CheckIcon, CopyIcon, DownloadIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { authClient } from "@/modules/auth/client";

import { Banner } from "../Banner";
import { Field } from "../RichTextField";

type Step =
  | { kind: "password" }
  | { kind: "scan"; uri: string; secret: string; qr: string | null; codes: string[] }
  | { kind: "codes"; codes: string[] };

/** Base32 secret from an otpauth:// URI, or "" when absent. */
export function secretFromUri(uri: string): string {
  try {
    return new URL(uri).searchParams.get("secret") ?? "";
  } catch {
    return "";
  }
}

/** "JBSWY3DPEHPK3PXP" -> "JBSW Y3DP EHPK 3PXP" for easier manual entry. */
export function groupSecret(secret: string): string {
  return secret.replace(/(.{4})(?=.)/g, "$1 ");
}

function errorMessage(error: { message?: string } | null | undefined, fallback: string): string {
  return error?.message || fallback;
}

function downloadCodes(codes: string[]) {
  const text = `Admin backup codes\nEach code works once.\n\n${codes.join("\n")}\n`;
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "admin-backup-codes.txt";
  a.click();
  URL.revokeObjectURL(url);
}

async function copy(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${label} copied`);
  } catch {
    toast.error("Copy failed — select the text and copy it manually.");
  }
}

/**
 * The signed-in admin's own TOTP: enable (password -> QR + manual secret -> confirm code ->
 * backup codes), regenerate backup codes, or disable. All calls go to Better Auth's twoFactor
 * plugin on the current host; the server re-checks the password and the admin role.
 */
export function SecurityDialog({
  open,
  onOpenChange,
  enabled,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  enabled: boolean;
}) {
  const router = useRouter();
  const [step, setStep] = React.useState<Step>({ kind: "password" });
  const [password, setPassword] = React.useState("");
  const [code, setCode] = React.useState("");
  const [busy, setBusy] = React.useState<null | "enable" | "verify" | "disable" | "regen">(null);
  const [error, setError] = React.useState<string | null>(null);
  const changed = React.useRef(false);

  function reset() {
    setStep({ kind: "password" });
    setPassword("");
    setCode("");
    setBusy(null);
    setError(null);
  }

  function handleOpenChange(next: boolean) {
    if (!next) {
      reset();
      if (changed.current) {
        changed.current = false;
        router.refresh();
      }
    }
    onOpenChange(next);
  }

  async function start(e: React.FormEvent) {
    e.preventDefault();
    if (!password || busy) return;
    setBusy("enable");
    setError(null);
    const { data, error: err } = await authClient.twoFactor.enable({ password });
    if (err || !data || !("totpURI" in data) || !data.totpURI) {
      setBusy(null);
      setError(errorMessage(err, "Could not start setup. Try again."));
      return;
    }
    const uri = data.totpURI;
    let qr: string | null = null;
    try {
      const QRCode = (await import("qrcode")).default;
      qr = await QRCode.toDataURL(uri, { margin: 1, width: 320, errorCorrectionLevel: "M" });
    } catch {
      qr = null;
    }
    setPassword("");
    setBusy(null);
    setStep({ kind: "scan", uri, secret: secretFromUri(uri), qr, codes: data.backupCodes ?? [] });
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    if (step.kind !== "scan" || busy) return;
    const clean = code.replace(/\s/g, "");
    if (!/^\d{6}$/.test(clean)) {
      setError("Enter the 6-digit code from your authenticator app.");
      return;
    }
    setBusy("verify");
    setError(null);
    const { error: err } = await authClient.twoFactor.verifyTotp({ code: clean });
    setBusy(null);
    if (err) {
      setError(
        errorMessage(err, "That code didn't match. Check your phone's clock and try again."),
      );
      return;
    }
    changed.current = true;
    setCode("");
    toast.success("Two-factor authentication is on");
    setStep({ kind: "codes", codes: step.codes });
  }

  async function disable() {
    if (!password || busy) return;
    setBusy("disable");
    setError(null);
    const { error: err } = await authClient.twoFactor.disable({ password });
    setBusy(null);
    if (err) {
      setError(errorMessage(err, "Could not turn off two-factor. Try again."));
      return;
    }
    changed.current = true;
    toast.success("Two-factor authentication is off");
    handleOpenChange(false);
  }

  async function regenerate() {
    if (!password || busy) return;
    setBusy("regen");
    setError(null);
    const { data, error: err } = await authClient.twoFactor.generateBackupCodes({ password });
    setBusy(null);
    if (err || !data) {
      setError(errorMessage(err, "Could not create new backup codes. Try again."));
      return;
    }
    setPassword("");
    setStep({ kind: "codes", codes: data.backupCodes });
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Security</DialogTitle>
          <DialogDescription>
            {step.kind === "codes"
              ? "Save these backup codes somewhere safe. Each one works once if you lose your phone."
              : enabled
                ? "Two-factor authentication is on for your account."
                : "Protect your account with an authenticator app (Google Authenticator, Authy, 1Password…)."}
          </DialogDescription>
        </DialogHeader>

        {error ? (
          <Banner tone="danger" title="Something went wrong">
            {error}
          </Banner>
        ) : null}

        {step.kind === "password" ? (
          <form id="totp-password-form" className="space-y-4" onSubmit={start}>
            {enabled ? (
              <Banner tone="success" title="Two-factor is on">
                You&apos;ll be asked for a code from your authenticator app each time you sign in.
              </Banner>
            ) : null}
            <Field
              id="totp-password"
              label="Your password"
              required
              hint={
                enabled
                  ? "Needed to turn off two-factor or create new backup codes."
                  : "Needed to start setup."
              }
            >
              <Input
                id="totp-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </Field>
          </form>
        ) : null}

        {step.kind === "scan" ? (
          <form
            id="totp-verify-form"
            className="grid grid-cols-1 gap-4 sm:grid-cols-[176px_minmax(0,1fr)]"
            onSubmit={verify}
          >
            <div className="mx-auto grid size-44 place-items-center rounded-md border border-border bg-inverse-fg p-2">
              {step.qr ? (
                // eslint-disable-next-line @next/next/no-img-element -- data: URL generated client-side
                <img
                  src={step.qr}
                  alt="QR code to scan with your authenticator app"
                  className="size-full"
                  data-testid="totp-qr"
                />
              ) : (
                <span className="text-center text-caption text-inverse">
                  QR unavailable — use the manual secret
                </span>
              )}
            </div>
            <div className="min-w-0 space-y-3">
              <p className="text-body-sm text-fg-muted">
                1. Scan the QR code with your authenticator app, or enter the secret by hand.
              </p>
              <Field id="totp-secret" label="Manual secret">
                <span className="flex gap-2">
                  <Input
                    id="totp-secret"
                    readOnly
                    value={groupSecret(step.secret)}
                    className="min-w-0 font-mono"
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon"
                    aria-label="Copy secret"
                    onClick={() => copy(step.secret, "Secret")}
                  >
                    <CopyIcon aria-hidden />
                  </Button>
                </span>
              </Field>
              <Field id="totp-code" label="2. Enter the 6-digit code" required>
                <Input
                  id="totp-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9 ]*"
                  maxLength={7}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="w-40 font-mono text-[20px] tracking-widest"
                />
              </Field>
            </div>
          </form>
        ) : null}

        {step.kind === "codes" ? (
          <div className="space-y-3">
            <ul
              className="grid grid-cols-2 gap-2 rounded-md border border-border bg-surface-2 p-3 font-mono text-body-sm"
              aria-label="Backup codes"
            >
              {step.codes.map((c) => (
                <li key={c} className="break-all">
                  {c}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" onClick={() => downloadCodes(step.codes)}>
                <DownloadIcon aria-hidden /> Download
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => copy(step.codes.join("\n"), "Backup codes")}
              >
                <CopyIcon aria-hidden /> Copy
              </Button>
            </div>
          </div>
        ) : null}

        <DialogFooter className="flex-wrap gap-2">
          {step.kind === "password" && enabled ? (
            <>
              <Button
                type="button"
                variant="ghost"
                loading={busy === "disable"}
                disabled={!password || !!busy}
                onClick={disable}
              >
                Turn off two-factor
              </Button>
              <Button
                type="button"
                variant="secondary"
                loading={busy === "regen"}
                disabled={!password || !!busy}
                onClick={regenerate}
              >
                New backup codes
              </Button>
            </>
          ) : null}
          {step.kind === "password" && !enabled ? (
            <Button
              type="submit"
              form="totp-password-form"
              loading={busy === "enable"}
              disabled={!password || !!busy}
            >
              Start setup
            </Button>
          ) : null}
          {step.kind === "scan" ? (
            <>
              <Button type="button" variant="ghost" onClick={() => handleOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                form="totp-verify-form"
                loading={busy === "verify"}
                disabled={!!busy}
              >
                Turn on two-factor
              </Button>
            </>
          ) : null}
          {step.kind === "codes" ? (
            <Button type="button" onClick={() => handleOpenChange(false)}>
              <CheckIcon aria-hidden /> I saved them
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
