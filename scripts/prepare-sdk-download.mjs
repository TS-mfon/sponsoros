import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const destination = join(root, "apps/web/public/downloads");
const scratch = mkdtempSync(join(tmpdir(), "sponsoros-pack-"));

try {
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error("Run the download build through npm.");
  const input = ["pack", "-w", "@sponsoros/pharos", "--pack-destination", scratch, "--ignore-scripts", "--json"];
  const [packed] = JSON.parse(execFileSync(process.execPath, [npm, ...input], { cwd: root, encoding: "utf8" }));
  if (!packed?.files?.some(({ path }) => path === "dist/index.js") ||
      !packed.files.some(({ path }) => path === "dist/index.d.ts")) {
    throw new Error("Build the SDK before preparing its download.");
  }
  mkdirSync(destination, { recursive: true });
  copyFileSync(join(scratch, packed.filename), join(destination, "sponsoros-pharos.tgz"));
  console.log("Prepared the SponsorKit SDK download.");
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
