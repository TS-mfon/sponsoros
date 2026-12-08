# SponsorKit SDK

The workspace publishes a local `@sponsoros/pharos` package with independent JavaScript and TypeScript declarations. Node 22 or newer can run the packed SDK.

```sh
npm ci
npm run sdk:pack
npm install /absolute/path/to/sponsoros/sponsoros-pharos-0.1.0.tgz
```

## Send an eligible transaction

```js
import { SponsorOS, createLocalSigner } from "@sponsoros/pharos";

const sponsor = new SponsorOS({
  baseUrl: process.env.SPONSOROS_BASE_URL,
  projectId: process.env.SPONSOROS_PROJECT_ID,
  apiKey: process.env.SPONSOROS_API_KEY,
  network: "pharos-atlantic",
  sponsorAddress: process.env.SPONSOROS_SPONSOR_ADDRESS,
});

const account = createLocalSigner(process.env.ATLANTIC_SENDER_PRIVATE_KEY);
const transaction = {
  to: process.env.SPONSOROS_REFERENCE_APP,
  data: process.env.SPONSOROS_CALLDATA,
  value: "0",
};

const quote = await sponsor.checkEligibility({ account, transaction });
if (!quote.eligible) throw new Error(quote.code + " " + quote.message);
const request = await sponsor.sponsor({
  account,
  transaction,
  idempotencyKey: process.env.SPONSOROS_IDEMPOTENCY_KEY,
});
const result = await sponsor.waitForConfirmation(request.id);
console.log(result.status, result.hash, result.feeWei);
```

Keep the API key and local signer in your server process. To use your own signer, provide its `address` and a `signDigest(hex)` method that returns a 65-byte signature over the exact verified digest. The SDK checks the prepared call, chain ID, signed terms, and optional pinned sponsor address. Wallets that only support prefixed message signing require a compatible native signing adapter.

- `checkEligibility(input)` returns the current decision. Preparation checks again and makes an on-chain reservation.
- `sponsor(input)` prepares, signs and submits. Persist the idempotency key with the original intent to retry a timed-out call.
- `getTransaction(id)` and `waitForConfirmation(id)` return request status and available evidence.
- `getQuota(wallet?)` returns the project's configured limits and authoritative allowance when available.
- `SponsorOSError` exposes `code`, `message` and an HTTP `status` when available.

## Standalone example

Copy `examples/standalone` outside the workspace, install the SDK tarball there, and set the example variables above in a local `.env`. Run `npm run example`. Use `-- --check-install` to check the package import or `-- --check-service` to read a project quota from an existing service without a wallet key. The normal run requires active Atlantic provisioning.
