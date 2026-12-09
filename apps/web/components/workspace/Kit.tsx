"use client";

import { ArrowRight, BookOpen, Braces, Download, FlaskConical, KeyRound, Plug, Rocket, Terminal } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { CopyButton } from "@/components/CopyButton";
import { Badge, External, PageHeader } from "@/components/ui";
import type { Project } from "@/lib/api";
import { atlanticExample } from "@/lib/atlantic-example";
import { docs } from "@/lib/docs";
import { viewHref } from "@/lib/views";

const origin = "https://sponsoros-lime.vercel.app";
const downloadPath = "/downloads/sponsoros-pharos.tgz";
const install = "npm install " + origin + downloadPath;

const connect = [
  'import { SponsorOS } from "@sponsoros/pharos";',
  "",
  "const sponsor = new SponsorOS({",
  "  baseUrl: process.env.SPONSOROS_BASE_URL,",
  "  projectId: process.env.SPONSOROS_PROJECT_ID,",
  "  apiKey: process.env.SPONSOROS_API_KEY,",
  '  network: "pharos-atlantic",',
  "});",
].join("\n");

const verify = [
  connect,
  "",
  "const [readiness, project, versions] = await Promise.all([",
  "  sponsor.getReadiness(), sponsor.getProject(), sponsor.listPolicies(),",
  "]);",
  "const input = {",
  "  account: { address: process.env.SPONSOROS_WALLET },",
  "  transaction: {",
  '    to: "' + atlanticExample.address + '",',
  '    data: "' + atlanticExample.selector + '",',
  '    value: "0",',
  "  },",
  "};",
  "const version = project.pendingPolicyVersion ?? versions[0]?.version;",
  "if (version) console.log(await sponsor.previewPolicy(version, input));",
  "console.log({ live: readiness.live, activeVersion: project.activeVersion });",
  "console.log(await sponsor.getQuota(input.account.address));",
  "console.log(await sponsor.checkEligibility(input));",
].join("\n");

const send = [
  connect.replace("SponsorOS }", "SponsorOS, createLocalSigner }"),
  "",
  "const account = createLocalSigner(process.env.ATLANTIC_SENDER_PRIVATE_KEY);",
  "const input = {",
  "  account,",
  "  transaction: {",
  '    to: "' + atlanticExample.address + '",',
  '    data: "' + atlanticExample.selector + '",',
  '    value: "0",',
  "  },",
  "  idempotencyKey: process.env.SPONSOROS_IDEMPOTENCY_KEY,",
  "};",
  'if (!input.idempotencyKey) throw new Error("Set a stable request ID for this action.");',
  "const decision = await sponsor.checkEligibility(input);",
  "if (!decision.eligible) throw new Error(decision.code + \" \" + decision.message);",
  "const submitted = await sponsor.sponsor(input);",
  "const confirmed = await sponsor.waitForConfirmation(submitted.id);",
  "console.log(confirmed.status, confirmed.explorerUrl, confirmed.feeWei);",
].join("\n");

const methods = [
  ["getReadiness()", "Read the hosted Atlantic configuration status."],
  ["getProject()", "Confirm which account project the key can access and which version is active."],
  ["listPolicies()", "Read saved versions and the publication hash for each confirmed version."],
  ["previewPolicy(version, input)", "Evaluate the selected version’s rules using a public sender address."],
  ["checkEligibility(input)", "Check the published policy, wallet activation and current sponsor allowance."],
  ["getQuota(wallet?)", "Read confirmed on-chain usage and limits when a published policy has a connected sponsor."],
  ["sponsor(input)", "Reserve the exact call, verify the native signing digest and submit the signature."],
  ["getTransaction(id)", "Read the recorded request, receipt and available fee settlement."],
  ["waitForConfirmation(id)", "Poll until the request reaches a terminal state or the deadline."],
] as const;

export function Kit({ project }: { project?: Project }) {
  const [mode, setMode] = useState<"verify" | "send">("verify");
  const example = mode === "verify" ? verify : send;
  const environment = [
    "SPONSOROS_BASE_URL=" + origin,
    "SPONSOROS_PROJECT_ID=" + (project?.id ?? ""),
    "SPONSOROS_API_KEY=",
    ...(mode === "verify" ? ["SPONSOROS_WALLET="] : ["ATLANTIC_SENDER_PRIVATE_KEY=", "SPONSOROS_IDEMPOTENCY_KEY="]),
  ].join("\n");
  return <div className="page-stack">
    <PageHeader title="SponsorKit" description="Install the SDK, connect your project and verify sponsorship from your Node application.">
      <a className="button button-soft" href="/guides/sdk.html"><BookOpen size={16} aria-hidden="true" /> Full integration guide</a>
      <Badge>Atlantic · 688689</Badge>
    </PageHeader>
    <section className="workflow-banner" aria-labelledby="kit-install">
      <span className="icon-tile"><Download size={20} aria-hidden="true" /></span>
      <div className="workflow-copy">
        <h2 id="kit-install">Install the SDK</h2>
        <p>Run the command in a Node.js 22+ application.</p>
        <pre className="code-block"><code>{install}</code></pre>
        <div className="button-row"><a href={downloadPath} className="button button-primary" download><Download size={16} aria-hidden="true" /> Download SDK</a><CopyButton value={install} label="Copy install command" /></div>
      </div>
    </section>
    <section className="panel stack">
      <div className="section-heading">
        <div className="workflow-title"><span className="icon-tile"><KeyRound size={17} aria-hidden="true" /></span><div><h2>Connect your project</h2><p className="muted">Save this configuration in your app’s private environment.</p></div></div>
        <CopyButton value={environment} label="Copy environment template" />
      </div>
      <pre className="code-block"><code>{environment}</code></pre>
      <Link href={project ? viewHref("hub", project.id) + "#api-keys" : "/workspace/signup"} className="button button-soft">{project ? "Manage API keys" : "Create a workspace account"} <ArrowRight size={15} aria-hidden="true" /></Link>
    </section>
    <section className="panel stack">
      <div className="section-heading">
        <div className="workflow-title"><span className="icon-tile"><Terminal size={18} aria-hidden="true" /></span><div><h2>Run the example</h2><p className="muted">Save the code as <code>example.mjs</code> and run <code>node --env-file=.env example.mjs</code>.</p></div></div>
        <CopyButton value={example} label="Copy integration example" />
      </div>
      <div className="segmented" aria-label="Example mode">
        <button type="button" aria-pressed={mode === "verify"} onClick={() => setMode("verify")}><FlaskConical size={15} aria-hidden="true" /> Verify setup</button>
        <button type="button" aria-pressed={mode === "send"} onClick={() => setMode("send")}><Rocket size={15} aria-hidden="true" /> Send on Atlantic</button>
      </div>
      <p className="muted">{mode === "verify" ? "Use a public wallet address to preview a saved version and check whether live sponsorship is ready." : "Use a native digest signer for an activated wallet. Save the idempotency key with your action and reuse it for retries."}</p>
      <pre className="code-block"><code>{example}</code></pre>
    </section>
    <section className="panel stack">
      <div className="workflow-title"><span className="icon-tile"><Braces size={18} aria-hidden="true" /></span><h2>SDK methods</h2></div>
      <dl className="sdk-methods">
        {methods.map(([method, description]) => <div key={method}><dt><code>{method}</code></dt><dd>{description}</dd></div>)}
      </dl>
      <div className="button-row">
        <a className="button button-soft" href="/guides/protocol.html"><BookOpen size={16} aria-hidden="true" /> Pharos sponsorship guide</a>
        <External href={docs.protocol}>Pharos native transaction format</External>
      </div>
    </section>
    <section className="panel stack">
      <div className="workflow-title"><span className="icon-tile"><Plug size={18} aria-hidden="true" /></span><div><h2>API and agent integrations</h2><p className="muted">Connect a client to your project or look up the exact response and error fields.</p></div></div>
      <div className="button-row">
        <a className="button button-soft" href="/guides/api.html"><Braces size={16} aria-hidden="true" /> HTTP API reference</a>
        <a className="button button-soft" href="/guides/mcp.html"><Plug size={16} aria-hidden="true" /> MCP setup</a>
        <a className="button" href="/guides/sponsoros-skill.tgz" download><Download size={16} aria-hidden="true" /> Download agent skill</a>
      </div>
    </section>
  </div>;
}
