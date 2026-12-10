# Pharos Atlantic submission evidence

**Status** · QuotaGuard and PositiveCounter are deployed on Atlantic, and policy v3 has a confirmed publication receipt. The boundary run awaits the verified activation and Sponsor Registry settings, the funded sponsor vault, funded A/B/C accounts and the campaign's dedicated RPC. [Deployment receipts](evidence/atlantic-deployment.json) · [Policy receipt](evidence/atlantic-policy-v3.json)

The SponsorOS boundary script checks its own deployed QuotaGuard and PositiveCounter. It records initial account balances and allowance, the policy publication, each transaction's hash and canonical receipt, and final snapshots. It preserves partial evidence if an assertion fails.

| Evidence required | Verification case |
| --- | --- |
| Sponsored revert | A calls `setPositive(0)` after an on-chain reservation. The reference call reverts, the slot stays reserved and a reconciled native receipt establishes the fee. |
| Self-paid diagnostic | C sends an ordinary direct `willPay` call to the owned sponsor with its own context. The read rejects the request, C’s receipt proves inclusion, and the script checks fee attribution and quota isolation. |
| Successful control | B calls `setPositive(1)` through the native sponsor. The app records B as original sender and the script checks that B could use its independent allowance. |

Follow [DEPLOYMENT.md](DEPLOYMENT.md) and run `npm run verify:atlantic`. Publish the generated redacted evidence and link the receipt hashes here after the three assertions and settlement checks pass. [Submission form](https://forms.gle/MZh3wVj4VYKg8qb36)

For the independently confirmed historical codec fixtures, see [TECHNICAL_RESEARCH.md](TECHNICAL_RESEARCH.md).
