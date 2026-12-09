# Integrate SponsorKit with your application

`@sponsoros/pharos` connects a server application to a SponsorOS project on Pharos Atlantic Testnet. The SDK evaluates saved rules, checks live eligibility and signs native `0x53` sponsorship calls through a sender you control. SponsorHub manages project keys and SponsorFlow manages policy publication. Both are available in your workspace. [SponsorOS](https://sponsoros-lime.vercel.app)

## 1. Install and connect

Use Node.js 22 or newer. The hosted tarball installs outside the SponsorOS monorepo and includes JavaScript and TypeScript declarations.

```sh
mkdir sponsoros-integration
cd sponsoros-integration
npm init -y
npm install https://sponsoros-lime.vercel.app/downloads/sponsoros-pharos.tgz
```

To build the package from a checkout, run `npm ci` and `npm run sdk:pack` in that checkout. Then run `npm install /absolute/path/to/sponsoros-pharos-0.1.0.tgz` in your application.

1. Create your own SponsorOS account and open **SponsorHub**. Create a project, then copy its UUID from the project details or the `project` URL query parameter. [Create an account](https://sponsoros-lime.vercel.app/workspace/signup)
2. Open **API keys** in the project and choose **Create API key**. Copy the secret at creation and store it in your server environment. The project's key list displays metadata such as the prefix and dates. Use a separate key for each integration so you can revoke them independently.
3. In **SponsorFlow**, enable sponsorship in the draft, add your own Atlantic wallet to the eligible wallets and add `0xcA11bde05977b3631167028862bE2a173976CA11` with selector `0x42cbb15c`. The target is Atlantic Multicall3 and the selector calls `getBlockNumber()`. Enter the limits below and select **Save policy version**. Copy the displayed version into `SPONSOROS_POLICY_VERSION`.

| Example policy field | Value |
| --- | --- |
| Wallet daily / weekly | `5` / `15` |
| Project daily / weekly | `20` / `100` |
| Daily / weekly budget in wei | `100000000000000000` / `500000000000000000` |
| Gas limit per request | `250000` |
| Maximum fee per gas in wei | `20000000000` |

Create `.env` in the integration directory and add `.env` to `.gitignore`. The first test needs your project key and a public wallet address. Keep sender signing keys in the trusted server or test machine and use the owner and issuer keys only on the sponsorship host.

```dotenv
SPONSOROS_BASE_URL=https://sponsoros-lime.vercel.app
SPONSOROS_PROJECT_ID=YOUR_PROJECT_UUID
SPONSOROS_API_KEY=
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
  baseUrl: required("SPONSOROS_BASE_URL"),
  projectId: required("SPONSOROS_PROJECT_ID"),
  apiKey: required("SPONSOROS_API_KEY"),
  network: "pharos-atlantic",
  sponsorAddress: process.env.SPONSOROS_SPONSOR_ADDRESS || undefined,
  requestTimeoutMs: 60_000,
});

export const transaction = {
  to: required("SPONSOROS_REFERENCE_APP"),
  data: required("SPONSOROS_CALLDATA"),
  value: "0",
};
```

## 2. Verify the project and preview a saved policy

Save this as `verify.mjs`. It makes read-only API calls and passes a public sender address for the two policy checks.

```js
import { sponsor, required, transaction } from "./client.mjs";

const version = Number(required("SPONSOROS_POLICY_VERSION"));
const account = { address: required("SPONSOROS_WALLET") };
const input = { account, transaction };
const [readiness, project, versions] = await Promise.all([
  sponsor.getReadiness(),
  sponsor.getProject(),
  sponsor.listPolicies(),
]);

console.log({ readiness, project, versions });
console.log("Saved policy preview", await sponsor.previewPolicy(version, input));
console.log("Wallet quota", await sponsor.getQuota(account.address));
console.log("Current eligibility", await sponsor.checkEligibility(input));
```

```sh
node --env-file=.env verify.mjs
```

For the newly saved policy and matching wallet and selector, `previewPolicy` returns `mode: "draft"`, the selected version and `eligibility.code: "ELIGIBLE"`. With no published version, `getProject()` reports `activeVersion: null`, `getQuota()` reports `source: "unavailable"` and `checkEligibility()` returns `NO_ACTIVE_POLICY`. Those responses confirm the hosted account, project key and policy can be used before live funding. [Draft preview integration test](packages/pharos/test/service.test.ts)

Repeat the preview with `SPONSOROS_CALLDATA=0x12345678` for `UNSUPPORTED_FUNCTION`, or use a second wallet you control that the policy excludes for `INELIGIBLE_WALLET`. Restore the original input before live checking. Positive draft eligibility means the saved rules match that input. Activation, RPC gas estimation, current quotas and fee settlement require live checks.

## 3. Publish the policy and check the live prerequisites

Select **Publish policy** for the saved version in SponsorFlow. If the project's sponsor funding or quota is pending, the service returns a queued state and shows the pending version. **Check publication** rechecks the same version. If the write was submitted, `listPolicies()` shows its `submissionHash` while confirmation is pending. Once published, `getProject().activeVersion` equals that version and `listPolicies()` includes its `activationHash`. Inspect each hash with the Atlantic explorer.

Live submission needs `getReadiness().live === true`, `getProject().liveSponsorship === true`, a published and enabled policy, a funded payer and an activated sender. The host reports its current configuration blockers in `getReadiness().blockers`. QuotaGuard shows on-chain allowance after provisioning. Follow the activation and funding instructions for your authorized Atlantic environment. [Deployment guide](DEPLOYMENT.md) · [Hosted readiness](https://sponsoros-lime.vercel.app/api/v1/readiness)

Run `verify.mjs` again. A live eligible check reports `eligible: true` and `ELIGIBLE` from the on-chain sponsor preview. It can include `evidence.exposureWei`, the maximum fee exposure at the time of the check. `sponsor()` checks again immediately before reserving.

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
  const decision = resume ? null : await sponsor.checkEligibility({ account, transaction });
  if (decision && !decision.eligible) {
    console.error({ code: decision.code, message: decision.message });
    process.exitCode = 2;
  } else {
    const submitted = await sponsor.sponsor({ account, transaction, idempotencyKey });
    console.log({ requestId: submitted.id, status: submitted.status, hash: submitted.hash });

    const result = await sponsor.waitForConfirmation(submitted.id, { timeoutMs: 90_000 });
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

`submitted` means the host sent the native transaction. `submission_pending` means its outcome is still being recovered. Record the request UUID immediately. A terminal admission denial from `sponsor()` can also return a UUID in `error.details.requestId`. Retrieve it with `getTransaction(id)` or find it in SponsorWatch under **Rejected**. Its chain hash, receipt and fee fields are null. Use a new idempotency key when you submit a new action after resolving a terminal denial. A canonical `confirmed` or `reverted` result can have a receipt while fee reconciliation remains unresolved. In that case `feeWei` and `settlement` may be `null`. SponsorWatch adds sponsor spend after reconciling the payer and fee. [Receipt and fee model](API_REFERENCE.md#request-status-and-fee-evidence)

## 5. Resume polling or inspect confirmation and settlement

Copy the returned `requestId` to `SPONSOROS_REQUEST_ID`. Use the request UUID for SDK status methods and the transaction hash for the explorer. Save this as `status.mjs`.

```js
import { sponsor, required } from "./client.mjs";

const id = required("SPONSOROS_REQUEST_ID");
const result = process.argv.includes("--wait")
  ? await sponsor.waitForConfirmation(id, { timeoutMs: 90_000, intervalMs: 2_000 })
  : await sponsor.getTransaction(id);

console.log(JSON.stringify(result, null, 2));
```

```sh
node --env-file=.env status.mjs
node --env-file=.env status.mjs --wait
```

Use `getTransaction(id)` again to retrieve fee evidence if the terminal result arrived before settlement. Compare the native receipt, actual payer and fee evidence with the SponsorWatch entry. If you are verifying independent Account A/B/C campaign boundaries, use the owned sponsor and reference app procedures in the submission guide. [Atlantic submission evidence](SUBMISSION_PROOF.md)

Use the raw HTTP request endpoint with `?refresh=false` for an evidence consumer that reads the stored snapshot. The default SDK status methods allow the host to check Atlantic and recover pending delivery of the original signed envelope. [HTTP status route](API_REFERENCE.md#request-status-and-fee-evidence)

## SDK reference

| API | Input and result | What to handle |
| --- | --- | --- |
| `new SponsorOS(options)` | Requires `baseUrl`, `projectId`, `apiKey` and `network: "pharos-atlantic"`. Optional `sponsorAddress`, `requestTimeoutMs` and a Fetch-compatible `fetch` implementation. Returns a configured client synchronously. | Check `INVALID_CONFIGURATION` for the URL, network, key syntax, payer address or HTTP deadline. A malformed project ID throws `INVALID_ARGUMENT`. The credential and project lookup happen when you call a project method. |
| `createLocalSigner(privateKey)` | A 32-byte `0x` hex private key. Returns `{ address, signDigest }`. `signDigest(digest)` asynchronously returns a 65-byte `0x` signature. | `INVALID_SIGNER` means the key has an invalid representation or is outside the signing range. Wallet or signer failures during submission surface through `SIGNING_FAILED`, `INVALID_SIGNATURE` or the signer's own `SponsorOSError`. |
| `getReadiness()` → `Readiness` | Returns `network`, `chainId`, `operatorAvailable`, `live` and `blockers`. The public readiness call omits the project key. | Treat `live: false` as a valid response and display `blockers`. Use `getProject()` for project-level provisioning. |
| `getProject()` → `Project` | Returns the configured project's `id`, `name`, `description`, `dappUrl`, `archived`, `paused`, `liveSponsorship`, `activeVersion`, `createdAt` and any pending publication fields. | `INVALID_CREDENTIALS` or `PROJECT_NOT_FOUND` usually means the key is revoked or belongs to another project. `pendingPolicyVersion` and `publicationRequestedAt` reflect the queued request. |
| `listPolicies()` → `PolicyVersion[]` | Returns versions newest first. Each entry includes `version`, `policy`, `createdAt`, `activationHash` and optional `submissionHash`. A new project can return `[]`. | `submissionHash` identifies a write awaiting confirmation. An `activationHash` identifies a published version. Match `getProject().activeVersion` to find the version that currently governs sponsorship. |
| `previewPolicy(version, input)` → `PolicyPreview` | Accepts a saved positive integer version and `EligibilityInput`. Returns `{ mode: "draft", version, eligibility: { eligible, code, message, evidence? } }`. | Handle `eligible: false` as a policy decision. A missing saved version returns `POLICY_NOT_FOUND`. Invalid version or transaction input returns `INVALID_ARGUMENT`. |
| `checkEligibility(input)` → `Eligibility` | Accepts `{ account: { address }, transaction }`. Returns `{ eligible, code, message, evidence? }` for the current published policy, including live provider checks when available. | Read the result's code even on HTTP 200. Missing active policy, paused sponsorship, allowlist restrictions, pool funding, gas and sender activation can all yield `eligible: false`. Temporary RPC failures can throw. |
| `getQuota(wallet?)` → `Quota` | Optional public wallet address. Returns `{ source, paused, limits, used?, remaining?, window?, message? }`. `source` is `onchain` or `unavailable`. | Pass a wallet address for the wallet-specific view. Keep wei amounts and returned decimal counters as strings or use `BigInt` for arithmetic. `remaining` and `used` can be absent. |
| `sponsor(input)` → `SponsorshipRequest` | Accepts `{ account: { address, signDigest }, transaction, idempotencyKey? }`. Prepares a reservation, checks the exact signing envelope, signs and submits or recovers the same request. | An application should supply a stable key even though the SDK can generate one. Handle `SponsorOSError` and inspect the returned request status. A signature attachment can return a rejected request. |
| `getTransaction(requestId)` → `SponsorshipRequest` | Looks up the request UUID using the project key. Returns `id`, `status`, and available transaction metadata, receipt, explorer URL and fee evidence. | A missing request returns `REQUEST_NOT_FOUND`. Record status and fee settlement can arrive at different times. |
| `waitForConfirmation(requestId, options?)` → `SponsorshipRequest` | Polls request status. `timeoutMs` defaults to `90000` and `intervalMs` to `2000`. Both are positive integer milliseconds. Returns the first terminal `confirmed`, `reverted`, `rejected` or `failed` result. | For `CONFIRMATION_TIMEOUT`, retain the same UUID and resume polling. A terminal result can precede fee settlement. HTTP request deadlines apply to headers and body and are clamped to the remaining polling time. |

`TransactionRequest` contains a nonzero `to` address, `data` starting with the four-byte function selector, and optional decimal-string `value`, `gasLimit`, `maxFeePerGas` and `maxPriorityFeePerGas`. `value` defaults to `"0"`, and the sponsor's policy rejects a nonzero value. Omit optional gas terms to let the host estimate and enforce the published policy. An explicit gas limit starts at `21000`. The priority fee must fit the max fee when both are supplied.

### Error handling and retries

`SponsorOSError` is exported for `instanceof` checks. Read `error.code`, `error.message`, `error.status` when an HTTP status is available, and optional `error.details`. Write failures after key allocation preserve `details.idempotencyKey` and, when known, `details.requestId`. Service-specific details live in the same object, or in `details.responseDetails` when the upstream details were an array or scalar. Handle by code and display the message to the operator. [Full error and decision reference](API_REFERENCE.md#error-and-decision-codes)

| Situation | What to do |
| --- | --- |
| `REQUEST_TIMEOUT`, `NETWORK_ERROR`, `WORK_IN_PROGRESS`, `RESERVATION_PENDING` | `sponsor` retries a transient prepare once with the same key. If it still fails, query the known request UUID or retry the original intent and key. |
| `BROADCAST_UNCERTAIN` during attachment | The SDK reads the existing request. A still-prepared request gets one more signature submission. Resume polling with the existing UUID. |
| `PREPARATION_PENDING` | Retry `sponsor` with the same transaction and key after allowing time for reservation confirmation. |
| `SIGNING_FAILED`, `INVALID_SIGNATURE`, `UNEXPECTED_ENVELOPE` | Inspect the signer or expected transaction and payer. A refusal or invalid signature can occur after quota has been reserved. Resume only after resolving the signer or envelope issue, using the original key for the original intent. |
| `RATE_LIMITED` | Wait the `details.retryAfter` seconds before resuming. The SDK surfaces the limit to the caller. |
| `IDEMPOTENCY_CONFLICT` | Use the original intent with that key. Create a new key for a different authorized intent. |
| `RESERVATION_EXPIRED` | Check the prior request and its receipt. If the host reports an expired reservation for an unexecuted action, review current eligibility before preparing it with a new key. |
| `APP_REVERT` or `RPC_REJECTED` | Investigate the account, call and fee terms. A preflight revert is an estimate failure. A confirmed application revert can consume reserved quota and settle a fee. |
| `CONFIRMATION_TIMEOUT` | Keep the request UUID and query current status. The timeout describes this polling attempt. |

### Verification scope

The repository exercises the packaged SDK from a separate Node project and covers envelope validation, retries and concurrent same-key reservations through the Mongo-backed service and a local chain adapter. For independent real receipts and A/B/C proofs, use the deployment evidence. A draft decision, an unsigned prepare response, and a local test receipt each belong to their own evidence source. [SDK tests](packages/pharos/test/) · [Test report](TEST_REPORT.md) · [Atlantic evidence](SUBMISSION_PROOF.md)

To run the shorter standalone example, copy [examples/standalone](examples/standalone/) outside the workspace, install the tarball there and load the same environment. Run `npm run example -- --check-install` to verify import, `npm run example -- --check-service` to read project quota, or `npm run example` for an eligible and provisioned Atlantic call.
