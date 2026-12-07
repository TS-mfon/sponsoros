# SponsorOS architecture

SponsorOS connects a Next.js workspace, PostgreSQL API, TypeScript SDK and Solidity sponsor. The web app and SDK use the same project API. SponsorFlow publishes versions to QuotaGuard, SponsorKit sends native transactions under those versions, and SponsorWatch reconciles included events with receipts and settlement evidence. SponsorSim runs scenarios against isolated policy and usage snapshots.

## Quota and signing path

1. The API validates the project credential, transaction, policy and wallet. An Atlantic adapter reads activation, nonce, liquidity, fee conditions and the sender's application simulation. Quoting has no quota side effects.
2. A server-held issuer reserves an on-chain allowance for the exact chain, project, policy version, sender, nonce, target, value, calldata hash, gas terms and expiry. Window counters cover the wallet and project, with a global gas expenditure ceiling. The worst-case fee is `gasLimit * maxFeePerGas`. Reservations count for their window even when unused. Publishing a new version preserves the window's quota counters and invalidates outstanding approvals for past versions.
3. The sender signs `keccak256(0x53 || RLP(unsigned fields))`. `payer` is QuotaGuard and `payerData` contains the reservation identifier. The API verifies sender recovery and stores the signed transaction and its hash before calling `eth_sendRawTransaction`. Retries use the same bytes. EOA nonce enforcement limits inclusion, and the issue path admits one active reservation per sender and nonce.
4. Pharos calls the eight-field `willPay` with the recovered sender and call. The contract checks the reservation, live version and pauses without debiting quota counters. The reference app reads the original sender. A reverted application retains the committed allowance.
5. SponsorWatch records the native envelope, canonical receipt, payer information and confirmation timing. Spend requires corroborated settlement. Receipt-free RPC rejection, confirmed revert and unresolved fee evidence have separate result fields. Admin and issuer transactions are self-paid and tracked as operational costs when evidenced.

## Projects and API

`/api/v1` serves project management, policy versioning, simulation, quotas, eligibility and sponsorship. The project-scoped client sends `Authorization: Bearer <key>` and `Idempotency-Key` on preparation. The SDK starts with `POST /projects/{id}/eligibility`, `GET /projects/{id}/quotas`, `POST /projects/{id}/requests`, `POST /projects/{id}/requests/{requestId}/signature` and `GET /projects/{id}/requests/{requestId}`. JSON encodes monetary and gas integer fields as decimal strings. Errors include machine-readable codes and an HTTP status.

Projects have immutable policy versions and an active version pointer. A shared policy representation includes `enabled`, a wallet allowlist, target and selector pairs, per-wallet and per-project daily and weekly counts, daily and weekly budgets, maximum gas and maximum fee per gas. PostgreSQL protects project access, idempotency, session and API key lifecycle, audit history, simulations and transaction records. On-chain state is authoritative for live allowance. An archived project retains its read history and rejects new work.

The app uses operator cookie sessions. SDK keys are scoped to a project and stored as digests, with plaintext displayed at creation. State-changing cookie routes require the application's origin. The anonymous demo uses a short-lived cookie and per-session projects. Its live transaction has a fixed destination and approved call, an activated server-owned sender, and a dedicated quota on an operator-configured project. The public interface can run simulations at any time and discloses the state of live funding and provisioning.

## Delivery and verification

Use Node 26, npm workspaces, Next.js App Router, TypeScript, Tailwind, Recharts, PostgreSQL, viem primitives and Foundry. The local runner starts PostgreSQL automatically when given no external database URL. Deploy the same web service with managed PostgreSQL on Render, along with environment-only deployment credentials. Keep GitHub operations scoped to the credential file specified by the owner.

Test through public SDK methods, HTTP routes, public contract methods and browser workflows. Validate the native codec against the protocol vector and confirmed Atlantic fixtures. Use local contract tests for wallet, project, global and racing reservations. Run the dedicated Atlantic A/B/C proof after provisioning the test wallets and pool. The test report links coverage results to source, tests and evidence.
