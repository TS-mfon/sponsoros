# @sponsoros/pharos

The TypeScript SDK for native Pharos Atlantic sponsorship. Use a project API key to read your policy, check eligibility, submit a sponsored call and retrieve its receipt.

Use Node.js 22 or newer.

```sh
npm install https://sponsoros-lime.vercel.app/downloads/sponsoros-pharos.tgz
```

Create a project and key in SponsorOS. Set `SPONSOROS_PROJECT_ID` and `SPONSOROS_API_KEY` in your server environment and read the project as your first request. The client defaults to the hosted SponsorOS URL and Pharos Atlantic. Supply `baseUrl` if you use a self-hosted service. [SponsorKit quickstart](https://sponsoros-lime.vercel.app/workspace/kit)

```js
import { SponsorOS } from "@sponsoros/pharos";

const sponsor = new SponsorOS({
  projectId: process.env.SPONSOROS_PROJECT_ID,
  apiKey: process.env.SPONSOROS_API_KEY,
});

const { id, name, activeVersion } = await sponsor.project.get();
console.log({ id, name, activeVersion });
```

In the SponsorOS workspace, you can also run `npm run sdk:pack` and install the resulting `sponsoros-pharos-0.1.0.tgz`. In the standalone example, `npm run example` reads the project and `npm run example -- --check-service` reads its quota. Use `npm run example -- --send` with a configured native signer when live sponsorship is available. [Integration guide](https://sponsoros-lime.vercel.app/guides/sdk.html)

| Method | Result |
| --- | --- |
| `getReadiness()` | Separate deployment flags for policy publication and native Atlantic execution, with a list of blockers. Older deployments may omit `policyPublication`. |
| `project.get()` | Project status, live provisioning, active policy version and any pending publication request. |
| `policies.list()` | Saved versions with their submitted or confirmed publication hashes. |
| `policies.preview(version, { sender, transaction })` | Evaluates a saved policy using the sender’s public address. |
| `sponsorship.check({ sender, transaction })` | Checks the active policy and available Atlantic requirements before signing. |
| `sponsorship.send({ account, transaction, idempotencyKey })` | Prepares the native transaction, verifies its digest and submits the original sender’s signature. |
| `requests.get(requestId)` | Returns the current status, explorer link, receipt and available settlement fields. |
| `requests.wait(requestId, options?)` | Polls until a terminal result such as `confirmed`, `reverted` or `rejected`. |
| `quotas.get(wallet?)` | Reads project or wallet limits and reports whether on-chain allowances are available. |

Existing clients can keep using `getProject`, `listPolicies`, `previewPolicy`, `checkEligibility`, `sponsor`, `getTransaction`, `waitForConfirmation` and `getQuota`. `previewPolicy` and `checkEligibility` accept `{ account: { address }, transaction }`.

Use the same idempotency key and transaction when retrying a sponsor call. `SponsorOSError` exposes `code`, `status` and service error details. Sponsorship errors include the idempotency key and, when available, the request ID. For `CONFIRMATION_TIMEOUT`, resume polling with the same request ID. `requestTimeoutMs` controls the deadline for each HTTP exchange, including the response body. It defaults to 60 seconds.
