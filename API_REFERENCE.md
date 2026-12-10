# SponsorOS HTTP API

The production origin is `https://sponsoros-lime.vercel.app`. Append `/api/v1` to use the paths below. Requests and responses are JSON unless a route returns HTTP 204 or has a bodyless action. JSON requests need `Content-Type: application/json`. Responses have `Cache-Control: no-store`. [SDK setup and examples](SDK_DOCUMENTATION.md)

## Authentication

| Access | Credential | Scope |
| --- | --- | --- |
| Public | None | Health, readiness, account creation, sign-in and session lookup. |
| Project key | `Authorization: Bearer <project-api-key>` | The project bound to the key. Use it for project reads, policy preview, eligibility, quota and sponsorship requests. |
| Owner session | `sponsoros_session` cookie | Projects belonging to the signed-in account. Mutating requests authenticated with a cookie require `Origin` to match the SponsorOS site origin. |
| Scheduled jobs | Server-side `Authorization: Bearer <CRON_SECRET>` | Operator deployment jobs for request evidence and queued policy publication. |

Create an account or sign in with `{ "email": "you@example.com", "password": "your password" }`. Email is trimmed and normalized to lowercase. Signup requires a password of 12–128 characters. Successful signup and login return HTTP 201, `{ "role": "operator", "account": { "id": "<account UUID>", "email": "you@example.com" } }` and an HttpOnly session cookie. The cookie is `SameSite=Lax` and `Secure` on HTTPS. Sign-out clears the session and returns 204.

Project API key creation returns `{ key, secret }` once. `key` contains `id`, `name`, `prefix`, `createdAt` and `revokedAt`. Subsequent lists expose metadata. The server stores a digest of the key and compares project ownership on every project-scoped operation. An `Authorization` header takes precedence over a session cookie. [Access model](SECURITY.md)

## Routes

`{id}` is the project UUID. `{requestId}` is the sponsorship request UUID. `{version}` is a positive integer saved policy version. JSON below uses short object notation to show fields.

| Method and path | Access | Success |
| --- | --- | --- |
| GET `/health` | Public | `200 { status: "ok" }` after a database ping. |
| GET `/readiness` | Public | `200 { network, chainId, policyPublication, live, operatorAvailable, blockers }`. Older deployments may omit `policyPublication`. |
| POST `/accounts` | Public, same origin | `201` account profile and `Set-Cookie`. |
| GET `/session` | Public, optional credential | `200 { role: "anonymous" }`, `{ role: "api" }` or the signed-in account profile. |
| POST `/sessions` | Public, same origin | `201` account profile and `Set-Cookie`. |
| DELETE `/sessions` | Same origin | `204` and a session-clearing cookie. |
| GET `/projects` | Owner session or project key | `200 { projects: Project[] }`. A project key sees its own project. |
| POST `/projects` | Owner session | Provide `name` and optional `description` and `dappUrl`. Returns `201 { project }`. |
| GET `/projects/{id}` | Owner session or project key | `200 { project }`. |
| PATCH `/projects/{id}` | Owner session | Update `name`, `description`, `dappUrl` or `archived`. Returns `200 { project }`. |
| GET `/projects/{id}/policies` | Owner session or project key | `200 { policies: PolicyVersion[] }`, newest first. |
| POST `/projects/{id}/policies/validate` | Owner session | Validate `{ policy }`. Returns `200 { valid: true, policy }` or field-level errors. |
| POST `/projects/{id}/policies` | Owner session | Save `{ policy }` as an immutable version. Returns `201 { version: PolicyVersion }`. |
| POST `/projects/{id}/policies/{version}/preview` | Owner session or project key | Evaluate `{ transaction }` against the saved version. Returns `200 { mode: "draft", version, eligibility }`. |
| POST `/projects/{id}/policies/{version}/publish` | Owner session | Request publication or recheck the same request. Returns `202 { state: "queued", project }` or `200 { state: "active", project }`. |
| DELETE `/projects/{id}/policies/{version}/publish` | Owner session | Cancel a matching queued request before submission. Returns `200 { project }`. |
| POST `/projects/{id}/policies/{version}/activate` | Owner session | Verify the configured contract, owner and this project's confirmed positive QuotaGuard allocation, then submit the exact saved version. Returns `200 { project }` after verified confirmation. |
| POST `/projects/{id}/pause` | Owner session | Provide `{ paused: boolean }`. Returns `200 { project }` after changing the pause state. |
| GET `/projects/{id}/keys` | Owner session | `200 { keys }` with key metadata. |
| POST `/projects/{id}/keys` | Owner session | Provide `{ name }`. Returns `201 { key, secret }`. |
| DELETE `/projects/{id}/keys/{keyId}` | Owner session | Revoke a key. Returns `204`, including when revoking the same key again. |
| POST `/projects/{id}/eligibility` | Owner session or project key | Check `{ transaction }` against the active policy and live sponsorship. Returns `200 Eligibility`. |
| GET `/projects/{id}/quotas?wallet=<address>` | Owner session or project key | `200 Quota`. The wallet query parameter is optional. |
| POST `/projects/{id}/requests` | Owner session or project key | With `Idempotency-Key` and `{ transaction }`, returns `201 { request, transaction, senderDigest }`. The response's `transaction` is a native envelope when prepared. |
| POST `/projects/{id}/requests/{requestId}/signature` | Owner session or project key | Attach `{ signature: { r, s, yParity } }`. Returns `202 { request }` with its actual state. |
| GET `/projects/{id}/requests/{requestId}` | Owner session or project key | `200 { request }`. Default reads may refresh Atlantic state or recover delivery of the already signed envelope. Set `?refresh=false` for the stored record alone. |
| GET `/activity` | Owner session | `200 { requests, totals, byProject, byWallet, cursor }`. |
| GET `/projects/{id}/audit` | Owner session | `200 { events }` with project audit records. |
| GET `/publish-policies` | Scheduled job | Process eligible queued publication and return `200 { status: "ok", live }`. |
| POST `/publish-policies` | Managed operations key and project key | Queue the specified project and version using `{ projectId, version }`. Returns `202 { state: "queued", project }` or `200 { state: "active", project }` for an already confirmed version. This route records the request. The scheduled worker handles publication. |
| GET `/reconcile` | Scheduled job | Refresh pending requests and return `200 { status: "ok", live }`. |

`readiness.policyPublication` indicates that the deployment has a configured Atlantic policy publisher. The owner route checks each project's allocation and publication outcome. `readiness.live` indicates that the native `0x53` runtime is configured, including the deployment's activation and Registry bindings and settlement settings. Native execution also requires an activated sender, a funded sponsor vault and an eligible call under the confirmed policy. `operatorAvailable` describes the availability of the account service configuration. Use `/health` to check the database connection. [Route implementation](packages/service/src/service.ts) · [Readiness fallback](packages/service/src/runtime.ts)

## Projects and policy publication

`Project` includes `id`, `name`, `description`, `dappUrl`, `archived`, `paused`, `liveSponsorship`, `activeVersion`, `pendingPolicyVersion`, `publicationRequestedAt` and `createdAt`. Projects authorized for the managed sponsor have `liveSponsorship: true`. Native execution also depends on the deployment's `live` flag and current eligibility. Archiving pauses sponsorship and retains historical reads. Restoring an archived project preserves its pause state until resumed.

`PolicyVersion` includes `version`, `createdAt`, `policy`, `submissionHash` and `activationHash`. `submissionHash` identifies the submitted policy write while confirmation is pending. `activationHash` identifies the confirmed publication. An unpublished version has a `null` activation hash.

A `Policy` contains the following fields.

| Fields | Constraints |
| --- | --- |
| `enabled`, `allowAnyWallet` | Booleans. With `allowAnyWallet: false`, supply at least one wallet. |
| `wallets` | At most 150 distinct nonzero EVM addresses. |
| `calls` | 1–100 distinct `{ target, selector }` pairs. `target` is a nonzero EVM address and `selector` is four hex bytes. |
| `walletDailyLimit`, `walletWeeklyLimit`, `projectDailyLimit`, `projectWeeklyLimit` | Integers from `1` through `1000000000`. Each weekly limit covers its daily limit. |
| `dailyBudgetWei`, `weeklyBudgetWei` | Positive unsigned decimal strings for wei. The weekly budget covers the daily budget. |
| `maxGas`, `maxFeePerGasWei` | Unsigned decimal strings fitting uint64. Minimum gas is `21000`. Minimum max fee is `1` wei. |

The workspace validates and saves with `POST .../policies` and publishes the returned version with `POST .../activate`. If the provider or project funding check fails, the saved version remains a draft. After submission the service stores `submissionHash`. A confirmation timeout returns `PUBLICATION_PENDING`, and retrying the same version checks that transaction. `POST .../publish` remains available for callers explicitly requesting queued publication. Only a successful confirmed transaction whose call matches the saved version updates `activeVersion`. [Policy schema](packages/service/src/policy.ts) · [Publication state](packages/service/src/projects.ts) · [Atlantic publication](packages/service/src/atlantic.ts)

## Preview, eligibility and quota

All transaction inputs use `{ transaction: { sender, to, data, value?, gasLimit?, maxFeePerGas?, maxPriorityFeePerGas? } }`. `sender` and `to` are 20-byte nonzero addresses. `data` is even-length hex starting with the four-byte selector and holds at most 16,384 total bytes. Optional values and gas amounts are unsigned decimal strings. `value` defaults to `"0"`. `gasLimit` has a minimum of `21000`, `maxFeePerGas` is positive if supplied, and `maxPriorityFeePerGas` cannot exceed it when both are present. Addresses and calldata are normalized to lowercase.

`Eligibility` includes `eligible: boolean`, `code`, `message` and optional `evidence`. Both `eligible: true` and `eligible: false` are valid HTTP 200 decisions. A draft preview evaluates saved rules without checking the sender's activation, current gas estimate or on-chain counters. Live eligibility adds those checks and can report `evidence.exposureWei` from the on-chain sponsor preview. Exposure is a maximum fee amount. Settlement reports actual charged fees separately.

`Quota` contains `source`, `paused`, `limits`, optional `used`, `remaining`, `window` and `message`. `limits`, when present, contains `walletDaily`, `walletWeekly`, `projectDaily`, `projectWeekly`, `dailyBudgetWei`, `weeklyBudgetWei`, `maxGas` and `maxFeePerGasWei`. `source: "onchain"` signals a read from QuotaGuard for an approved project with a published policy. This read needs the publication adapter and can succeed while native execution readiness is false. With `source: "unavailable"`, `limits` can be `null`. On-chain used and remaining counters reflect reserved quotas or wei, with wallet totals tied to the requested address. [Eligibility and quota](packages/service/src/requests.ts) · [On-chain decisions](packages/service/src/guard-abi.ts)

## Native requests

Set `Idempotency-Key` to a stable value of 8–128 characters drawn from `A–Z`, `a–z`, `0–9`, `.`, `_`, `:`, and `-`. The service scopes it to the project. Reusing it with the same transaction reads or resumes the request. Reusing it for a different transaction returns `409 IDEMPOTENCY_CONFLICT`.

Recorded admission denials such as `NO_ACTIVE_POLICY` have status `rejected`. The error response includes `details.requestId` for lookup. The record can appear in SponsorWatch before the first policy publishes. Its chain hash, receipt and fee fields are null. A retry with the same intent and idempotency key returns the same record during its retention window. Unprovisioned projects retain these records for 14 days. New admission records reach `429 RATE_LIMITED` after 100 per project or 300 across the host per day. Draft previews evaluate saved rules separately.

1. `POST /requests` evaluates the call and attempts an on-chain reservation for a provisioned project. The response contains the request, prepared native transaction and `senderDigest` when ready. The prepared envelope includes `chainId`, `nonce`, gas and fee terms, `to`, `data`, `value`, `payer`, `payerData` and an optional access list. The native transaction type is `0x53`.
2. The sender signs the verified `senderDigest` with unprefixed native signing. Pass `r` and `s` as 32-byte `0x` hex and `yParity` as numeric `0` or `1` to the signature endpoint for that request UUID.
3. The host verifies sender recovery and the reservation. It persists the assembled transaction and hash before broadcast. If the submission outcome is ambiguous, recover the existing request by UUID or by resuming the original idempotency key and original intent.

Use SponsorKit for the digest and envelope checks. [SDK signing](SDK_DOCUMENTATION.md#4-sign-and-submit-a-native-transaction) · [Native encoding research](TECHNICAL_RESEARCH.md#native-signing-and-receipt-evidence)

## Request status and fee evidence

The `request` contains `id`, `projectId`, `transaction`, `status`, `code`, `message`, `hash`, `explorerUrl`, `receipt`, `feePayer`, `feeWei`, `settlement`, `reservationHash`, `createdAt`, `updatedAt`, `submittedAt` and `confirmedAt`. Chain-dependent fields can be `null`. A `reservationHash` identifies the reservation transaction. The sponsored call's `hash` identifies the native transaction. The request UUID is used for API lookup.

| Status | Meaning |
| --- | --- |
| `preparing` | The request exists and the reservation is incomplete or being recovered. |
| `prepared` | The native envelope is ready for the original sender's signature. |
| `submission_pending` | The signed envelope and hash are recorded and delivery is pending or ambiguous. |
| `submitted` | The service has sent or observed the transaction and is waiting for a canonical receipt. |
| `confirmed` | The native receipt confirms the application call succeeded. |
| `reverted` | A canonical native receipt records failed inclusion. Use receipt payer and settlement evidence to determine which party paid. An approved sponsorship can still use quota and settle a fee. |
| `rejected` | A policy, sponsor or provider rejected the request. A sender-paid included rejection can carry a receipt and `INCLUDED_REJECTION`. |
| `failed` | The request ended without successful sponsored execution. Inspect `code`, `message` and evidence. |

Status checks verify native transaction type, transaction hash, canonical block inclusion and a three-block confirmation window. The SDK polling method stops when it sees a terminal status. A canonical receipt can arrive before fee proof.

`feeWei` is a decimal string when attributed settlement is available. `settlement.kind` can be `isolated-sender-balance` or `isolated-sponsor-settlement` with the matched transaction hash, balance snapshots and applicable charging `basis`. Multi-transaction blocks without verified per-payer evidence can leave fee fields unresolved. SponsorWatch includes only settlement-backed charges paid by the native sponsor in `settledSpendWei`. Direct sender payments and unresolved receipts retain distinct fee evidence. [Settlement implementation](packages/service/src/settlement.ts) · [SponsorWatch totals](packages/service/src/activity.ts)

Use `?refresh=false` to inspect the stored request and evidence without asking the server to contact Atlantic or recover broadcast delivery. The normal `GET` and SDK `getTransaction()` use refresh when the request is eligible for another chain observation. [Status route](packages/service/src/service.ts)

### Activity filters

`GET /activity` accepts optional `project`, `wallet`, `contract`, `status`, `from`, `to` and `cursor`. Dates use ISO values. A date-only `to` includes that UTC day. Each page contains up to 30 requests, newest first. Supply the returned opaque `cursor` to continue the same filter. `null` means the last page.

`totals` covers the matched records and includes `requests`, `successful`, `failed`, `rejected`, `settledSpendWei`, `unresolvedSpend` and nullable `avgConfirmationMs`. `byProject` groups by project and `byWallet` by original sender. Each group includes a request count and decimal-string settled sponsor spend. [Activity query](packages/service/src/activity.ts)

## Error and decision codes

HTTP failures use `{ "error": { "code": "...", "message": "...", "details": ... } }`. `details` is optional. A 401 response advertises Bearer authentication. `VALIDATION_ERROR` can include `details: [{ path, message }]`. `RATE_LIMITED` can include `details.retryAfter` in seconds. Policy decisions and request states can carry a `code` and a human-readable `message` on a successful HTTP response. [Error serialization](packages/service/src/http.ts)

### General HTTP errors

| Status | Code | Action |
| --- | --- | --- |
| 400 | `INVALID_JSON`, `VALIDATION_ERROR`, `INVALID_CURSOR` | Correct the body, request fields or saved page cursor. |
| 401 | `AUTHENTICATION_REQUIRED`, `INVALID_CREDENTIALS` | Supply the correct credential. Sign in again for private pages or replace a revoked project key. |
| 403 | `INVALID_ORIGIN`, `SESSION_REQUIRED`, `OPERATOR_REQUIRED`, `PROJECT_KEY_REQUIRED` | Send same-origin session writes. Use an owner session for account management and a delegated project key for managed publication submission. |
| 404 | `ROUTE_NOT_FOUND`, `PROJECT_NOT_FOUND`, `POLICY_NOT_FOUND`, `KEY_NOT_FOUND`, `REQUEST_NOT_FOUND` | Check the route and the ID's association with the authenticated project or owner. |
| 409 | `ACCOUNT_EXISTS` | Sign in with the existing normalized email. |
| 413 / 415 | `BODY_TOO_LARGE`, `UNSUPPORTED_CONTENT_TYPE` | Keep JSON requests within 65,536 bytes and set `Content-Type: application/json`. |
| 429 | `RATE_LIMITED` | Wait the `retryAfter` interval and keep the original key for a pending sponsorship action. |
| 500 | `INTERNAL_ERROR` | Inspect service logs when you operate the deployment. Use the original request or idempotency key before repeating a write. |
| 503 | `DATABASE_UNAVAILABLE`, `WORK_IN_PROGRESS` | Check service health or allow concurrent work to finish. Use the original identifiers for a retry. |

### Preview and eligibility decisions

The table gives the meaning of each code. Preview and live eligibility return HTTP 200 decisions. A typed denial in transaction preparation normally returns 422. `NO_ACTIVE_POLICY` and a locally paused or archived project can return 409. Infrastructure faults can return 503.

| Code | Meaning and next action |
| --- | --- |
| `ELIGIBLE` | The input satisfies the evaluated rules or the live sponsor currently permits a reservation. |
| `POLICY_DISABLED`, `NO_ACTIVE_POLICY`, `UNKNOWN_POLICY`, `POLICY_VERSION_MISMATCH` | Enable and publish the required version. Refresh if the on-chain version changed. |
| `PROJECT_ARCHIVED`, `PROJECT_PAUSED`, `GLOBAL_PAUSED` | The project or sponsor is closed to new sponsored execution. Check workspace state. |
| `INELIGIBLE_WALLET`, `UNSUPPORTED_CONTRACT`, `UNSUPPORTED_FUNCTION`, `NONZERO_VALUE` | The sender or call does not satisfy the published rules. Compare the exact sender, target, selector and value. |
| `GAS_CAP`, `GAS_TOO_LOW`, `FEE_CAP` | Gas or fee terms fail the policy cap or the estimate. Recheck with valid terms or leave optional terms unset for estimation. |
| `WALLET_QUOTA`, `PROJECT_QUOTA`, `PROJECT_BUDGET`, `GLOBAL_BUDGET` | The applicable count or maximum fee exposure exceeds the limit. Read QuotaGuard for the remaining allowance. |
| `ACTIVATION_REQUIRED`, `POOL_UNAVAILABLE`, `LIVE_UNAVAILABLE` | The sender needs activation or the deployment or payer needs provisioning and funding. Check project readiness. |
| `APP_REVERT` | The application simulation failed for the original sender. Validate the call before reserving quota. |
| `QUOTE_EXPIRED`, `NONCE_RESERVED` | A quota window is closing or that sender already has an unexpired reservation for the nonce. Wait or resume the saved request. |
| `WRONG_CHAIN`, `SIMULATION_UNAVAILABLE`, `LIVE_RPC_UNAVAILABLE`, `ACTIVATION_ABI_MISMATCH`, `VAULT_ABI_MISMATCH`, `INVALID_SPONSOR_REPLY` | The Atlantic endpoint, verified ABI or sponsor response could not establish eligibility. Check deployment configuration. |

### Publication, reservation and delivery

| Code | Result and next action |
| --- | --- |
| `POLICY_VERSION_ORDER`, `PUBLICATION_VERSION_ORDER`, `PUBLICATION_VERSION_CHANGED` | A newer version is active or queued, or the pending version changed before cancellation. Refresh the project. |
| `PUBLICATION_IN_PROGRESS`, `PUBLICATION_PENDING` | A submitted policy write is awaiting confirmation. Recheck the existing version. The queue can return HTTP 202. |
| `PROJECT_FUNDING_REQUIRED`, `PROJECT_FUNDING_CHANGED` | A confirmed allocation is missing or its operator grant changed during publication. The request can remain queued while the managed sponsor is checked. |
| `SPONSOR_OPERATOR_MISMATCH`, `SPONSOR_INTERFACE_MISMATCH` | The configured signer is not the contract owner or the contract cannot verify the eight-field payer interface. Check the deployed QuotaGuard and the deployment's operator configuration. |
| `POLICY_SUPERSEDED`, `PUBLICATION_MISMATCH`, `PUBLICATION_EVIDENCE_UNAVAILABLE`, `SPONSOR_WRITE_REVERTED` | The chain could not confirm this policy or reservation write as expected. Inspect the version, transaction and evidence before changing it. |
| `IDEMPOTENCY_CONFLICT`, `RESERVATION_CONFLICT` | The existing request or reservation contains different terms. Use the original intent for the original key. |
| `REQUEST_UNAVAILABLE`, `RESERVATION_PENDING` | Persistence or chain confirmation is incomplete. Retry the original request with the same key. |
| `RESERVATION_EXPIRED`, `RESERVATION_UNAVAILABLE` | The reservation is expired, paused or superseded. Inspect the recorded request before preparing a new action. |
| `REQUEST_NOT_PREPARED`, `SIGNER_MISMATCH`, `INVALID_ENVELOPE` | Preparation, sender recovery or the native envelope check failed. Use the exact prepared intent, signer and signature. |
| `BROADCAST_UNCERTAIN` | The network may already have the signed transaction. Read the existing UUID and hash. |
| `RPC_REJECTED`, `INCLUDED_REJECTION`, `REJECTED` | Read request state and available receipt to determine rejection and fee attribution. |
| `RECEIPT_MISMATCH` | The provider returned inconsistent evidence. The service keeps the existing record while waiting for a valid observation. |

### SDK client errors

| Code | Meaning |
| --- | --- |
| `INVALID_CONFIGURATION`, `INVALID_ARGUMENT`, `INVALID_SIGNER` | Client configuration, input or private key failed SDK validation. |
| `SIGNING_FAILED`, `INVALID_SIGNATURE`, `UNEXPECTED_ENVELOPE` | Sender signing failed or the prepared terms or recovered signature differ from the request. |
| `INVALID_RESPONSE`, `REQUEST_FAILED` | The host returned an unexpected response or an error without a structured code. An HTTP status is preserved when available. |
| `NETWORK_ERROR`, `REQUEST_TIMEOUT` | The transport or response body failed or exceeded the per-exchange deadline. |
| `PREPARATION_PENDING` | The API returned an existing `preparing` request. Retry with its idempotency key. |
| `CONFIRMATION_TIMEOUT` | Polling ended before observing a terminal state. Continue with the same UUID. |

The SDK automatically repeats one transient prepare with the original key. On a transient signature submission failure, it checks the stored request and resends the same signature if the request is still `prepared`. Eligible recovery cases include SDK network or timeout errors, `WORK_IN_PROGRESS`, `RESERVATION_PENDING`, `BROADCAST_UNCERTAIN`, `LIVE_RPC_UNAVAILABLE`, HTTP 502 or 504, and an unstructured HTTP 503. Reuse the original caller key after uncertain delivery. [SDK behavior](packages/pharos/src/index.ts) · [Transport classification](packages/pharos/src/transport.ts) · [Chain diagnostics](packages/service/src/atlantic.ts)
