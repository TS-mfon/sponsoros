import { spawn } from "node:child_process";
import { once } from "node:events";

const port = process.env.PORT || "3000";
const environment = { ...process.env };
environment.SPONSOROS_ORIGIN ||= "http://127.0.0.1:" + port;
let fixture;

try {
  if (environment.SPONSOROS_E2E_DATABASE === "1") {
    if (process.platform === "linux") process.env.MONGOMS_DISTRO ||= "ubuntu-24.04";
    const { MongoMemoryServer } = await import("mongodb-memory-server");
    fixture = await MongoMemoryServer.create({ binary: { version: "8.0.12" } });
    environment.MONGODB_URI = fixture.getUri();
  }
  const build = spawn("npm", ["run", "build:packages"], { env: environment, stdio: "inherit" });
  const [buildCode] = await once(build, "exit");
  if (buildCode !== 0) throw new Error("The local SDK build failed.");
  const mode = process.argv.includes("--production") ? "start" : "dev";
  const server = spawn("npm", ["run", mode, "-w", "@sponsoros/web", "--", "--hostname", "127.0.0.1", "--port", port], {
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
} finally {
  await fixture?.stop();
}
