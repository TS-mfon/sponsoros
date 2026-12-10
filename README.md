# SponsorOS

SponsorOS is a Track 2 developer toolkit for native gas sponsorship on Pharos Atlantic Testnet. A dApp can check a call before signing, reserve a bounded sponsorship allowance, and trace the included transaction and its payer. The original sender remains the application caller through `msg.sender`.

[Open the workspace](https://sponsoros-lime.vercel.app) · [Download SponsorKit](https://sponsoros-lime.vercel.app/downloads/sponsoros-pharos.tgz) · [Read the protocol](docs/PROTOCOL.md) · [Check Atlantic readiness](https://sponsoros-lime.vercel.app/api/v1/readiness)

## Try the hosted workflow

Anyone can create an account. The dashboard, projects, keys and activity are private to the account. Open **Site tour** for a guided walkthrough or use the **About** control on each workspace page for help. The following checks use a real project and a saved policy through the hosted API.

1. Create an account and follow the project overview to **Create a project**. Open **SDK quickstart** with your project selected to create a key and run your first project read. [Create an account](https://sponsoros-lime.vercel.app/workspace/signup)
2. In **SponsorFlow**, enable sponsorship in the draft. Allowlist an Atlantic wallet you control and add the following target and selector. Select **Save draft** to test the rules before publishing.
3. In **SponsorSim**, select the saved version, enter the same wallet and call, and run the preview. The matching call yields `ELIGIBLE`. Keep the target and change the calldata to `0x12345678` to see `UNSUPPORTED_FUNCTION`.
4. With policy publication available and a confirmed QuotaGuard allocation for your project, select **Activate saved version** to publish the draft. To validate, save and submit an edit in one step, select **Save and activate**. SponsorFlow shows its transaction hash during confirmation and marks the policy **Active** after verifying publication.
5. Open **QuotaGuard** and **SponsorWatch** for the project. QuotaGuard reads available limits and usage. SponsorWatch reports actual request activity and the fee evidence available for each receipt.

| Draft preview input | Value |
| --- | --- |
| Network | Pharos Atlantic Testnet, chain ID `688689` |
| Sender | Your allowlisted Atlantic wallet address |
| Target | Multicall3 at `0xcA11bde05977b3631167028862bE2a173976CA11` |
| Function | `getBlockNumber()` |
| Selector and calldata | `0x42cbb15c` |
| Transfer value | `0` |

The example function returned the current block number through a read-only Atlantic RPC call. The saved-policy preview runs the actual rules without a sender signature or on-chain reservation. Live eligibility requires a confirmed policy, a funded payer with project allowance, and an activated sender. [Atlantic setup](DEPLOYMENT.md#atlantic-setup) · [SDK walkthrough and sample limits](SDK_DOCUMENTATION.md)

To verify admission reporting while your project's `activeVersion` is `null`, use the CLI's `sponsor prepare` command with this call and a new idempotency key. The CLI reports `409 NO_ACTIVE_POLICY` and the recorded UUID in `error.details.requestId`. Retrieve that UUID with `sponsor status` or filter the project by **Rejected** in SponsorWatch. The SDK error exposes the same UUID as `details.requestId`. Repeating the original intent and key returns the same recorded denial. [Prepare command](packages/cli/README.md) · [Native request API](API_REFERENCE.md#native-requests)

## Integrate SponsorKit

Install the TypeScript SDK in a Node.js 22 or newer application. Set the project UUID and key in the server environment.

```sh
npm install https://sponsoros-lime.vercel.app/downloads/sponsoros-pharos.tgz
```

```js
import { SponsorOS } from "@sponsoros/pharos";

const client = new SponsorOS({
  projectId: process.env.SPONSOROS_PROJECT_ID,
  apiKey: process.env.SPONSOROS_API_KEY,
});

const project = await client.project.get();
console.log(project.name, project.activeVersion);
```

Use `client.policies.preview()` to test a saved rule set and `client.sponsorship.check()` for live eligibility. With a provisioned project, `client.sponsorship.send()` verifies the prepared `0x53` envelope and submits the sender signature. Use a stable idempotency key for each intent. Store the returned request UUID for `client.requests.get()` or `client.requests.wait()`. [SDK guide](SDK_DOCUMENTATION.md) · [HTTP API](API_REFERENCE.md)

Use the CLI for project and transaction workflows. Use the scoped MCP endpoint and installable skill to let agents read project state, policy decisions and stored evidence. [CLI](packages/cli/README.md) · [MCP](MCP.md) · [Agent skill](skills/sponsoros/SKILL.md)

## Protocol components

| Module | Role in the workflow |
| --- | --- |
| SponsorHub | Creates projects and scopes user sessions, project keys and activity to their owners. |
| SponsorFlow | Saves immutable policy versions, records publication requests and tracks the confirmed Atlantic version. |
| SponsorSim | Evaluates a saved rule set and runs separate live eligibility checks for activation, gas and allowance. |
| QuotaGuard | Atomically reserves wallet and project slots and sponsor fee exposure. Checks the exact call in `willPay`. |
| SponsorKit | Validates the prepared typed envelope, signs its native digest and submits the original sender signature. |
| SponsorWatch | Tracks requests, canonical receipts and settlement-backed sponsor expenditure. |

The service uses MongoDB for ownership, workflow state and idempotency. QuotaGuard enforces live limits on-chain. A reservation commits `gasLimit × maxFeePerGas` of allowance. Actual expenditure appears after the service reconciles the canonical receipt with payer and settlement evidence. [Protocol](docs/PROTOCOL.md) · [Architecture](ARCHITECTURE.md) · [Security](SECURITY.md)

## Verification and challenge evidence

| Evidence | Verified behavior |
| --- | --- |
| Hosted service | Public signup, isolated dashboards, scoped keys, SDK and MCP integration and real draft verdicts. [Production output](evidence/tests/workflow-production.txt) |
| Local tests | Real API routes backed by isolated MongoDB, sender signature validation and simultaneous reservation requests. Foundry covers wallet, project and global limits plus `willPay` identity and call boundaries. [Test report](TEST_REPORT.md) |
| Atlantic codec compatibility | The codec reproduces the published proposal vector and two historical campaign transaction hashes and senders. [Technical research](TECHNICAL_RESEARCH.md#native-signing-and-receipt-evidence) |
| Deployed contracts, allocation and policy | QuotaGuard and PositiveCounter have confirmed Atlantic deployments. The verification project has a four-request lifetime allocation and confirmed policy v3. The issuer has received PHRS. [Deployment receipts](evidence/atlantic-deployment.json) · [Allocation receipt](evidence/atlantic-project-allocation.json) · [Policy receipt](evidence/atlantic-policy-v3.json) |
| SponsorOS Atlantic submission | A confirmed sponsored application revert, a self-paid direct `willPay` control, and the successful Account B control with initial snapshots and payer evidence are pending live provisioning. [Submission evidence](SUBMISSION_PROOF.md) |

The hosted deployment uses Pharos’s public Atlantic RPC. Readiness reports policy publication separately from native execution. Project allocation lets the owner publish a policy. Native sponsorship requires the organizer-verified sender activation, Registry and settlement details and a funded sponsor vault. The challenge’s boundary verification uses a dedicated RPC. [Hosted readiness](https://sponsoros-lime.vercel.app/api/v1/readiness) · [Deployment](DEPLOYMENT.md)

### Reproduce the tests

From the repository root, use Node.js 26, npm, Foundry and Playwright Chromium with its system libraries.

```sh
npm ci
npx playwright install chromium
npm run check
```

`npm run check` runs type checking, service and SDK coverage, wire tests, Solidity tests and browser tests. The browser suite can also target the hosted deployment with `E2E_BASE_URL=https://sponsoros-lime.vercel.app npm run test:e2e -w @sponsoros/web`. It creates test accounts and projects through the public workflow.

For a funded, authorized Atlantic environment, follow the setup guide before running `npm run verify:atlantic`. The script records the role addresses, initial state, confirmed receipts and final state under `evidence/`. [Verification script](scripts/verify-atlantic.ts) · [Deployment prerequisites](DEPLOYMENT.md#atlantic-setup)

### Source map

| Path | Contents |
| --- | --- |
| [`apps/web`](apps/web/) | Next.js workspace, Vercel routes and packaged guides. |
| [`packages/service`](packages/service/) | Policy publication, project APIs, evidence reconciliation and Atlantic adapter. |
| [`packages/pharos`](packages/pharos/) · [`packages/pharos-wire`](packages/pharos-wire/) | Public TypeScript client and native transaction codec. |
| [`contracts`](contracts/) | QuotaGuard, the eight-field payer interface and the PositiveCounter test application. |
| [`packages/cli`](packages/cli/) · [`packages/mcp`](packages/mcp/) | CLI and scoped MCP tools. |
