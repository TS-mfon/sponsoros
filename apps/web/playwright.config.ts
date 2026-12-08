import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";

const external = process.env.E2E_BASE_URL;
const port = process.env.E2E_PORT ?? "3211";
const baseURL = external ?? "http://127.0.0.1:" + port;
if (!external) {
  process.env.E2E_OPERATOR_PASSWORD ??= randomUUID();
  process.env.E2E_RUN_ID ??= randomUUID();
}

export default defineConfig({
  testDir: "./tests",
  workers: 1,
  timeout: 45_000,
  expect: { timeout: 15_000 },
  use: { baseURL, ...devices["Desktop Chrome"] },
  webServer: external ? undefined : {
    command: "npm run dev -- --production",
    cwd: resolve(__dirname, "../.."),
    url: baseURL + "/api/v1/readiness",
    timeout: 120_000,
    reuseExistingServer: false,
    env: {
      PORT: port,
      SPONSOROS_DEV_DB_PORT: process.env.E2E_DB_PORT ?? "55434",
      SPONSOROS_DEV_DATA: ".sponsoros/browser-test-" + process.env.E2E_RUN_ID,
      SPONSOROS_OPERATOR_PASSWORD: process.env.E2E_OPERATOR_PASSWORD!,
      SPONSOROS_ORIGIN: baseURL,
      DATABASE_URL: "",
      ATLANTIC_RPC_URL: "",
      SPONSOROS_PROVISIONING: "",
      SPONSOROS_DEMO_PRIVATE_KEY: "",
    },
    gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
  },
});
