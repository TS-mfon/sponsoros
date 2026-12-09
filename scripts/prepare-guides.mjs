import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { Marked } from "marked";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = join(root, "apps/web/public/guides");
mkdirSync(output, { recursive: true });

const guides = [
  ["docs/PROTOCOL.md", "protocol.html", "Native sponsorship protocol"],
  ["SDK_DOCUMENTATION.md", "sdk.html", "SponsorKit integration guide"],
  ["API_REFERENCE.md", "api.html", "SponsorOS HTTP API"],
  ["MCP.md", "mcp.html", "SponsorOS MCP"],
  ["DEPLOYMENT.md", "deployment.html", "Deployment guide"],
];
const pages = new Map(guides.map(([source, name]) => [source, name]));
const attribute = (value) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

function render(source, input, name, title) {
  const headings = new Map();
  const parser = new Marked({
    renderer: {
      link(token) {
        if (/^(?:https?:\/\/|mailto:|[#/])/.test(token.href)) return false;
        const [file, anchor] = token.href.split("#", 2);
        const path = posix.join(posix.dirname(input), file);
        const kind = file.endsWith("/") ? "tree" : "blob";
        const target = pages.get(path) ?? `https://github.com/TS-mfon/sponsoros/${kind}/main/${path}`;
        const label = this.parser.parseInline(token.tokens);
        return `<a href="${attribute(target + (anchor ? "#" + anchor : ""))}">${label}</a>`;
      },
      heading({ depth, text, tokens }) {
        const slug = text.toLowerCase().replace(/[^a-z\d\s-]+/g, "").trim().replace(/\s+/g, "-") || "section";
        const duplicate = headings.get(slug) ?? 0;
        headings.set(slug, duplicate + 1);
        const id = duplicate ? slug + "-" + duplicate : slug;
        return `<h${depth} id="${id}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
      },
    },
  });
  const nav = guides.map(([, target, label]) => `<a href="${target}"${target === name ? ' aria-current="page"' : ""}>${label}</a>`).join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | SponsorOS</title>
<style>
*{box-sizing:border-box}html{color-scheme:light}body{margin:0;background:#f3f7fe;color:#102346;font:16px/1.65 "Instrument Sans",Arial,sans-serif}a{color:#174cae;text-underline-offset:.2em}a:focus-visible{outline:2px solid #205ad6;outline-offset:4px}
header{background:#fff;border-bottom:1px solid #d4e1f4;padding:14px clamp(18px,5vw,60px)}header a:first-child{font-size:1.25rem;font-weight:750;text-decoration:none}nav{display:flex;flex-wrap:wrap;gap:8px 19px;margin-top:5px}nav a{font-size:.9rem}nav a[aria-current]{font-weight:700}
main{width:min(100% - 24px,960px);margin:clamp(14px,4vw,36px) auto 60px;padding:clamp(16px,4vw,42px);background:#fff;border:1px solid #d4e1f4;border-radius:14px;overflow-wrap:anywhere}
h1,h2,h3{line-height:1.2;letter-spacing:-.028em}h1{font-size:clamp(2rem,5vw,3rem);margin-top:0}h2{margin-top:1.7em;padding-top:.45em;border-top:1px solid #d4e1f4}h3{margin-top:1.35em}pre,code{font-family:"IBM Plex Mono",Consolas,monospace;font-size:.9em}code{background:#eaf2ff;border-radius:4px;padding:2px 4px}pre{padding:14px;border:1px solid #d4e1f4;background:#f6f9ff;border-radius:9px;overflow:auto;tab-size:2}pre code{background:transparent;padding:0}
table{display:block;overflow:auto;border-collapse:collapse;font-size:.9rem}th,td{text-align:left;vertical-align:top;min-width:96px;padding:8px 10px;border-bottom:1px solid #d4e1f4}th{background:#eaf2ff}hr{border:0;border-top:1px solid #d4e1f4}img{max-width:100%}
</style>
</head>
<body>
<header><a href="/workspace/kit">SponsorOS</a><nav aria-label="Integration guides">${nav}<a href="/guides/sponsoros-skill.tgz" download>Download agent skill</a></nav></header>
<main>${parser.parse(source)}</main>
</body>
</html>
`;
}

for (const [input, target, title] of guides) {
  const source = readFileSync(join(root, input), "utf8");
  writeFileSync(join(output, target), render(source, input, target, title));
}

execFileSync("tar", ["-czf", join(output, "sponsoros-skill.tgz"), "-C", join(root, "skills"), "sponsoros"]);
console.log("Prepared the SponsorOS guides and agent skill download.");
