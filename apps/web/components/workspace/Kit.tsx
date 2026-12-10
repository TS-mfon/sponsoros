"use client";

import { ArrowRight, BookOpen, Braces, Download, FlaskConical, KeyRound, Plug, Rocket, Terminal } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { CopyButton } from "@/components/CopyButton";
import { Loading, Notice, PageHeader } from "@/components/ui";
import { type Project, type Readiness } from "@/lib/api";
import { atlanticExample } from "@/lib/atlantic-example";
import { useResource } from "@/lib/use-resource";
import { viewHref } from "@/lib/views";
import { ProjectKeyForm } from "./ProjectKeyForm";

const downloadPath = "/downloads/sponsoros-pharos.tgz";
const install = "npm install https://sponsoros-lime.vercel.app" + downloadPath;
const initialize = [
  'import { SponsorOS } from "@sponsoros/pharos";',
  "",
  "const client = new SponsorOS({",
  "  projectId: process.env.SPONSOROS_PROJECT_ID,",
  "  apiKey: process.env.SPONSOROS_API_KEY,",
  "});",
].join("\n");
const call = [
  "const transaction = {",
  '  to: "' + atlanticExample.address + '",',
  '  data: "' + atlanticExample.selector + '",',
  "};",
].join("\n");

const examples = {
  connect: [initialize, "", "const project = await client.project.get();", "console.log(project.name, project.activeVersion);"].join("\n"),
  preview: [
    initialize, "", call, "",
    "const [saved] = await client.policies.list();",
    'if (!saved) throw new Error("Save a policy in SponsorFlow first.");',
    "const preview = await client.policies.preview(saved.version, {",
    "  sender: process.env.SPONSOROS_WALLET,",
    "  transaction,",
    "});",
    "console.log(preview.eligibility);",
  ].join("\n"),
  send: [
    initialize.replace("SponsorOS }", "SponsorOS, createLocalSigner }"),
    "", call, "",
    "const readiness = await client.getReadiness();",
    'if (!readiness.live) throw new Error(readiness.blockers.join(" ") || "Live sending is unavailable.");',
    "const account = createLocalSigner(process.env.ATLANTIC_SENDER_PRIVATE_KEY);",
    "const idempotencyKey = process.env.SPONSOROS_IDEMPOTENCY_KEY;",
    'if (!idempotencyKey) throw new Error("Set the stable ID for this action.");',
    "const decision = await client.sponsorship.check({ sender: account.address, transaction });",
    'if (!decision.eligible) throw new Error(decision.code + " " + decision.message);',
    "const request = await client.sponsorship.send({ account, transaction, idempotencyKey });",
    "console.log({ requestId: request.id, status: request.status });",
    "const result = await client.requests.wait(request.id);",
    "console.log(result.status, result.explorerUrl, result.feeWei);",
    'if (result.status !== "confirmed") process.exitCode = 2;',
  ].join("\n"),
};

const descriptions = {
  connect: "Read the project name and active policy version. You can verify access as soon as you have a project key.",
  preview: "Evaluate the latest saved policy with a public wallet address. This example uses Multicall3 getBlockNumber().",
  send: "Check live eligibility, sign the native transaction and look up its result. Keep the same idempotency key when you retry the same action.",
};

function ProjectConnection({ project, signedIn }: { project?: Project; signedIn: boolean }) {
  return (
    <section className="panel stack" aria-labelledby="kit-connect">
      <div className="kit-step-heading">
        <span className="kit-step-number" aria-hidden="true">1</span>
        <div><h2 id="kit-connect">Connect your project</h2><p className="muted">Create a server key for the app you want to sponsor.</p></div>
      </div>
      {project ? (
        <>
          <div className="kit-project">
            <strong className="breakable">{project.name}</strong>
            <code className="breakable">{project.id}</code>
          </div>
          {project.archived ? <Notice>Restore this project in project settings to create a new key.</Notice> : (
            <ProjectKeyForm key={project.id} projectId={project.id} defaultName="Server integration" />
          )}
          <Link className="text-link" href={viewHref("hub", project.id) + "#api-keys"}><KeyRound size={15} aria-hidden="true" /> Manage API keys</Link>
        </>
      ) : (
        <Link className="button button-primary" href={signedIn ? viewHref("hub") : "/workspace/signup"}>
          {signedIn ? "Create a project" : "Create a workspace account"} <ArrowRight size={16} aria-hidden="true" />
        </Link>
      )}
    </section>
  );
}

function InstallSdk() {
  return (
    <section className="panel stack" aria-labelledby="kit-install">
      <div className="kit-step-heading">
        <span className="kit-step-number" aria-hidden="true">2</span>
        <div><h2 id="kit-install">Install SponsorKit</h2><p className="muted">Run this command in a Node.js 22+ app.</p></div>
      </div>
      <pre className="code-block"><code>{install}</code></pre>
      <div className="button-row">
        <CopyButton value={install} label="Copy install command" />
        <a href={downloadPath} className="button button-small button-soft" download><Download size={15} aria-hidden="true" /> Download SDK</a>
      </div>
    </section>
  );
}

type ExampleMode = keyof typeof examples;

function RunExample({ project }: { project?: Project }) {
  const [mode, setMode] = useState<ExampleMode>("connect");
  const readiness = useResource<Readiness>(mode === "send" ? "/readiness" : null);
  const example = examples[mode];
  const environment = [
    "SPONSOROS_PROJECT_ID=" + (project?.id ?? "YOUR_PROJECT_ID"),
    "SPONSOROS_API_KEY=",
    ...(mode === "preview" ? ["SPONSOROS_WALLET="] : []),
    ...(mode === "send" ? ["ATLANTIC_SENDER_PRIVATE_KEY=", "SPONSOROS_IDEMPOTENCY_KEY="] : []),
  ].join("\n");
  return (
    <section className="panel stack kit-run" aria-labelledby="kit-run">
      <div className="kit-step-heading">
        <span className="kit-step-number" aria-hidden="true">3</span>
        <div><h2 id="kit-run">Make your first SDK request</h2><p className="muted">Save the environment variables on your server and run one example.</p></div>
      </div>
      <div className="segmented kit-examples" role="group" aria-label="SDK examples">
        <button type="button" aria-pressed={mode === "connect"} onClick={() => setMode("connect")}><Terminal size={15} aria-hidden="true" /> Read project</button>
        <button type="button" aria-pressed={mode === "preview"} onClick={() => setMode("preview")}><FlaskConical size={15} aria-hidden="true" /> Check a policy</button>
        <button type="button" aria-pressed={mode === "send"} onClick={() => setMode("send")}><Rocket size={15} aria-hidden="true" /> Send on Atlantic</button>
      </div>
      <p className="muted">{descriptions[mode]}</p>
      {mode === "preview" && project ? <Link className="text-link" href={viewHref("sim", project.id)}>Open request tester <ArrowRight size={15} aria-hidden="true" /></Link> : null}
      {mode === "send" && readiness.loading ? <Loading>Checking Atlantic readiness</Loading> : null}
      {mode === "send" && readiness.error ? <Notice tone="negative">{readiness.error}</Notice> : null}
      {mode === "send" && readiness.data && !readiness.data.live ? <Notice>Live sending is awaiting Atlantic setup. You can read your project and check saved policies now.</Notice> : null}
      <div className="kit-code">
        <div className="kit-code-bar"><strong>.env</strong><CopyButton key={environment} value={environment} label="Copy environment template" /></div>
        <pre className="code-block"><code>{environment}</code></pre>
      </div>
      <div className="kit-code">
        <div className="kit-code-bar"><strong>sponsoros.mjs</strong><CopyButton key={mode} value={example} label="Copy integration example" /></div>
        <pre className="code-block"><code>{example}</code></pre>
      </div>
      <p className="muted">Run <code className="breakable">node --env-file=.env sponsoros.mjs</code>.</p>
    </section>
  );
}

export function Kit({ project, signedIn = false }: { project?: Project; signedIn?: boolean }) {
  return <div className="page-stack">
    <PageHeader title="SponsorKit" description="Install the SDK and make your first request to your SponsorOS project.">
      <a className="button button-soft" href="/guides/sdk.html"><BookOpen size={16} aria-hidden="true" /> Full integration guide</a>
    </PageHeader>
    <div className="kit-quickstart">
      <div className="stack">
        <ProjectConnection project={project} signedIn={signedIn} />
        <InstallSdk />
      </div>
      <RunExample project={project} />
    </div>
    <section className="panel stack">
      <div className="workflow-title"><span className="icon-tile"><Braces size={18} aria-hidden="true" /></span><h2>SDK and API reference</h2></div>
      <div className="button-row">
        <a className="button button-soft" href="/guides/sdk.html#sdk-reference">SDK methods and errors</a>
        <a className="button" href="/guides/protocol.html">Pharos sponsorship protocol</a>
        <a className="button" href="/guides/api.html">HTTP API reference</a>
        <a className="button" href="/guides/mcp.html"><Plug size={16} aria-hidden="true" /> MCP setup</a>
        <a className="button" href="/guides/sponsoros-skill.tgz" download><Download size={16} aria-hidden="true" /> Download agent skill</a>
      </div>
    </section>
  </div>;
}
