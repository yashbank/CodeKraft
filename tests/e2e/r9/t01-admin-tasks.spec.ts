/**
 * Admin Tasks workspace (docs/plans/admin-tasks.md): super-admin only, responsive at
 * 375/768/1280, and two super admins see each other's work live (SSE) within a few seconds.
 * Local DB only (r9 harness). Cleans up its own ws_* rows; never touches business tables.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { ADMIN, atWidths, expectNoOverflow, formLogin, loginAs, q, trackIssues } from "./helpers";

const SANKET = "sanketshrikant42@gmail.com";
const TAG = `e2e-${Date.now()}`;

async function sanketPage(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ locale: "en-IN", timezoneId: "Asia/Kolkata" });
  const page = await ctx.newPage();
  await formLogin(page, ADMIN, SANKET);
  return page;
}

test.describe.configure({ mode: "serial" });

test.afterAll(async () => {
  await q(`delete from ws_tasks where title like $1`, [`${TAG}%`]);
  await q(`delete from ws_groups where name like $1`, [`${TAG}%`]);
});

test("[super_admin] /tasks renders without overflow at 375/768/1280", async ({ page }) => {
  const issues = trackIssues(page);
  await loginAs(page, "super_admin");
  await atWidths(page, `${ADMIN}/tasks`, async (w) => {
    await expect(page.getByRole("heading", { name: "Tasks", level: 1 })).toBeVisible();
    await expect(page.locator("#admin-main").getByText("Open tasks")).toBeVisible();
    if (w < 640) await expect(page.getByRole("button", { name: "New task" })).toBeVisible();
  });
  issues.assertClean();
});

test("[admin] /tasks is refused for a non-super admin", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto(`${ADMIN}/tasks`);
  await expect(page.getByRole("heading", { name: "Tasks", level: 1 })).toHaveCount(0);
  const res = await page.request.get(`${ADMIN}/api/admin/workspace/stream?cursor=0`);
  expect(res.status()).toBe(403);
});

test("[super_admin] create group + task, budget maths, live comment to Sanket", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await loginAs(page, "super_admin");
  await page.goto(`${ADMIN}/tasks`);
  await expect(page.getByText(/^Live$/)).toBeVisible({ timeout: 20_000 });

  // Group
  await page.getByRole("button", { name: "Group", exact: true }).first().click();
  await page.getByLabel("Name", { exact: true }).fill(`${TAG} Acme`);
  await page.getByRole("button", { name: "Create group" }).click();
  await expect(page.getByRole("button", { name: new RegExp(`^${TAG} Acme`) })).toBeVisible();

  // Task
  await page.keyboard.press("n");
  await page.getByLabel("What needs doing?").fill(`${TAG} Instagram month`);
  await page
    .getByRole("dialog")
    .getByLabel("Group / project")
    .selectOption({ label: `${TAG} Acme` });
  await page.getByRole("button", { name: "Add task" }).click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByLabel("Task title")).toHaveValue(`${TAG} Instagram month`);

  // Budget: proposed 50,000, 10% discount, accepted 42,000, cost 12,000 => net 30,000
  await panel.getByRole("tab", { name: /Budget/ }).click();
  await panel.getByLabel("Proposed budget").fill("50000");
  await panel.getByLabel("Proposed budget").press("Enter");
  await panel.getByRole("radio", { name: "%", exact: true }).click();
  await panel.getByLabel("Discount percent").fill("10");
  await panel.getByLabel("Discount percent").press("Enter");
  await panel.getByLabel("Accepted budget").fill("42000");
  await panel.getByLabel("Accepted budget").press("Enter");
  await panel.getByRole("button", { name: "Add cost" }).click();
  await panel.getByLabel("Cost label").fill("Editor");
  await panel.getByLabel("Cost amount").fill("12000");
  await panel.getByLabel("Cost amount").press("Enter");
  await panel.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(panel.getByText("₹30,000.00").first()).toBeVisible({ timeout: 15_000 });

  // Sanket opens the board in a second browser and receives the comment live.
  const other = await sanketPage(browser);
  await other.setViewportSize({ width: 1280, height: 900 });
  await other.goto(`${ADMIN}/tasks`);
  await expect(other.getByText(/^Live$/)).toBeVisible({ timeout: 20_000 });
  await other.getByText(`${TAG} Instagram month`).click();
  await other
    .getByRole("dialog")
    .getByRole("tab", { name: /Discussion/ })
    .click();

  await panel.getByRole("tab", { name: /Discussion/ }).click();
  const msg = `hello from yash ${TAG}`;
  await panel.getByLabel("Write a message").fill(msg);
  await panel.getByLabel("Write a message").press("Enter");
  const sentAt = Date.now();
  await expect(other.getByRole("dialog").getByText(msg)).toBeVisible({ timeout: 6_000 });
  const latency = Date.now() - sentAt;
  test.info().annotations.push({ type: "live-latency-ms", description: String(latency) });

  // Drag-free status change from Sanket shows on Yash's board.
  await other
    .getByRole("dialog")
    .getByRole("radio", { name: /In progress/ })
    .click();
  await panel.press("Escape");
  await expect(
    page.getByRole("region", { name: "In progress" }).getByText(`${TAG} Instagram month`),
  ).toBeVisible({ timeout: 8_000 });
  await other.context().close();
});

test("[super_admin] phone: list view, bottom sheet opens and closes", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await loginAs(page, "super_admin");
  await page.goto(`${ADMIN}/tasks`);
  await page.getByText(`${TAG} Instagram month`).first().click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByLabel("Task title")).toBeVisible();
  const box = await sheet.boundingBox();
  expect(box?.width ?? 0).toBeLessThanOrEqual(376);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
});

/** Every Tasks screen, dialog and popover fits the viewport with no horizontal overflow. */
test("[super_admin] responsive sweep: board, list, panel tabs, dialogs, popovers", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const issues = trackIssues(page);
  await loginAs(page, "super_admin");
  const [t] = await q<{ id: string }>(
    `select id from ws_tasks where archived_at is null order by created_at desc limit 1`,
  );
  const fits = async (what: string, sel = "[role=dialog]") => {
    const r = await page.evaluate((s) => {
      const el = document.querySelector(s) as HTMLElement | null;
      if (!el) return null;
      const b = el.getBoundingClientRect();
      const inner = [el, ...el.querySelectorAll<HTMLElement>("*")]
        .filter(
          (n) =>
            n.clientWidth > 1 && // sr-only text is 1px wide by design
            n.scrollWidth > n.clientWidth + 1 &&
            !["auto", "scroll"].includes(getComputedStyle(n).overflowX),
        )
        .map(
          (n) =>
            `${n.tagName.toLowerCase()}[${n.getAttribute("aria-label") ?? n.getAttribute("role") ?? ""}] ${n.scrollWidth}>${n.clientWidth} "${(n.textContent ?? "").slice(0, 30)}"`,
        );
      return { l: b.left, r: b.right, w: window.innerWidth, inner };
    }, sel);
    expect(r, `${what}: element present`).not.toBeNull();
    expect(r!.l, `${what}: left edge`).toBeGreaterThanOrEqual(-1);
    expect(r!.r, `${what}: right edge`).toBeLessThanOrEqual(r!.w + 1);
    expect(r!.inner, `${what}: clipped children`).toEqual([]);
  };
  for (const w of [320, 375, 414, 768, 1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width: w, height: w < 768 ? 800 : 900 });
    await page.goto(`${ADMIN}/tasks`);
    await expect(page.getByRole("heading", { name: "Tasks", level: 1 })).toBeVisible();
    await expectNoOverflow(page);

    await page.getByRole("radio", { name: /List/ }).click();
    await expectNoOverflow(page);
    await page.getByRole("radio", { name: /Board/ }).click();
    await expectNoOverflow(page);

    await page.getByRole("button", { name: /^Inbox/ }).click();
    await fits(`inbox@${w}`, "[data-slot=popover-content]");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Export" }).click();
    await fits(`export@${w}`, "[data-slot=popover-content]");
    await page.keyboard.press("Escape");

    await page.keyboard.press("n");
    await fits(`new-task@${w}`);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Group", exact: true }).last().click();
    await fits(`group@${w}`);
    await page.keyboard.press("Escape");

    if (t) {
      await page.goto(`${ADMIN}/tasks?task=${t.id}`);
      await expect(page.getByRole("dialog").getByLabel("Task title")).toBeVisible();
      for (const tab of [/Details/, /Budget/, /Discussion/, /Files/, /Activity/]) {
        await page.getByRole("dialog").getByRole("tab", { name: tab }).click();
        await fits(`panel ${tab.source}@${w}`);
      }
      await expectNoOverflow(page);
    }
  }
  issues.assertClean();
});
