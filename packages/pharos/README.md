# @sponsoros/pharos

TypeScript SDK for native Pharos Atlantic sponsorship using SponsorOS. Initialize `SponsorOS` with your project ID and project API key. Supply a signer for the original sender when you submit a transaction. The client verifies the prepared call, signs the native digest and attaches the signature through the project service.

Use Node.js 22 or newer.

```sh
npm install https://sponsoros-lime.vercel.app/downloads/sponsoros-pharos.tgz
```

You can also run `npm run sdk:pack` in the SponsorOS workspace and install the resulting `sponsoros-pharos-0.1.0.tgz` in your application. Store the project API key and signing credentials in your server environment. [SponsorKit examples](https://sponsoros-lime.vercel.app/workspace/kit)

| Method | Result |
| --- | --- |
| `getReadiness()` | Deployment status and any blockers for live Atlantic sponsorship. |
| `getProject()` | Project status, live provisioning, active policy version and any pending publication request. |
| `listPolicies()` | Saved policy versions and their submitted or confirmed publication hashes when available. |
| `previewPolicy(version, { account, transaction })` | Evaluates a saved policy in draft mode without signing, reserving quota or broadcasting. |
| `checkEligibility({ account, transaction })` | Checks the active policy and available Atlantic preflight checks. |
| `getQuota(wallet?)` | Reads the project or wallet limits and reports whether live allowances are available. |
| `sponsor({ account, transaction, idempotencyKey })` | Prepares the native transaction and submits the original sender signature. |
| `getTransaction(requestId)` | Returns the current status, explorer link, receipt and settlement fields when available. |
| `waitForConfirmation(requestId, options?)` | Polls until a terminal result such as `confirmed`, `reverted` or `rejected`. |

Use the same idempotency key and transaction when retrying a sponsor call. `SponsorOSError` exposes `code`, `status` and service error details. Sponsorship errors include the idempotency key and, when available, the request ID. For `CONFIRMATION_TIMEOUT`, resume polling with the same request ID. `requestTimeoutMs` controls the deadline for each HTTP exchange, including the response body. It defaults to 60 seconds.
