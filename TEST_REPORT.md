# SponsorOS test report

December 8, 2026. The frontend and backend build is deployed on Vercel. Managed Atlas login and new Atlantic receipt evidence have separate verification steps.

| Module | Status | Verified behavior |
| --- | --- | --- |
| SponsorKit | Integration tested | SDK rejects malformed envelopes, validates sender and fee terms, recovers ambiguous submissions and preserves idempotency. |
| QuotaGuard | Integration tested | Foundry validates wallet, project and sponsor quotas, both reservation orders, expiration and pause controls. |
| SponsorFlow | Integration tested | Real MongoDB test persistence, policy validation and versioning, operator approval and chain-confirmation gating. |
| SponsorWatch | Integration tested | Authorized filtering, canonical receipt handling and exact settlement-backed BigInt totals. |
| SponsorSim | Integration tested | The browser submits the original sender and exact calldata to the eligibility endpoint. The endpoint explains missing or inactive chain policy. |
| SponsorHub | Integration tested | MongoDB-backed project operations, operator access and scoped key creation and revocation. |
| CLI | Integration tested | The command suite exercises HTTP/API behavior and fails closed when required live dependencies are unavailable. |

The current check passed 38 TypeScript tests, six wire tests, 17 Solidity tests and four browser tests. SDK and service line coverage is 90.32%. The previous 99.41% Solidity line coverage and 100% codec line coverage are retained in their respective reports.

The browser and service integration tests use an isolated MongoDB server. Native transport tests use fixtures. The codec also reproduces two historical confirmed Atlantic transaction hashes. The hosted readiness call reported missing production MongoDB configuration and unprovisioned Atlantic sponsorship. [Vercel readiness](https://sponsoros-lime.vercel.app/api/v1/readiness)

- [MongoDB and Vercel release check](evidence/tests/vercel-mongo-check.txt)
- [Solidity coverage](evidence/tests/solidity-coverage.txt)
- [Wire codec coverage](evidence/tests/wire-coverage.txt)
- [Live boundary requirements](SUBMISSION_PROOF.md)
