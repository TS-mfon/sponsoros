# SponsorOS security model

- The SDK checks the prepared chain, call, optional expected payer, gas terms and digest before asking the sender to sign. The API verifies sender recovery and persists the serialized payload and hash before broadcast. Retry the same bytes after transport ambiguity.
- QuotaGuard reserves the maximum fee and wallet, project and global allowance atomically. The issuer is the only account that can reserve. The owner publishes policies, sets lifetime ceilings and pauses sponsorship. Keep both accounts in the server or operator signing environment.
- Reservations bind the original sender, nonce, policy version, target, calldata hash, value, gas terms and expiry. A direct call to `willPay` reads authorization only. Changing a policy invalidates outstanding approvals from its prior version and carries forward the current window's usage.
- PostgreSQL enforces project ownership, unique idempotency keys, hashed API keys, revocation, rate limits and audit history. Browser mutations require the configured origin. Demo sessions operate inside their own workspace and the live call is fixed to a separately capped on-chain project.
- A project API key delegates reservation authority for its eligible wallets. Keep it in trusted server-side code. Revoke a lost key to stop new reservations and pause the project to stop outstanding authorizations.
- SponsorWatch counts spend after the canonical native receipt, payer and settlement evidence agree. The default reconciler accepts a zero-value, single-transaction block with matching before/after evidence. Keep ambiguous fees unresolved.
- The public demo is testnet-only. Configure one managed service instance per issuer, set the allowed origin through the documented environment and restrict operator credentials to trusted staff.

To pause live sponsorship, call `setGlobalPaused(true)` on the owned QuotaGuard contract with the owner signer. Use the project pause in SponsorFlow or QuotaGuard to scope the pause to one project. Confirm the chain operation before re-enabling public execution.
