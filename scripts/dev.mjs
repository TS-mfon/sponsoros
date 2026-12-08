import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import { resolve } from "node:path";
import { once } from "node:events";
import EmbeddedPostgres from "embedded-postgres";

const port = process.env.PORT || "3000";
const databasePort = Number(process.env.SPONSOROS_DEV_DB_PORT || "55432");
const root = resolve(process.env.SPONSOROS_DEV_DATA || ".sponsoros");
const environment = { ...process.env, SPONSOROS_ORIGIN: process.env.SPONSOROS_ORIGIN || ("http://127.0.0.1:" + port) };
let database;
let server;

try {
  const build = spawn("npm", ["run", "build:packages"], { env: environment, stdio: "inherit" });
  const [buildCode] = await once(build, "exit");
  if (buildCode !== 0) throw new Error("The local SDK build failed.");
  if (!environment.DATABASE_URL) {
    await mkdir(root, { recursive: true, mode: 0o700 });
    const passwordFile = resolve(root, "database-password");
    try {
      await writeFile(passwordFile, randomBytes(24).toString("hex"), { mode: 0o600, flag: "wx" });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    const password = await readFile(passwordFile, "utf8");
    const databaseDir = resolve(root, "postgres");
    database = new EmbeddedPostgres({
      databaseDir, user: "sponsoros", password, port: databasePort, persistent: true,
      onLog() {},
      onError(error) { console.error("[postgres]", String(error).trim()); },
    });
    try {
      await access(resolve(databaseDir, "PG_VERSION"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await database.initialise();
    }
    await database.start();
    environment.DATABASE_URL = "postgres://sponsoros:" + password + "@127.0.0.1:" + databasePort + "/postgres";
  }
  const mode = process.argv.includes("--production") ? "start" : "dev";
  server = spawn("npm", ["run", mode, "-w", "@sponsoros/web", "--", "--hostname", "127.0.0.1", "--port", port], {
    env: environment, stdio: "inherit", detached: process.platform !== "win32",
  });
  const stop = (signal) => {
    if (process.platform === "win32") server.kill(signal);
    else if (server.pid) {
      try { process.kill(-server.pid, signal); }
      catch (error) { if (error.code !== "ESRCH") throw error; }
    }
  };
  process.once("SIGINT", () => stop("SIGINT"));
  process.once("SIGTERM", () => stop("SIGTERM"));
  const [code] = await once(server, "exit");
  process.exitCode = code ?? 0;
} catch (error) {
  console.error("[sponsoros] Local startup failed:", error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
} finally {
  if (database) await database.stop().catch(() => {});
}
