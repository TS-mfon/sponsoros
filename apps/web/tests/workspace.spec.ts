import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("walks through public policy, quota, simulation and recorded evidence", async ({ page }) => {
  const clientErrors: string[] = [];
  page.on("pageerror", (error) => clientErrors.push(error.message));

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Gas sponsorship, under your control." })).toBeVisible();
  await page.getByRole("button", { name: "Open guided demo" }).click();
  await expect(page.getByRole("heading", { name: "Project overview" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Atlantic demo" })).toBeVisible();
  const tools = page.getByRole("navigation", { name: "Workspace tools" });
  const readiness = await page.request.get("/api/v1/readiness");
  if (!(await readiness.json()).demoLive) await expect(page.getByRole("button", { name: "Send live demo transaction" })).toBeDisabled();

  await tools.getByRole("link", { name: "SponsorFlow Policies" }).click();
  await page.getByLabel("Wallet daily requests").fill("4");
  await page.getByRole("button", { name: "JSON", exact: true }).click();
  await expect(page.getByLabel("Policy JSON")).toHaveValue(/"walletDailyLimit": 4/);
  await page.getByRole("button", { name: "Save policy version" }).click();
  await expect(page.getByText("Policy version 2 saved.")).toBeVisible();
  await page.getByRole("listitem").filter({ hasText: "Version 2" }).getByRole("button", { name: "Activate version" }).click();
  await page.getByRole("button", { name: "Confirm activation" }).click();
  await expect(page.getByText("Active v2")).toBeVisible();

  await tools.getByRole("link", { name: "QuotaGuard Usage & limits" }).click();
  await expect(page.getByRole("heading", { name: "QuotaGuard" })).toBeVisible();
  await expect(page.getByText("Wallet daily requests")).toBeVisible();
  await page.getByRole("button", { name: "Pause sponsorship" }).click();
  await page.getByRole("button", { name: "Confirm pause" }).click();
  await expect(page.getByRole("button", { name: "Resume sponsorship" })).toBeVisible();

  await tools.getByRole("link", { name: "SponsorSim Scenarios" }).click();
  await page.getByRole("button", { name: "Run scenarios" }).click();
  await expect(page.getByText("10 / 10 passed")).toBeVisible();
  const exported = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export report" }).click();
  const reportPath = await (await exported).path();
  const report = JSON.parse(await readFile(reportPath!, "utf-8"));
  expect(report.kind).toBe("simulation");
  expect(report.results).toHaveLength(10);

  await tools.getByRole("link", { name: "SponsorWatch Transactions" }).click();
  await expect(page.getByText("No activity for this project")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open historical receipt" })).toHaveAttribute("href", /atlantic\.pharosscan\.xyz\/tx\/0xdf7eff/);
  expect(clientErrors).toEqual([]);
});

test("creates a project, issues and revokes a key through the operator workspace", async ({ page }) => {
  const password = process.env.E2E_OPERATOR_PASSWORD;
  test.skip(!password, "Set E2E_OPERATOR_PASSWORD when testing an existing server.");

  await page.goto("/workspace/login");
  await page.getByLabel("Operator password").fill(password!);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Project overview" })).toBeVisible();
  await page.getByRole("navigation", { name: "Workspace tools" }).getByRole("link", { name: "SponsorHub Projects & access" }).click();
  await expect(page.getByRole("heading", { name: "SponsorHub" })).toBeVisible();
  const create = page.getByRole("button", { name: "New project" });
  if (await create.isVisible()) await create.click();
  const projectName = "Integration " + randomUUID().slice(0, 8);
  const form = page.locator("form").filter({ has: page.getByRole("heading", { name: "Create a project" }) });
  await form.getByLabel("Project name").fill(projectName);
  await form.getByRole("button", { name: "Create project", exact: true }).click();
  await expect(page).toHaveURL(/project=/);
  await expect(page.getByLabel("Project name")).toHaveValue(projectName);

  const project = new URL(page.url()).searchParams.get("project");
  expect(project).toBeTruthy();
  await page.getByLabel("Key name").fill("Server integration");
  await page.getByRole("button", { name: "Create API key" }).click();
  await expect(page.getByText("Copy your new key")).toBeVisible();
  const secret = await page.locator(".secret-panel code").textContent();
  const headers = { authorization: "Bearer " + secret };
  const quotas = "/api/v1/projects/" + project + "/quotas";
  expect((await page.request.get(quotas, { headers })).status()).toBe(200);
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Revoke key" }).click();
  await page.getByRole("button", { name: "Confirm revoke" }).click();
  await expect(page.getByText("API key revoked.")).toBeVisible();
  expect((await page.request.get(quotas, { headers })).status()).toBe(401);
});

test("keeps the SDK guide and project navigation accessible on a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await page.getByRole("button", { name: "Open guided demo" }).click();
  await expect(page.getByRole("heading", { name: "Project overview" })).toBeVisible();
  await page.getByRole("button", { name: "Open workspace navigation" }).click();
  await page.getByRole("navigation", { name: "Workspace tools" })
    .getByRole("link", { name: "SponsorKit SDK & examples" }).click();
  await expect(page.getByRole("heading", { name: "SponsorKit" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open workspace navigation" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});
