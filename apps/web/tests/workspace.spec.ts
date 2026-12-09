import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const wallet = "0x0000000000000000000000000000000000000111";
const target = "0xcA11bde05977b3631167028862bE2a173976CA11";
const selector = "0x42cbb15c";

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

test("validates and saves a draft without queuing publication, then previews a transaction", async ({ page }) => {
  await page.goto("/workspace/signup");
  await createAccount(page);
  const project = await createProject(page);
  const projectPath = "/api/v1/projects/" + project.id;
  const tools = page.getByRole("navigation", { name: "Workspace tools" });

  await tools.getByRole("link", { name: "SponsorFlow Policies" }).click();
  const readiness = await (await page.request.get("/api/v1/readiness")).json();
  const liveActivation = page.getByRole("button", { name: "Save and activate" });
  await expect(liveActivation).toBeVisible();
  if (!readiness.live) {
    await expect(liveActivation).toBeDisabled();
    await expect(page.getByText("Live activation is unavailable.", { exact: false })).toBeVisible();
  }
  await page.getByLabel("Wallet allowlist").fill(wallet);
  await page.getByRole("button", { name: "Use test call", exact: true }).click();
  await expect(page.getByLabel(/Contract address/).first()).toHaveValue(target);
  await expect(page.getByLabel(/Function selector/).first()).toHaveValue(selector);
  await page.getByRole("button", { name: "Validate policy" }).click();
  await expect(page.getByText("Policy validation passed.")).toBeVisible();
  expect(await (await page.request.get(projectPath + "/policies")).json()).toEqual({ policies: [] });
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText("Policy version 1 saved as a draft.")).toBeVisible();
  expect(await (await page.request.get(projectPath)).json()).toMatchObject({
    project: { activeVersion: null, pendingPolicyVersion: null },
  });
  expect(await (await page.request.get(projectPath + "/policies")).json()).toMatchObject({
    policies: [{ version: 1, activationHash: null, submissionHash: null }],
  });
  if (!readiness.live) {
    const unavailable = await page.request.post(projectPath + "/policies/1/activate", {
      headers: { origin: new URL(page.url()).origin },
    });
    expect(unavailable.status()).toBe(503);
    expect(await unavailable.json()).toMatchObject({ error: { code: "LIVE_UNAVAILABLE" } });
    expect(await (await page.request.get(projectPath)).json()).toMatchObject({
      project: { activeVersion: null, pendingPolicyVersion: null },
    });
  }
  await page.reload();
  await expect(page.getByRole("heading", { name: "Activate version 1" })).toBeVisible();
  if (!readiness.live) await expect(page.getByRole("button", { name: "Activate saved version" })).toBeDisabled();
  await page.getByRole("link", { name: "Preview saved rules" }).click();
  await page.getByRole("button", { name: "Load saved call" }).click();
  await expect(page.getByLabel("Sender address")).toHaveValue(wallet);
  await expect(page.getByLabel("Target contract")).toHaveValue(target.toLowerCase());
  await expect(page.getByLabel("Call data")).toHaveValue(selector);
  await page.getByRole("button", { name: "Preview policy", exact: true }).click();
  await expect(page.getByText("Matches rules", { exact: true })).toBeVisible();
  await page.getByLabel("Policy to check").selectOption("live");
  await page.getByRole("button", { name: "Check eligibility", exact: true }).click();
  await expect(page.getByText("NO_ACTIVE_POLICY", { exact: true })).toBeVisible();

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

  await tools.getByRole("link", { name: "SponsorWatch Transactions" }).click();
  await expect(page.getByText("No activity for this project")).toBeVisible();
});

test("checks and cancels an existing publication queue entry without changing its draft", async ({ page }) => {
  const readiness = await (await page.request.get("/api/v1/readiness")).json();
  test.skip(readiness.live, "The legacy queue fixture requires an unavailable live provider.");
  await page.goto("/workspace/signup");
  await createAccount(page);
  const project = await createProject(page);
  const projectPath = "/api/v1/projects/" + project.id;
  await page.getByRole("navigation", { name: "Workspace tools" }).getByRole("link", { name: "SponsorFlow Policies" }).click();
  await page.getByLabel("Wallet allowlist").fill(wallet);
  await page.getByRole("button", { name: "Use test call", exact: true }).click();
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText("Policy version 1 saved as a draft.")).toBeVisible();
  const headers = { origin: new URL(page.url()).origin };
  const { policies } = await (await page.request.get(projectPath + "/policies")).json();
  const saved = await page.request.post(projectPath + "/policies", { headers, data: { policy: policies[0].policy } });
  expect(saved.status()).toBe(201);
  const queued = await page.request.post(projectPath + "/policies/2/publish", { headers });
  expect(queued.status()).toBe(202);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Publication requested for version 2" })).toBeVisible();
  await page.getByRole("button", { name: "Check publication" }).click();
  await expect(page.getByText("Version 2 is queued.", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Cancel request" }).click();
  await expect(page.getByText("Publication request cancelled. The draft is saved.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Activate version 2" })).toBeVisible();
  expect(await (await page.request.get(projectPath)).json()).toMatchObject({
    project: { activeVersion: null, pendingPolicyVersion: null },
  });
  expect(await (await page.request.get(projectPath + "/policies")).json()).toMatchObject({
    policies: [{ version: 2, activationHash: null, submissionHash: null }, { version: 1, activationHash: null, submissionHash: null }],
  });
});

test("serves the installable SDK from the integration guide", async ({ page }) => {
  await page.goto("/workspace/kit");
  await expect(page.getByRole("heading", { name: "SponsorKit", exact: true })).toBeVisible();
  const sdkDownload = page.getByRole("link", { name: "Download SDK", exact: true });
  await expect(sdkDownload).toHaveAttribute("href", "/downloads/sponsoros-pharos.tgz");
  const response = await page.request.get("/downloads/sponsoros-pharos.tgz");
  expect(response.ok()).toBeTruthy();
  expect((await response.body()).subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));
  await page.getByRole("link", { name: "Full integration guide" }).click();
  await expect(page.getByRole("heading", { name: "Integrate SponsorKit with your application" })).toBeVisible();
  await expect(page.getByText("NO_ACTIVE_POLICY", { exact: true }).first()).toBeVisible();
  await page.getByRole("link", { name: "SponsorOS HTTP API" }).first().click();
  await expect(page.getByRole("heading", { name: "SponsorOS HTTP API" })).toBeVisible();
  const skill = await page.request.get("/guides/sponsoros-skill.tgz");
  expect(skill.ok()).toBeTruthy();
  expect((await skill.body()).subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));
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
  const rejected = await page.request.post("/api/v1/projects/" + project + "/requests", {
    headers: { ...headers, "idempotency-key": randomUUID() },
    data: { transaction: { sender: wallet, to: target, data: selector, value: "0" } },
  });
  expect(rejected.status()).toBe(409);
  expect(await rejected.json()).toMatchObject({ error: { code: "NO_ACTIVE_POLICY", details: { requestId: expect.any(String) } } });
  const tools = page.getByRole("navigation", { name: "Workspace tools" });
  await tools.getByRole("link", { name: "SponsorWatch Transactions" }).click();
  await page.getByText("Rejected before submission", { exact: true }).click();
  await expect(page.getByText("No receipt", { exact: true })).toBeVisible();
  await expect(page.getByText("No transaction fee", { exact: true }).last()).toBeVisible();
  await tools.getByRole("link", { name: "SponsorHub Projects & access" }).click();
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

test("follows the site tour through real tools and retains the project between steps", async ({ page }) => {
  await page.goto("/workspace/signup");
  await createAccount(page);
  const start = page.getByRole("button", { name: "Start site tour" });
  await start.focus();
  await page.keyboard.press("Enter");
  const tour = page.getByRole("region", { name: "Site tour" });
  await expect(tour.getByText("Step 1 of 7", { exact: true })).toBeVisible();
  await expect(tour.getByRole("heading")).toBeFocused();
  await tour.getByRole("link", { name: "Next to SponsorHub" }).click();
  await expect(tour.getByText("Step 2 of 7", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "SponsorHub", exact: true })).toBeVisible();
  const project = await createProject(page);
  await expect(tour.getByText("Step 2 of 7", { exact: true })).toBeVisible();
  await tour.getByRole("link", { name: "Back to Project overview" }).click();
  await expect(tour.getByText("Step 1 of 7", { exact: true })).toBeVisible();
  await expect(page.getByText("Managed by SponsorOS", { exact: true })).toBeVisible();

  const nextSteps = [
    ["SponsorHub", "hub"],
    ["SponsorFlow", "flow"],
    ["SponsorSim", "sim"],
    ["QuotaGuard", "quota"],
    ["SponsorWatch", "watch"],
    ["SponsorKit", "kit"],
  ] as const;
  let kitProjectsLoading = false;
  await page.route("**/api/v1/projects", async (route) => {
    if (route.request().method() === "GET" && new URL(page.url()).pathname === "/workspace/kit") {
      // Keep the list pending while the user replays the tour from SponsorKit.
      kitProjectsLoading = true;
      return;
    }
    await route.continue();
  });
  for (const [name, route] of nextSteps) {
    await tour.getByRole("link", { name: "Next to " + name }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/workspace/" + route && url.searchParams.get("project") === project.id);
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  }
  await expect(tour.getByText("Step 7 of 7", { exact: true })).toBeVisible();
  await expect.poll(() => kitProjectsLoading).toBe(true);
  await tour.getByRole("button", { name: "Finish tour" }).click();
  await expect(tour).toBeHidden();
  const replay = page.getByRole("button", { name: "Replay site tour" });
  await expect(replay).toBeFocused();
  await replay.click();
  await expect(tour.getByText("Step 1 of 7", { exact: true })).toBeVisible();
  await tour.getByRole("button", { name: "Skip tour" }).click();
  await expect(tour).toBeHidden();
  await expect(page).toHaveURL((url) => url.pathname === "/workspace" && url.searchParams.get("project") === project.id);
});

test("reveals module help on hover or focus and dismisses it on Escape", async ({ page }) => {
  await page.goto("/workspace/kit");
  const help = page.getByRole("button", { name: "About SponsorKit" });
  const explanation = page.getByRole("tooltip", { name: /Install the SDK/ });
  await expect(explanation).toBeHidden();
  await help.hover();
  await expect(explanation).toBeVisible();
  await explanation.hover();
  await expect(explanation).toBeVisible();
  await page.getByRole("heading", { name: "SponsorKit", exact: true }).hover();
  await expect(explanation).toBeHidden();
  await help.focus();
  await expect(explanation).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(explanation).toBeHidden();
  await expect(help).toBeFocused();
});

test("opens tour and help by tap at phone width with reduced motion", async ({ browser, baseURL }) => {
  const mobile = await browser.newContext({ baseURL, viewport: { width: 320, height: 812 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  try {
    const page = await mobile.newPage();
    await page.goto("/workspace/signup");
    await createAccount(page);
    const help = page.getByRole("button", { name: "About Project overview" });
    const explanation = page.getByRole("tooltip");
    await help.tap();
    await expect(explanation).toBeInViewport({ ratio: 1 });
    await help.tap();
    await expect(explanation).toBeHidden();
    await page.getByRole("button", { name: "Start site tour" }).tap();
    const tour = page.getByRole("region", { name: "Site tour" });
    await expect(tour.getByText("Step 1 of 7", { exact: true })).toBeVisible();
    await tour.getByRole("link", { name: "Next to SponsorHub" }).tap();
    await expect(tour.getByText("Step 2 of 7", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "SponsorHub", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  } finally {
    await mobile.close();
  }
});
