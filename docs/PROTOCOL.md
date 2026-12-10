# SponsorOS sponsorship protocol

SponsorOS provides developer tooling for Pharos Atlantic Testnet, chain ID `688689`. The campaign uses `0x53` sponsored transactions and the eight-field `willPay` interface. The implementation uses a contract payer with explicit quota reservations and preserves the sender's execution identity. [Campaign rules](https://daffy-helicona-72b.notion.site/Build-Gasless-on-Pharos-Developer-Challenge-42be6346f1e880538bc4d1da4389ca72) · [Atlantic network](https://docs.pharos.xyz/getting-started/network/atlantic-testnet.md)

## Native `0x53` encoding

The Pharos proposal defines an EIP-2718 typed envelope with 14 RLP fields. SponsorKit's codec reproduces its published test vector and two confirmed historical Atlantic transactions. [Pharos sponsored-transaction proposal](https://github.com/PharosNetwork/pharos-proposal/blob/64682a4369f17d061ebabb3bc8e3eddc4a39bb46/proposals/sponsored_transaction.md#transaction-payload) · [Historical fixtures](../packages/pharos-wire/test/native.test.mjs)

```text
unsigned = [
  chainId, nonce, maxPriorityFeePerGas, maxFeePerGas, gasLimit,
  to, value, data, accessList, payer, payerData
]

senderDigest = keccak256(0x53 || RLP(unsigned))
raw          = 0x53 || RLP(unsigned + [yParity, r, s])
hash         = keccak256(raw)
```

The type byte is part of the signing preimage. `chainId`, `nonce`, gas and fee integers use the unsigned 64-bit domain in the proposal, and `value` uses 256 bits. The codec accepts a safe JavaScript integer for `chainId` and decimal strings for other integers. It normalizes address and byte fields and enforces the ECDSA parity and low-`s` rules. The sender is recovered from the signature. The signature commits to the full call, fee terms, payer and payer data. [Sender authorization](https://github.com/PharosNetwork/pharos-proposal/blob/64682a4369f17d061ebabb3bc8e3eddc4a39bb46/proposals/sponsored_transaction.md#sender-authorization) · [Codec](../packages/pharos-wire/src/index.ts)

Pharos chooses payer authorization based on the payer account's code. The proposal supports an EOA payer signature and a contract payer authorization call. SponsorOS uses contract authorization. `payer` is the configured QuotaGuard contract and `payerData` is the 32-byte reservation identifier. The API prepares a single existing-contract call with zero value and an empty access list. [Pharos payer authorization](https://github.com/PharosNetwork/pharos-proposal/blob/64682a4369f17d061ebabb3bc8e3eddc4a39bb46/proposals/sponsored_transaction.md#payer-authorization) · [Atlantic adapter](../packages/service/src/atlantic.ts)

## Contract payer interface

`willPay((uint256,address,uint64,uint64,uint256,uint256,(address,uint256,bytes)[],bytes))` has selector `0x1e0cf379`. The pinned proposal derives the context from the signed envelope and calls the payer with the recovered EOA as caller. The target application receives the same original sender. [Contract payer specification](https://github.com/PharosNetwork/pharos-proposal/blob/64682a4369f17d061ebabb3bc8e3eddc4a39bb46/proposals/sponsored_transaction.md#contract-payer-authorization) · [Interface definition](../contracts/src/ISponsor.sol)

| Field | Solidity type | Meaning |
| --- | --- | --- |
| `chainId` | `uint256` | Native transaction chain ID. |
| `sender` | `address` | Address recovered from the native transaction signature. |
| `nonce` | `uint64` | Original sender's nonce. |
| `gasLimit` | `uint64` | Gas cap in the signed envelope. |
| `maxFeePerGas` | `uint256` | Maximum total fee per gas in the authorization context. |
| `maxPriorityFeePerGas` | `uint256` | Maximum priority fee in the authorization context. |
| `calls` | `Call[]` | One call containing `to`, `value` and `data` in the proposal. |
| `payerData` | `bytes` | Payer-specific data from the envelope. |

QuotaGuard implements the same selector with a `view` function. It checks the chain ID, `ctx.sender == msg.sender`, an exact 32-byte reservation ID, one call, the current enabled policy, pause state, sender and nonce, target, value, calldata hash and signed gas and fee terms. The contract declares ERC-165 support for the sponsor interface. The pinned draft describes a Registry interface probe on contract-payer deposits and a separate `willPay` call for transaction authorization. The direct `willPay` regression tests call the owned contract and confirm the quota counters stay unchanged. [QuotaGuard source](../contracts/src/QuotaGuard.sol) · [Foundry tests](../contracts/test/QuotaGuard.t.sol)

## Sender activation and Registry funding

The campaign requires each sender address to be activated once and allows assigned pre-activated roles. SponsorOS account signup creates a private application workspace. Native sender activation is checked against a live Pharos contract before the service quotes a transaction. [Campaign instructions](https://daffy-helicona-72b.notion.site/Build-Gasless-on-Pharos-Developer-Challenge-42be6346f1e880538bc4d1da4389ca72) · [Activation check](../packages/service/src/atlantic.ts)

The proposal describes funding from a separate `SponsorRegistry` locked balance. It specifies a minimum water level derived from block limits and the vault gas-price cap, plus a check for pending withdrawals. The native adapter requires deployment-specific read bindings from verified network instructions. It checks the configured minimum, pending withdrawals when exposed, maximum fee bounds and enough locked balance to cover the quoted exposure. [Pharos funding rules](https://github.com/PharosNetwork/pharos-proposal/blob/64682a4369f17d061ebabb3bc8e3eddc4a39bb46/proposals/sponsored_transaction.md#transaction-validity) · [Provisioning schema](../packages/service/src/provisioning.ts) · [Deployment instructions](../DEPLOYMENT.md#atlantic-setup)

The activation target and ABI, deployed Registry address and read bindings, applicable charging basis and safe settlement evidence must come from the authorized Atlantic deployment. Configure them through `SPONSOROS_PROVISIONING`. The public draft and historical receipts establish the encoding and provide observed protocol examples. The hosted release reports the missing live settings via readiness. [Technical research](../TECHNICAL_RESEARCH.md#runtime-bindings-and-settlement) · [Hosted readiness](https://sponsoros-lime.vercel.app/api/v1/readiness)

## Policy publication and quota admission

SponsorFlow saves immutable policy versions. The owner can submit a saved version through `POST .../activate` or record a publication request with `POST .../publish`. The hosted publisher verifies the signer’s ownership of QuotaGuard, its payer interface and a positive project lifetime allocation at a confirmed block. It records the submitted hash, then verifies the successful on-chain call against the exact saved policy before updating the active version. The QuotaGuard owner can publish monotonic versions, set project lifetime limits and global lifetime budget, and change pause state. The contract initializes global daily and weekly limits at deployment. [Project publication](../packages/service/src/projects.ts) · [Atlantic publication](../packages/service/src/atlantic.ts) · [Contract policy and limits](../contracts/src/QuotaGuard.sol)

Policy publication is a regular Atlantic transaction paid by the managed operator. The public readiness response reports `policyPublication` for this capability and `live` for native sponsored execution. The allocation and publication receipts establish QuotaGuard configuration. Gasless execution also needs sender activation, verified Registry and settlement bindings, and sponsor vault funds. [Readiness](https://sponsoros-lime.vercel.app/api/v1/readiness) · [API field definitions](../API_REFERENCE.md#routes)

A draft preview evaluates the saved rules with the real input. Live preflight reads the active policy, the sender's activation, the next pending nonce, Registry state and current fee conditions. It estimates the actual contract call from the original sender. The host requires a gas limit at least `ceil(estimate × 1.20) + authorizationGas`, bounded by the policy. Live preflight then calls the contract's read-only `preview`. Prepare performs the required checks again before reservation. [Policy evaluator](../packages/service/src/policy.ts) · [Live quote and reserve](../packages/service/src/atlantic.ts)

Only the fixed issuer can call `reserve`. The contract checks authorization and all remaining allowances in the same state transition as its writes. A successful reservation stores the project and policy version, sender, nonce, expiry and exact call and gas commitment. On success it increments the wallet and project request counters and reserves the full maximum exposure.

```text
maximumExposureWei = gasLimit × maxFeePerGas
day                = floor(block.timestamp / 1 day)
week               = floor((block.timestamp + 3 days) / 7 days)
```

| Scope | Bounds |
| --- | --- |
| Wallet within project | Daily and Monday-based UTC weekly reservation counts. |
| Project | Daily and weekly counts and exposure ceilings, with a configurable lifetime count. |
| Sponsor | Global daily and weekly exposure ceilings, with a configurable lifetime exposure ceiling. |
| Sender and nonce | One live reservation for a sender and nonce across projects on that sponsor. |
| Timing | At most 300 seconds on the contract and within the current UTC day. The hosted quote chooses up to 240 seconds. |

Competing reservations execute against updated counters in chain order. A denied reservation reverts before updating usage. A successful reservation stays in its accounting windows after expiry, application failure or a change in policy. Publishing a newer version makes old reservations ineligible for `willPay` while preserving the existing window usage. Global or project pause gates both new admission and `willPay` authorization. [QuotaGuard](../contracts/src/QuotaGuard.sol) · [Concurrency and limits tests](../contracts/test/QuotaGuard.t.sol)

## Replay and request lifecycle

| Layer | Binding |
| --- | --- |
| HTTP project scope | The project API key grants access only to its project. A cookie session grants access to its owner's projects. |
| Request identity | MongoDB indexes `(project_id, idempotency_key)` uniquely. Retried intents reuse the stored request while it can be resumed or replayed. Changed terms with the same key return `IDEMPOTENCY_CONFLICT`. |
| Reservation identity | The service hashes a domain-separated request ID into `payerData`. The contract indexes reservation ID and sender plus nonce, with current version and expiry checks. |
| Signature | SponsorKit checks the returned call and recomputes the digest before signing. The service recovers the sender, checks the reservation and persists the exact signed envelope and hash before broadcast. |
| Delivery | Retries consult stored state and resubmit the same bytes when the provider outcome is unclear. The chain's sender nonce is the inclusion boundary. |

The API exposes `preparing`, `prepared`, `submission_pending`, `submitted`, `confirmed`, `reverted`, `rejected` and `failed`. A fresh `prepared` request has a reservation and signing digest. `submission_pending` has a signed envelope and locally computed transaction hash. `submitted` is the provider-seen or submitted state. Poll through the SDK until a terminal state. Use `GET .../requests/{requestId}?refresh=false` to read the persisted snapshot without triggering delivery recovery or a new RPC observation. [Request state machine](../packages/service/src/requests.ts) · [SDK](../SDK_DOCUMENTATION.md) · [HTTP statuses](../API_REFERENCE.md#request-status-and-fee-evidence)

A valid prepare attempt for a project with no active version can create a real admission record before any on-chain work. Its `NO_ACTIVE_POLICY` response includes the request ID. Retrying the same intent and key replays the denial. The service rate-limits these unprovisioned records and expires them after 14 days. [Admission persistence](../packages/service/src/requests.ts)

## Fee attribution and reporting

| Observation | Evidence and quota effect |
| --- | --- |
| Draft preview or live preflight | Decision with an optional maximum-exposure estimate. Neither reserves allowance nor creates a receipt. |
| Admission rejection before reservation | A terminal request decision can be recorded with a code and no receipt or fee. Signer and chain evidence appear only after their respective stages. |
| Reservation approved | The issuer's on-chain reservation commits policy allowances. This maximum exposure is separate from actual gas settlement. |
| Application success after sponsorship | A canonical `0x53` success receipt confirms execution. Fee reporting waits for payer and settlement evidence. |
| Application revert after sponsorship | A canonical failure receipt establishes failed inclusion. The nominal sponsor recorded as receipt payer identifies the sponsored case. The committed quotas remain and the fee requires settlement evidence. |
| Included sender-paid rejection | When a failure receipt indicates the original sender paid instead of the nominal payer, it becomes `INCLUDED_REJECTION`. Sender fee attribution still requires balance or settlement evidence. |
| Failure with unknown receipt payer | The service records `reverted` with unresolved fee fields. The failure receipt alone leaves authorization and payer attribution undetermined. |
| Receipt-free rejection | The host records the rejection it can substantiate. Actual fee remains unresolved or absent according to evidence. |

The proposal specifies `gasUsed × effectiveGasPrice` as the fee obligation and discusses block-level settlement and possible partial charges. The campaign warns that a rejected sponsored transaction may appear on-chain and charge the sender. SponsorOS preserves both receipt outcomes. The operator supplies the verified charging basis for the live runtime and the service checks observed payer and settled amount before reporting spend. [Proposal gas accounting](https://github.com/PharosNetwork/pharos-proposal/blob/64682a4369f17d061ebabb3bc8e3eddc4a39bb46/proposals/sponsored_transaction.md#gas-accounting-state-transition) · [Campaign fee rules](https://daffy-helicona-72b.notion.site/Build-Gasless-on-Pharos-Developer-Challenge-42be6346f1e880538bc4d1da4389ca72)

The settlement reader checks transaction type and hash, receipt hash, canonical block membership and two successor blocks. For an isolated zero-value transaction it can reconcile the complete sender balance or sponsor vault change with the configured fee basis and receipt. It leaves receipt fees unresolved when the required historical state or per-payer isolation is unavailable. SponsorWatch sums only reconciled charges paid by the native sponsor. Read quota usage and confirmed expenditure separately. [Settlement reader](../packages/service/src/settlement.ts) · [SponsorWatch aggregation](../packages/service/src/activity.ts)

## Reproducible evidence

- The codec and signature vector can be verified with `npm run test:wire`. That suite includes historical campaign transactions and tests canonical field encoding and sender recovery. [Wire tests](../packages/pharos-wire/test/native.test.mjs) · [Primary-source notes](../TECHNICAL_RESEARCH.md#native-signing-and-receipt-evidence)
- `npm run test:contracts` verifies the local Solidity behavior for identity, call isolation, fee bounds and racing requests. `npm test` exercises the service and SDK with isolated MongoDB and a controlled chain adapter, including one reservation for repeated same-key requests. [Contract tests](../contracts/test/QuotaGuard.t.sol) · [SDK integration](../packages/pharos/test/service.test.ts)
- The hosted verification records draft rules, project API isolation, package import and publication. On Atlantic, deployment, issuer wallet funding, a four-request lifetime allocation and policy v3 publication are confirmed. The publication transaction uses operator gas and preserves the project's four slots. [Deployment receipts](../evidence/atlantic-deployment.json) · [Allocation](../evidence/atlantic-project-allocation.json) · [Policy publication](../evidence/atlantic-policy-v3.json)
- The live boundary script uses project-owned A, B and C roles and the reference `PositiveCounter`. It records A's sponsored application revert, C's self-paid `willPay` diagnostic, and B's successful sponsored control. It keeps partial evidence and requires verified fee settlement for completion. These Atlantic proofs await the funded Registry vault, A/B/C wallets and verified runtime bindings. [Boundary script](../scripts/verify-atlantic.ts) · [Submission status](../SUBMISSION_PROOF.md)
