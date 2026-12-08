import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const wallet = "0x0000000000000000000000000000000000000111";
const target = "0x0000000000000000000000000000000000000222";

function newAccount() {
  return { email: `workspace-${randomUUID()}@example.com`, password: randomUUID() };
}

async function createAccount(page: Page, account = newAccount()) {
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await page.getByLabel("Email address").fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Project overview" })).toBeVisible();
}

async function createProject(page: Page) {
  const tools = page.getByRole("navigation", { name: "Workspace tools" });
  await tools.getByRole("link", { name: "SponsorHub Projects & access" }).click();
  await expect(page.getByRole("heading", { name: "SponsorHub" })).toBeVisible();
  const create = page.getByRole("button", { name: "New project" });
  if (await create.isVisible()) await create.click();
  const name = "Integration " + randomUUID().slice(0, 8);
  const form = page.locator("form").filter({ has: page.getByRole("heading", { name: "Create a project" }) });
  await form.getByLabel("Project name").fill(name);
  const created = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/projects" && response.request().method() === "POST");
  await form.getByRole("button", { name: "Create project", exact: true }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  const { project } = await response.json();
  await expect(page).toHaveURL((url) => url.searchParams.get("project") === project.id);
  await expect(page.getByLabel("Project name")).toHaveValue(name);
  return { id: String(project.id), name };
}

test("opens the real workspace from the full-screen sponsorship hero", async ({ page }) => {
  const clientErrors: string[] = [];
  const demoRequests: string[] = [];
  page.on("pageerror", (error) => clientErrors.push(error.message));
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/v1/demo")) demoRequests.push(request.url());
  });

  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Gas sponsorship.*Under control/ })).toBeVisible();
  await page.getByRole("button", { name: "Pause background motion" }).click();
  await expect(page.getByRole("button", { name: "Play background motion" })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByRole("link", { name: "Create account" })).toHaveAttribute("href", "/workspace/signup");
  await expect(nav.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute("href", "/workspace/login");
  await page.getByRole("link", { name: "Open workspace" }).click();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  expect(demoRequests).toEqual([]);
  expect(clientErrors).toEqual([]);
});

test("creates private workspaces and restores the original workspace after signing in again", async ({ page, browser, baseURL }) => {
  const first = newAccount();
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/workspace\/signup$/);
  await createAccount(page, first);
  await expect(page.getByText(first.email, { exact: true })).toBeVisible();
  const project = await createProject(page);
  const projectPath = "/workspace/hub?project=" + project.id;

  const other = await browser.newContext({ baseURL });
  try {
    const otherPage = await other.newPage();
    await otherPage.goto("/workspace/signup");
    await createAccount(otherPage);
    await otherPage.goto(projectPath);
    await expect(otherPage.getByRole("heading", { name: "Project unavailable" })).toBeVisible();
    const projectResponse = await otherPage.request.get("/api/v1/projects/" + project.id);
    expect(projectResponse.status()).toBe(404);
    const ownProjects = await otherPage.request.get("/api/v1/projects");
    expect(await ownProjects.json()).toEqual({ projects: [] });
  } finally {
    await other.close();
  }

  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Gas sponsorship.*Under control/ })).toBeVisible();
  expect((await page.request.get("/api/v1/projects/" + project.id)).status()).toBe(401);
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in to SponsorOS" })).toBeVisible();
  await page.getByLabel("Email address").fill(first.email.toUpperCase());
  await page.getByLabel("Password", { exact: true }).fill(randomUUID());
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByLabel("Password", { exact: true }).fill(first.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Project overview" })).toBeVisible();
  await expect(page.getByText(first.email, { exact: true })).toBeVisible();
  await page.goto(projectPath);
  await expect(page.getByLabel("Project name")).toHaveValue(project.name);
});

test("creates a real project, saves a policy and checks a transaction", async ({ page }) => {
  await page.goto("/workspace/signup");
  await createAccount(page);
  await createProject(page);
  const tools = page.getByRole("navigation", { name: "Workspace tools" });

  await tools.getByRole("link", { name: "SponsorFlow Policies" }).click();
  await page.getByLabel("Wallet allowlist").fill(wallet);
  await page.getByLabel(/Contract address/).first().fill(target);
  await page.getByLabel(/Function selector/).first().fill("0x11223344");
  await page.getByRole("button", { name: "Validate policy" }).click();
  await expect(page.getByText("Policy validation passed.")).toBeVisible();
  await page.getByRole("button", { name: "Save policy version" }).click();
  await expect(page.getByText("Policy version 1 saved.")).toBeVisible();
  await expect(page.getByText("Activating a policy requires hosted sponsorship for this project.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Activate version" })).toHaveCount(0);

  await tools.getByRole("link", { name: "QuotaGuard Usage & limits" }).click();
  await expect(page.getByRole("heading", { name: "QuotaGuard" })).toBeVisible();
  await page.getByLabel(/Wallet address/).fill(wallet);
  const quota = page.waitForResponse((value) => new URL(value.url()).searchParams.get("wallet") === wallet);
  await page.getByRole("button", { name: "Check allowance" }).click();
  expect((await quota).ok()).toBeTruthy();
  await page.getByRole("button", { name: "Pause sponsorship" }).click();
  await page.getByRole("button", { name: "Confirm pause" }).click();
  await page.getByRole("button", { name: "Resume sponsorship" }).click();
  await page.getByRole("button", { name: "Confirm resume" }).click();
  await expect(page.getByRole("button", { name: "Pause sponsorship" })).toBeVisible();

  await tools.getByRole("link", { name: "SponsorSim Preflight" }).click();
  await page.getByLabel("Sender address").fill(wallet);
  await page.getByLabel("Target contract").fill(target);
  await page.getByLabel("Call data").fill("0x11223344");
  const response = page.waitForResponse((value) => new URL(value.url()).pathname.endsWith("/eligibility") && value.request().method() === "POST");
  await page.getByRole("button", { name: "Check eligibility" }).click();
  expect((await response).ok()).toBeTruthy();
  await expect(page.getByText("NO_ACTIVE_POLICY", { exact: true })).toBeVisible();

  await tools.getByRole("link", { name: "SponsorWatch Transactions" }).click();
  await expect(page.getByText("No activity for this project")).toBeVisible();
});

test("issues and revokes a scoped key in a persisted project", async ({ page }) => {
  await page.goto("/workspace/signup");
  await createAccount(page);
  await createProject(page);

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
  await page.getByRole("button", { name: "Archive project", exact: true }).click();
  await page.getByRole("button", { name: "Confirm archive" }).click();
  await page.getByRole("button", { name: "Restore project", exact: true }).click();
  await page.getByRole("button", { name: "Confirm restore" }).click();
  await expect(page.getByRole("button", { name: "Archive project", exact: true })).toBeVisible();
  await page.goto("/workspace/hub?project=" + randomUUID());
  await expect(page.getByRole("heading", { name: "Project unavailable" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create API key" })).toHaveCount(0);
});

test("keeps the blue hero and SDK guide usable on a reduced-motion phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Gas sponsorship.*Under control/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Play background motion" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await page.setViewportSize({ width: 320, height: 812 });
  const signup = page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Create account", exact: true });
  await expect(signup).toBeInViewport({ ratio: 1 });
  await signup.click();
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/workspace/kit");
  await expect(page.getByRole("heading", { name: "SponsorKit" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open workspace navigation" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});
