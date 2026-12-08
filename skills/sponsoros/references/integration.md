# SponsorKit and project MCP

Use the HTTPS origin of the SponsorOS deployment as `SPONSOROS_BASE_URL`, the SponsorHub project ID as `SPONSOROS_PROJECT_ID`, and the same project's API key as `SPONSOROS_API_KEY`. Provision the key through the caller's server environment or secret manager. [SponsorKit guide](https://sponsoros-lime.vercel.app/workspace/kit)

## SponsorKit

Install the hosted tarball in a Node.js 22 or newer application.

```sh
npm install https://sponsoros-lime.vercel.app/downloads/sponsoros-pharos.tgz
```

To exercise the SDK with a saved version, set `SPONSOROS_POLICY_VERSION` and the real public sender, target, and calldata in `SPONSOROS_WALLET`, `SPONSOROS_TARGET`, and `SPONSOROS_CALLDATA`. This example previews a zero-value call.

```js
import { SponsorOS } from "@sponsoros/pharos";

const sponsor = new SponsorOS({
  baseUrl: process.env.SPONSOROS_BASE_URL,
  projectId: process.env.SPONSOROS_PROJECT_ID,
  apiKey: process.env.SPONSOROS_API_KEY,
  network: "pharos-atlantic",
});

const [readiness, project, versions] = await Promise.all([
  sponsor.getReadiness(),
  sponsor.getProject(),
  sponsor.listPolicies(),
]);

const version = Number(process.env.SPONSOROS_POLICY_VERSION);
if (!versions.some((item) => item.version === version)) {
  throw new Error("Set SPONSOROS_POLICY_VERSION to a version saved in this project.");
}

const address = process.env.SPONSOROS_WALLET;
const preview = await sponsor.previewPolicy(version, {
  account: { address },
  transaction: {
    to: process.env.SPONSOROS_TARGET,
    data: process.env.SPONSOROS_CALLDATA,
    value: "0",
  },
});
const quota = await sponsor.getQuota(address);

console.log({
  live: readiness.live,
  activeVersion: project.activeVersion,
  pendingPolicyVersion: project.pendingPolicyVersion,
  preview,
  quotaSource: quota.source,
});
```

For live execution, check deployment readiness, project provisioning, the published policy, and `checkEligibility(input)` first. Use the authorized sender's server-side signer with `sponsor({ account, transaction, idempotencyKey })`. The SDK accepts a signer with `address` and `signDigest(hex)` for the native digest. The signer must be able to sign that exact digest. The project key authenticates the API call.

Keep the original transaction and idempotency key together. If the response times out after preparation or submission, reuse the same pair. Use `getTransaction(requestId)` or `waitForConfirmation(requestId)` when the service supplies a request ID. `SponsorOSError` gives the failure code and can include the request ID. Use the actual native transaction's receipt and fee settlement for attribution.

## Project MCP

For a deployment that serves SponsorOS MCP, point the client at `<origin>/mcp/<project-id>` with Streamable HTTP and the project's bearer key. For Codex registration, use the environment variable name.

```sh
codex mcp add sponsoros --url "${SPONSOROS_BASE_URL%/}/mcp/${SPONSOROS_PROJECT_ID}" --bearer-token-env-var SPONSOROS_API_KEY
```

Discover the tool names and input schemas from the connected server. Use its project, policy, quota, receipt, and preflight operations when present. Confirm the project ID on returned observations. Use the workspace for policy publication and account-level changes. If MCP is unavailable, use SponsorKit or the corresponding HTTP reads and preflight routes.

## HTTP lookup

Project reads and preflight accept the project bearer in the `Authorization` header. The base path for the HTTP API is `/api/v1`.

| Method and path | Purpose |
| --- | --- |
| GET `/readiness` | Public deployment-level Atlantic readiness. |
| GET `/projects/{id}` | Project status and policy version. |
| GET `/projects/{id}/policies` | Saved versions and recorded publication hashes. |
| POST `/projects/{id}/policies/{version}/preview` | Evaluate a saved version's rules. |
| POST `/projects/{id}/eligibility` | Check live eligibility. |
| GET `/projects/{id}/quotas?wallet={address}` | Report the source, limits, and any verified counters. |
| GET `/projects/{id}/requests/{requestId}` | Read current request status, receipt, and settlement evidence. |

Both preflight endpoints accept JSON `{ "transaction": { "sender": "...", "to": "...", "data": "...", "value": "0" } }`. Use the actual call values, with amounts and optional gas fields encoded as unsigned decimal strings. Draft previews return `mode`, `version`, and `eligibility`. Live eligibility returns the decision directly.
