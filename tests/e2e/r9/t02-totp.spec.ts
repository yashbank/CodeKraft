/**
 * Admin TOTP: Security dialog shows a real QR + manual secret, the confirm code turns 2FA on,
 * backup codes are shown, sign-in then asks for the authenticator code, and 2FA can be turned off.
 * Uses Sanket's local account in its own browser context; afterAll resets 2FA in the local DB.
 */
import { createHmac } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, PASSWORD, expectNoOverflow, formLogin, q, trackIssues } from "./helpers";

const EMAIL = "sanketshrikant42@gmail.com";

function base32Decode(s: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of s.replace(/[\s=]/g, "").toUpperCase()) {
    const v = alphabet.indexOf(ch);
    if (v < 0) throw new Error(`bad base32 char ${ch}`);
    bits += v.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

/** RFC 6238 TOTP (SHA-1, 30 s, 6 digits). */
function totp(secret: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const h = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  const n = (h.readUInt32BE(o) & 0x7fffffff) % 1_000_000;
  return n.toString().padStart(6, "0");
}

/** Account menu -> Two-factor security; works at every width (admin-users is laptop-only). */
async function openSecurity(page: Page) {
  await page.goto(`${ADMIN}/dashboard`);
  // Let hydration finish first: a modal menu opened mid-hydration aria-hides SSR'd siblings.
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: /^Account menu for / }).click();
  await page.getByRole("menuitem", { name: "Two-factor security" }).click();
}

async function resetTotp() {
  await q(`delete from two_factor where user_id = (select id from users where email = $1)`, [
    EMAIL,
  ]);
  await q(`update users set two_factor_enabled = false where email = $1`, [EMAIL]);
}

test.describe.configure({ mode: "serial" });
test.beforeAll(resetTotp);
test.afterAll(resetTotp);

test("[super_admin] enable TOTP with QR, sign in with code, then disable", async ({ browser }) => {
  test.setTimeout(150_000);
  for (const width of [375, 1280]) {
    // Better Auth's built-in two-factor limiter (3 calls / 10 s per IP and path, in memory)
    // would otherwise count the previous run's verify calls from this same test IP.
    await new Promise((r) => setTimeout(r, 11_000));
    const ctx = await browser.newContext({
      locale: "en-IN",
      timezoneId: "Asia/Kolkata",
      viewport: { width, height: 900 },
    });
    const page = await ctx.newPage();
    const issues = trackIssues(page);
    await formLogin(page, ADMIN, EMAIL);
    await openSecurity(page);
    const dialog = page.getByRole("dialog", { name: "Security" });
    await dialog.getByLabel("Your password").fill(PASSWORD);
    await dialog.getByRole("button", { name: "Start setup" }).click();

    // Real QR image + real secret
    const qr = dialog.getByTestId("totp-qr");
    await expect(qr).toBeVisible({ timeout: 15_000 });
    expect(await qr.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
    const secret = (await dialog.getByLabel("Manual secret").inputValue()).replace(/\s/g, "");
    expect(secret).toMatch(/^[A-Z2-7]{32,}$/);
    expect(secret).not.toBe("JBSWY3DPEHPK3PXP");
    await expectNoOverflow(page);

    // Wrong code is refused, right code turns it on
    await dialog.getByLabel(/6-digit code/).fill("000000");
    await dialog.getByRole("button", { name: "Turn on two-factor" }).click();
    await expect(dialog.getByText(/invalid|didn't match/i)).toBeVisible();
    await dialog.getByLabel(/6-digit code/).fill(totp(secret));
    await dialog.getByRole("button", { name: "Turn on two-factor" }).click();
    const codes = dialog.getByRole("list", { name: "Backup codes" }).getByRole("listitem");
    await expect(codes).toHaveCount(10);
    await expectNoOverflow(page);
    await dialog.getByRole("button", { name: "I saved them" }).click();
    const [row] = await q<{ two_factor_enabled: boolean }>(
      `select two_factor_enabled from users where email = $1`,
      [EMAIL],
    );
    expect(row?.two_factor_enabled).toBe(true);

    // Fresh sign-in now asks for the code
    const ctx2 = await browser.newContext({ viewport: { width, height: 900 } });
    const p2 = await ctx2.newPage();
    await q(`delete from rate_limit_buckets`);
    await p2.goto(`${ADMIN}/auth/login`);
    await p2.getByLabel("Email").fill(EMAIL);
    await p2.getByLabel("Password", { exact: true }).fill(PASSWORD);
    const signIn = p2.getByRole("button", { name: "Sign in", exact: true });
    await expect(signIn).toBeEnabled({ timeout: 20_000 });
    await signIn.click();
    await expect(p2.getByRole("heading", { name: "Two-step verification" })).toBeVisible();
    await expectNoOverflow(p2);
    await p2.getByLabel("Authenticator code").fill(totp(secret));
    await p2.getByRole("button", { name: "Verify" }).click();
    await expect(p2).not.toHaveURL(/\/auth\/login/, { timeout: 20_000 });
    issues.assertClean();
    await ctx.close(); // single-session policy: the login above revoked this context's session

    // Turn it off again from the new session's dialog
    const issues2 = trackIssues(p2);
    await openSecurity(p2);
    const dialog2 = p2.getByRole("dialog", { name: "Security" });
    await expect(dialog2.getByText("Two-factor is on")).toBeVisible();
    await expectNoOverflow(p2);
    await dialog2.getByLabel("Your password").fill(PASSWORD);
    await dialog2.getByRole("button", { name: "Turn off two-factor" }).click();
    await expect(dialog2).toBeHidden();
    const [after] = await q<{ two_factor_enabled: boolean }>(
      `select two_factor_enabled from users where email = $1`,
      [EMAIL],
    );
    expect(after?.two_factor_enabled).toBe(false);
    issues2.assertClean();
    await ctx2.close();
    await resetTotp();
  }
});
