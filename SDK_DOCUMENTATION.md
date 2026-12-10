# Integrate SponsorKit with your application

`@sponsoros/pharos` connects a server application to a SponsorOS project on Pharos Atlantic Testnet. The SDK evaluates saved rules, checks live eligibility and signs native `0x53` sponsorship calls through a sender you control. SponsorHub manages project keys and SponsorFlow manages policy publication. Both are available in your workspace. [SponsorOS](https://sponsoros-lime.vercel.app)

## 1. Make your first SDK request

Use Node.js 22 or newer. The hosted tarball installs outside the SponsorOS monorepo and includes JavaScript and TypeScript declarations.

```sh
mkdir sponsoros-integration
cd sponsoros-integration
npm init -y
npm install https://sponsoros-lime.vercel.app/downloads/sponsoros-pharos.tgz
```

To build the package from a checkout, run `npm ci` and `npm run sdk:pack` in that checkout. Then run `npm install /absolute/path/to/sponsoros-pharos-0.1.0.tgz` in your application.

1. Create an account, then select **Create a project** from the project overview. [Create an account](https://sponsoros-lime.vercel.app/workspace/signup)
2. Open **SDK quickstart** with your project selected. Copy the project ID, select **Create API key**, and copy the secret into your server environment. Use a separate key for each integration so you can revoke them independently. [SDK quickstart](https://sponsoros-lime.vercel.app/workspace/kit)
3. Create a private `.env` file and add it to `.gitignore`. Set the project ID and key. Save the code below as `connect.mjs`.

```dotenv
SPONSOROS_PROJECT_ID=YOUR_PROJECT_UUID
SPONSOROS_API_KEY=
```

```js
import { SponsorOS, SponsorOSError } from "@sponsoros/pharos";

try {
  const client = new SponsorOS({
    projectId: process.env.SPONSOROS_PROJECT_ID,
    apiKey: process.env.SPONSOROS_API_KEY,
  });
  const project = await client.project.get();
  console.log({ name: project.name, activeVersion: project.activeVersion });
} catch (error) {
  if (!(error instanceof SponsorOSError)) throw error;
  console.error({ code: error.code, status: error.status, message: error.message });
  process.exitCode = 1;
}
```

```sh
node --env-file=.env connect.mjs
```

The request returns the project name and active policy version. A fresh project reports `activeVersion: null`. For `INVALID_CREDENTIALS`, verify that you copied the full key and that it belongs to the selected project. For `PROJECT_NOT_FOUND`, check the project ID against the workspace picker. The SDK defaults to the hosted Atlantic service. Set an explicit `baseUrl` and use that deployment's project ID and key when you connect to another host. [Error codes](API_REFERENCE.md#error-and-decision-codes)

## 2. Check a saved policy

Open **Policies** and select **Use test call**. It adds Atlantic Multicall3 at `0xcA11bde05977b3631167028862bE2a173976CA11` with selector `0x42cbb15c` for `getBlockNumber()`. Enter an Atlantic wallet you control, set the limits below, and select **Save draft**. Copy the saved version into `SPONSOROS_POLICY_VERSION`.

| Example policy field | Value |
| --- | --- |
| Wallet daily / weekly | `5` / `15` |
| Project daily / weekly | `20` / `100` |
| Daily / weekly budget in wei | `100000000000000000` / `500000000000000000` |
| Gas limit per request | `250000` |
| Maximum fee per gas in wei | `20000000000` |

Add the public wallet address and sample call to your private `.env`. The policy check needs only the wallet address. Keep any sender signing key in your trusted server environment.

```dotenv
SPONSOROS_WALLET=YOUR_ATLANTIC_WALLET_ADDRESS
SPONSOROS_POLICY_VERSION=1
SPONSOROS_REFERENCE_APP=0xcA11bde05977b3631167028862bE2a173976CA11
SPONSOROS_CALLDATA=0x42cbb15c

# Set these when you are ready to send a live transaction.
SPONSOROS_SPONSOR_ADDRESS=
ATLANTIC_SENDER_PRIVATE_KEY=
SPONSOROS_IDEMPOTENCY_KEY=

# Set this to a UUID returned by a sponsorship request.
SPONSOROS_REQUEST_ID=
```

Save this as `client.mjs`. The URL points to the host root, and the SDK appends `/api/v1`. The project UUID identifies the SponsorOS record, and `SPONSOROS_SPONSOR_ADDRESS` optionally pins the expected on-chain payer.

```js
import { SponsorOS } from "@sponsoros/pharos";

export function required(name) {
  const value = process.env[name];
  if (!value) throw new Error("Set " + name + " in the server environment.");
  return value;
}

export const sponsor = new SponsorOS({
  projectId: required("SPONSOROS_PROJECT_ID"),
  apiKey: required("SPONSOROS_API_KEY"),
  baseUrl: process.env.SPONSOROS_BASE_URL,
  sponsorAddress: process.env.SPONSOROS_SPONSOR_ADDRESS || undefined,
  requestTimeoutMs: 60_000,
});

export const transaction = {
  to: required("SPONSOROS_REFERENCE_APP"),
  data: required("SPONSOROS_CALLDATA"),
  value: "0",
};
```

Save this as `verify.mjs`. It makes read-only API calls and passes a public sender address for the two policy checks.

```js
import { sponsor, required, transaction } from "./client.mjs";

const version = Number(required("SPONSOROS_POLICY_VERSION"));
const sender = required("SPONSOROS_WALLET");
const input = { sender, transaction };
const [readiness, project, versions] = await Promise.all([
  sponsor.getReadiness(),
  sponsor.project.get(),
  sponsor.policies.list(),
]);

console.log({
  policyPublication: readiness.policyPublication ?? readiness.live,
  nativeExecution: readiness.live,
  blockers: readiness.blockers,
  project,
  versions,
});
console.log("Saved policy preview", await sponsor.policies.preview(version, input));
console.log("Wallet quota", await sponsor.quotas.get(sender));
console.log("Current eligibility", await sponsor.sponsorship.check(input));
```

```sh
node --env-file=.env verify.mjs
```

For the newly saved policy and matching wallet and selector, `policies.preview` returns `mode: "draft"`, the selected version and `eligibility.code: "ELIGIBLE"`. With no published version, `project.get()` reports `activeVersion: null`, `quotas.get()` reports `source: "unavailable"` and `sponsorship.check()` returns `NO_ACTIVE_POLICY`. [Draft preview integration test](packages/pharos/test/service.test.ts)

Repeat the preview with `SPONSOROS_CALLDATA=0x12345678` for `UNSUPPORTED_FUNCTION`, or use a second wallet you control that the policy excludes for `INELIGIBLE_WALLET`. Restore the original input before live checking. Positive draft eligibility means the saved rules match that input. Sender activation and gas estimation belong to live preflight. QuotaGuard reads current on-chain allowance after policy publication.

## 3. Publish the policy and check the live prerequisites

Check `getReadiness().policyPublication` for the host's policy publishing capability. Older deployments may omit this field. On those deployments `live` also served as the publication gate, so clients can use `readiness.policyPublication ?? readiness.live` for that capability.

Select **Activate saved version** for the draft in SponsorFlow, or **Save and activate** to submit a new version. The project owner can activate through the hosted publisher once the project's positive QuotaGuard allocation is confirmed. **Check publication** checks the submitted version. During confirmation `policies.list()` can show its `submissionHash`. After the service verifies the exact on-chain publication, `project.get().activeVersion` equals that version and `policies.list()` includes its `activationHash`. Use the hashes to inspect Atlantic evidence.

Native submission needs `getReadiness().live === true`, `project.get().liveSponsorship === true`, a published and enabled policy, a funded payer and an activated sender. With publication available and `live: false`, the owner can activate allocated project policies and read confirmed QuotaGuard counters. A matching live preflight returns `LIVE_UNAVAILABLE` until native provisioning is ready. The host lists current blockers in `getReadiness().blockers`. Follow the activation and funding instructions for your authorized Atlantic environment. [Deployment guide](DEPLOYMENT.md) · [Hosted readiness](https://sponsoros-lime.vercel.app/api/v1/readiness)

Run `verify.mjs` again. A live eligible check reports `eligible: true` and `ELIGIBLE` from the on-chain sponsor preview. It can include `evidence.exposureWei`, the maximum fee exposure at the time of the check. `sponsorship.send()` checks again immediately before reserving.

## 4. Sign and submit a native transaction

Use an activated Atlantic sender whose address matches the allowlist. Add its private key to your trusted environment for the local signer example. To use your own signer, provide `address` and `signDigest(digest)` and return the 65-byte signature over the native digest. Ethereum-prefixed message signing produces a different signature. Use a wallet integration that supports the raw digest.

Create one stable `SPONSOROS_IDEMPOTENCY_KEY` per intended action. For a first test, generate a UUID with `node -p 'crypto.randomUUID()'` and save it in `.env`. In a dApp, persist the key with the sender, target, calldata and optional gas terms before making the request. Supply the funded payer address in `SPONSOROS_SPONSOR_ADDRESS` to pin it for this test.

Save this as `send.mjs`.

```js
import { SponsorOSError, createLocalSigner } from "@sponsoros/pharos";
import { sponsor, required, transaction } from "./client.mjs";

const account = createLocalSigner(required("ATLANTIC_SENDER_PRIVATE_KEY"));
const idempotencyKey = required("SPONSOROS_IDEMPOTENCY_KEY");

try {
  const resume = process.argv.includes("--resume");
  const decision = resume ? null : await sponsor.sponsorship.check({ sender: account.address, transaction });
  if (decision && !decision.eligible) {
    console.error({ code: decision.code, message: decision.message });
    process.exitCode = 2;
  } else {
    const submitted = await sponsor.sponsorship.send({ account, transaction, idempotencyKey });
    console.log({ requestId: submitted.id, status: submitted.status, hash: submitted.hash });

    const result = await sponsor.requests.wait(submitted.id, { timeoutMs: 90_000 });
    console.log({
      requestId: result.id,
      status: result.status,
      hash: result.hash,
      explorerUrl: result.explorerUrl,
      feePayer: result.feePayer,
      feeWei: result.feeWei,
      settlement: result.settlement,
    });
    if (result.status !== "confirmed") process.exitCode = 3;
  }
} catch (error) {
  if (!(error instanceof SponsorOSError)) throw error;
  console.error({ code: error.code, status: error.status, message: error.message, requestId: error.details?.requestId });
  process.exitCode = 1;
}
```

```sh
node --env-file=.env send.mjs
```

If the original attempt failed after it started, look up the request UUID when available. To recover a reservation or submission when you only have the original action and idempotency key, use `node --env-file=.env send.mjs --resume`. This goes straight to the reservation API, which can retrieve the existing request even when a fresh eligibility check sees its nonce already reserved. Keep the same input and key.

`submitted` means the host sent the native transaction. `submission_pending` means its outcome is still being recovered. Record the request UUID immediately. A terminal admission denial from `sponsorship.send()` can also return a UUID in `error.details.requestId`. Retrieve it with `requests.get(id)` or find it in SponsorWatch under **Rejected**. Its chain hash, receipt and fee fields are null. Use a new idempotency key when you submit a new action after resolving a terminal denial. A canonical `confirmed` or `reverted` result can have a receipt while fee reconciliation remains unresolved. In that case `feeWei` and `settlement` may be `null`. SponsorWatch adds sponsor spend after reconciling the payer and fee. [Receipt and fee model](API_REFERENCE.md#request-status-and-fee-evidence)

## 5. Resume polling or inspect confirmation and settlement

Copy the returned `requestId` to `SPONSOROS_REQUEST_ID`. Use the request UUID for SDK status methods and the transaction hash for the explorer. Save this as `status.mjs`.

```js
import { sponsor, required } from "./client.mjs";

const id = required("SPONSOROS_REQUEST_ID");
const result = process.argv.includes("--wait")
  ? await sponsor.requests.wait(id, { timeoutMs: 90_000, intervalMs: 2_000 })
  : await sponsor.requests.get(id);

console.log(JSON.stringify(result, null, 2));
```

```sh
node --env-file=.env status.mjs
node --env-file=.env status.mjs --wait
```

Use `requests.get(id)` again to retrieve fee evidence if the terminal result arrived before settlement. Compare the native receipt, actual payer and fee evidence with the SponsorWatch entry. If you are verifying independent Account A/B/C campaign boundaries, use the owned sponsor and reference app procedures in the submission guide. [Atlantic submission evidence](SUBMISSION_PROOF.md)

Use the raw HTTP request endpoint with `?refresh=false` for an evidence consumer that reads the stored snapshot. The default SDK status methods allow the host to check Atlantic and recover pending delivery of the original signed envelope. [HTTP status route](API_REFERENCE.md#request-status-and-fee-evidence)

## SDK reference

| API | Input and result | What to handle |
| --- | --- | --- |
| `new SponsorOS(options)` | Requires `projectId` and `apiKey`. The defaults are the hosted HTTPS origin and `network: "pharos-atlantic"`. Optional `baseUrl`, `sponsorAddress`, `requestTimeoutMs` and a Fetch-compatible `fetch` implementation. | Check `INVALID_CONFIGURATION` for the URL, network, key syntax, payer address or HTTP deadline. A malformed project ID throws `INVALID_ARGUMENT`. The credential and project lookup happen when you call a project method. |
| `createLocalSigner(privateKey)` | A 32-byte `0x` hex private key. Returns `{ address, signDigest }`. `signDigest(digest)` asynchronously returns a 65-byte `0x` signature. | `INVALID_SIGNER` means the key has an invalid representation or is outside the signing range. Wallet or signer failures during submission surface through `SIGNING_FAILED`, `INVALID_SIGNATURE` or the signer's own `SponsorOSError`. |
| `getReadiness()` → `Readiness` | Returns `network`, `chainId`, `operatorAvailable`, `live`, optional `policyPublication` and `blockers`. The public readiness call omits the project key. | Use `policyPublication` for the global publication capability and `live` for native execution readiness. Older deployments may omit `policyPublication`. Use `project.get()` and `policies.list()` for the project grant and publication evidence. |
| `project.get()` → `Project` | Returns the configured project's `id`, `name`, `description`, `dappUrl`, `archived`, `paused`, `liveSponsorship`, `activeVersion`, `createdAt` and any pending publication fields. | `INVALID_CREDENTIALS` or `PROJECT_NOT_FOUND` usually means the key is revoked or belongs to another project. `pendingPolicyVersion` and `publicationRequestedAt` reflect the queued request. |
| `policies.list()` → `PolicyVersion[]` | Returns versions newest first. Each entry includes `version`, `policy`, `createdAt`, `activationHash` and optional `submissionHash`. A new project can return `[]`. | `submissionHash` identifies a write awaiting confirmation. An `activationHash` identifies a published version. Match `project.get().activeVersion` to find the version that currently governs sponsorship. |
| `policies.preview(version, input)` → `PolicyPreview` | Accepts a saved positive integer version and `PreflightInput`. Returns `{ mode: "draft", version, eligibility: { eligible, code, message, evidence? } }`. | Handle `eligible: false` as a policy decision. A missing saved version returns `POLICY_NOT_FOUND`. Invalid version or transaction input returns `INVALID_ARGUMENT`. |
| `sponsorship.check(input)` → `Eligibility` | Accepts `{ sender, transaction }`. Returns `{ eligible, code, message, evidence? }` for the current published policy, including live provider checks when available. | Read the result's code even on HTTP 200. Missing active policy, paused sponsorship, allowlist restrictions, pool funding, gas and sender activation can all yield `eligible: false`. Temporary RPC failures can throw. |
| `quotas.get(wallet?)` → `Quota` | Optional public wallet address. Returns `{ source, paused, limits, used?, remaining?, window?, message? }`. `source` is `onchain` or `unavailable`. | Pass a wallet address for the wallet-specific view. A published policy can report QuotaGuard allowance while execution readiness is false. Keep wei amounts and counters as strings or use `BigInt` for arithmetic. `remaining` and `used` can be absent. |
| `sponsorship.send(input)` → `SponsorshipRequest` | Accepts `{ account: { address, signDigest }, transaction, idempotencyKey? }`. Prepares a reservation, checks the exact signing envelope, signs and submits or recovers the same request. | An application should supply a stable key even though the SDK can generate one. Handle `SponsorOSError` and inspect the returned request status. A signature attachment can return a rejected request. |
| `requests.get(requestId)` → `SponsorshipRequest` | Looks up the request UUID using the project key. Returns `id`, `status`, and available transaction metadata, receipt, explorer URL and fee evidence. | A missing request returns `REQUEST_NOT_FOUND`. Record status and fee settlement can arrive at different times. |
| `requests.wait(requestId, options?)` → `SponsorshipRequest` | Polls request status. `timeoutMs` defaults to `90000` and `intervalMs` to `2000`. Both are positive integer milliseconds. Returns the first terminal `confirmed`, `reverted`, `rejected` or `failed` result. | For `CONFIRMATION_TIMEOUT`, retain the same UUID and resume polling. A terminal result can precede fee settlement. HTTP request deadlines apply to headers and body and are clamped to the remaining polling time. |

`TransactionRequest` contains a nonzero `to` address, `data` starting with the four-byte function selector, and optional decimal-string `value`, `gasLimit`, `maxFeePerGas` and `maxPriorityFeePerGas`. `value` defaults to `"0"`, and the sponsor's policy rejects a nonzero value. Omit optional gas terms to let the host estimate and enforce the published policy. An explicit gas limit starts at `21000`. The priority fee must fit the max fee when both are supplied.

Existing clients can continue using `getProject()`, `listPolicies()`, `previewPolicy()`, `checkEligibility()`, `getQuota()`, `sponsor()`, `getTransaction()`, and `waitForConfirmation()`. The earlier preview and eligibility methods take `{ account: { address }, transaction }`.

### Error handling and retries

`SponsorOSError` is exported for `instanceof` checks. Read `error.code`, `error.message`, `error.status` when an HTTP status is available, and optional `error.details`. Write failures after key allocation preserve `details.idempotencyKey` and, when known, `details.requestId`. Service-specific details live in the same object, or in `details.responseDetails` when the upstream details were an array or scalar. Handle by code and display the message to the operator. [Full error and decision reference](API_REFERENCE.md#error-and-decision-codes)

| Situation | What to do |
| --- | --- |
| `REQUEST_TIMEOUT`, `NETWORK_ERROR`, `WORK_IN_PROGRESS`, `RESERVATION_PENDING` | `sponsorship.send` retries a transient prepare once with the same key. If it still fails, query the known request UUID or retry the original intent and key. |
| `BROADCAST_UNCERTAIN` during attachment | The SDK reads the existing request. A still-prepared request gets one more signature submission. Resume polling with the existing UUID. |
| `PREPARATION_PENDING` | Retry `sponsorship.send` with the same transaction and key after allowing time for reservation confirmation. |
| `SIGNING_FAILED`, `INVALID_SIGNATURE`, `UNEXPECTED_ENVELOPE` | Inspect the signer or expected transaction and payer. A refusal or invalid signature can occur after quota has been reserved. Resume only after resolving the signer or envelope issue, using the original key for the original intent. |
| `RATE_LIMITED` | Wait the `details.retryAfter` seconds before resuming. The SDK surfaces the limit to the caller. |
| `IDEMPOTENCY_CONFLICT` | Use the original intent with that key. Create a new key for a different authorized intent. |
| `RESERVATION_EXPIRED` | Check the prior request and its receipt. If the host reports an expired reservation for an unexecuted action, review current eligibility before preparing it with a new key. |
| `APP_REVERT` or `RPC_REJECTED` | Investigate the account, call and fee terms. A preflight revert is an estimate failure. A confirmed application revert can consume reserved quota and settle a fee. |
| `CONFIRMATION_TIMEOUT` | Keep the request UUID and query current status. The timeout describes this polling attempt. |

### Verification scope

The repository exercises the packaged SDK from a separate Node project and covers envelope validation, retries and concurrent same-key reservations through the Mongo-backed service and a local chain adapter. For independent real receipts and A/B/C proofs, use the deployment evidence. A draft decision, an unsigned prepare response, and a local test receipt each belong to their own evidence source. [SDK tests](packages/pharos/test/) · [Test report](TEST_REPORT.md) · [Atlantic evidence](SUBMISSION_PROOF.md)

To run the standalone example, copy the directory outside the workspace, install the tarball there, and load the project ID and key. `npm run example` reads your project. Use `npm run example -- --check-install` to verify import and `npm run example -- --check-service` to read quota. Set the live inputs and run `npm run example -- --send` to submit an eligible Atlantic call. [Standalone example](examples/standalone/)
