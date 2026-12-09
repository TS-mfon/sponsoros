# SponsorOS security model

- The SDK checks the prepared chain, call, optional expected payer, gas terms and digest before asking the sender to sign. The API verifies sender recovery and persists the serialized payload and hash before broadcast. Retry the same bytes after transport ambiguity.
- QuotaGuard reserves the maximum fee and wallet, project and global allowance atomically. The issuer is the only account that can reserve. The owner publishes policies, sets lifetime ceilings and pauses sponsorship. Keep both accounts in the server or operator signing environment.
- Reservations bind the original sender, nonce, policy version, target, calldata hash, value, gas terms and expiry. A direct call to `willPay` reads authorization only. Changing a policy invalidates outstanding approvals from its prior version and carries forward the current window's usage.
- MongoDB persists normalized account emails, salted scrypt password verifiers and hashed session tokens. Session cookies are HttpOnly and use SameSite=Lax and Secure on HTTPS. Browser mutations require the allowed origin. Signup and sign-in use database-backed rate limits.
- Each operator sees the projects owned by their account ID. Project API keys and request IDs remain scoped to the originating project. MongoDB persists unique idempotency keys, hashed API keys, revocation and audit history.
- A project API key delegates reservation authority for its eligible wallets. Keep it in trusted server-side code. Revoke a lost key to stop new reservations and pause the project to stop outstanding authorizations.
- SponsorWatch counts spend after the canonical native receipt, payer and settlement evidence agree. The default reconciler accepts a zero-value, single-transaction block with matching before/after evidence. Keep ambiguous fees unresolved.
- An authenticated terminal admission denial can produce a request ID without a receipt or fee. Unprovisioned projects retain those records for 14 days with bounded daily insertion limits. Replays of an existing request reuse its record.
- Production execution is restricted to Atlantic Testnet and projects explicitly provisioned to use the hosted payer. The MongoDB chain-write lease coordinates shared signers across Vercel invocations. Keep the signer keys in the managed deployment's secret store.

To pause live sponsorship, call `setGlobalPaused(true)` on the owned QuotaGuard contract with the owner signer. Use the project pause in SponsorFlow or QuotaGuard to scope the pause to one project. Confirm the chain operation before re-enabling public execution.
