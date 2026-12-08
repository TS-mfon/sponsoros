import Link from "next/link";
import { CopyButton } from "@/components/CopyButton";
import { Badge, External, Notice, PageHeader } from "@/components/ui";
import type { Project } from "@/lib/api";
import { docs } from "@/lib/proof";
import { viewHref } from "@/lib/views";

function snippet(projectId?: string) {
  const lines = [
    'import { SponsorOS, createLocalSigner } from "@sponsoros/pharos";',
    "",
    "const sponsor = new SponsorOS({",
    "  baseUrl: process.env.SPONSOROS_BASE_URL,",
    "  projectId: " + (projectId ? JSON.stringify(projectId) : "process.env.SPONSOROS_PROJECT_ID") + ",",
    "  apiKey: process.env.SPONSOROS_API_KEY,",
    '  network: "pharos-atlantic",',
    "});",
    "",
    "const account = createLocalSigner(process.env.SENDER_PRIVATE_KEY);",
    "const transaction = {",
    "  to: process.env.REFERENCE_APP,",
    "  data: process.env.CALL_DATA,",
    '  value: "0",',
    "};",
    "",
    "const eligibility = await sponsor.checkEligibility({ account, transaction });",
    "if (!eligibility.eligible) throw new Error(eligibility.message);",
    "",
    "const request = await sponsor.sponsor({ account, transaction });",
    "const result = await sponsor.waitForConfirmation(request.id);",
    "console.log(result.status, result.hash);",
  ];
  return lines.join("\n");
}

export function Kit({ project }: { project?: Project }) {
  const example = snippet(project?.id);
  const install = "npm run sdk:pack\nnpm install ./sponsoros-pharos-0.1.0.tgz";
  return <div className="page-stack">
    <PageHeader title="SponsorKit" description="Use the TypeScript SDK to validate, sign, and submit a native Pharos Atlantic sponsored transaction.">
      <Badge>Chain 688689</Badge>
    </PageHeader>
    <section className="panel stack">
      <div className="section-heading"><div><h2>Install the SDK</h2><p className="muted">From the SponsorOS checkout, pack the SDK and install the archive in your Node application.</p></div><CopyButton value={install} label="Copy install commands" /></div>
      <pre className="code-block"><code>{install}</code></pre>
    </section>
    <section className="panel stack">
      <div className="section-heading"><div><h2>Integrate a sender</h2><p className="muted">{project ? "The example is configured for " + project.name + "." : "Set the URL, project ID, and API key for your workspace."}</p></div><CopyButton value={example} label="Copy integration example" /></div>
      <pre className="code-block"><code>{example}</code></pre>
      <Notice tone="neutral">Load the API key and signing key in your server process. The signer must support the native transaction digest.</Notice>
      <div className="button-row">
        <Link href={viewHref("hub", project?.id)} className="button">Open SponsorHub</Link>
        <External href={docs.protocol}>Native transaction format</External>
      </div>
    </section>
    <section className="panel stack">
      <h2>Inspect the outcome</h2>
      <dl className="sdk-methods">
        <div><dt><code>checkEligibility</code></dt><dd>Preview the intended call with the original sender and active policy.</dd></div>
        <div><dt><code>sponsor</code></dt><dd>Obtain the reservation, verify the prepared call, sign, and submit.</dd></div>
        <div><dt><code>getQuota</code></dt><dd>Read a project's limits and available on-chain allowance.</dd></div>
        <div><dt><code>getTransaction</code></dt><dd>Read the recorded transaction status and available receipt evidence.</dd></div>
      </dl>
    </section>
  </div>;
}
