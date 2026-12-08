# SponsorOS test report

December 8, 2026. The production Vercel release uses MongoDB Atlas for public signup, private dashboard sessions and project data.

| Module | Status | Verified behavior |
| --- | --- | --- |
| SponsorKit | Integration tested | SDK rejects malformed envelopes, validates sender and fee terms, recovers ambiguous submissions and preserves idempotency. |
| QuotaGuard | Integration tested | Foundry validates wallet, project and sponsor quotas, both reservation orders, expiration and pause controls. |
| SponsorFlow | Integration tested | MongoDB persistence, policy validation and versioning, and the provisioning check for on-chain activation. |
| SponsorWatch | Integration tested | Authorized filtering, canonical receipt handling and exact settlement-backed BigInt totals. |
| SponsorSim | Integration tested | The browser submits the original sender and exact calldata to the eligibility endpoint. The endpoint explains missing or inactive chain policy. |
| SponsorHub | Integration tested | Public signup, account sign-in and sign-out, isolation between two accounts, and scoped key creation and revocation. |
| CLI | Integration tested | The command suite exercises HTTP/API behavior and fails closed when required live dependencies are unavailable. |

The release check passed 49 TypeScript tests, six wire tests, 17 Solidity tests and five browser tests. Combined SDK and service line coverage was 91.42%. The earlier 99.41% Solidity line coverage and 100% codec line coverage are retained in their respective reports.

The local browser and service integration tests use an isolated MongoDB server. The production checks used separate accounts on the hosted app. The standalone example installed from the packed SDK, read the draft project's quota and received HTTP 401 after the key was revoked. The production CLI passed 30 checks. Seven Atlantic checks await dedicated RPC, protocol configuration and funded sponsorship. The codec reproduces two historical confirmed Atlantic transaction hashes. [Vercel readiness](https://sponsoros-lime.vercel.app/api/v1/readiness)

All five browser scenarios passed against production. The API key scenario passed on retry after its initial navigation timed out. Vercel recorded zero runtime errors during the sampled verification window.

- [Public accounts release check](evidence/tests/public-accounts-check.txt)
- [Public accounts production check](evidence/tests/public-accounts-production.txt)
- [Previous MongoDB and Vercel release check](evidence/tests/vercel-mongo-check.txt)
- [Solidity coverage](evidence/tests/solidity-coverage.txt)
- [Wire codec coverage](evidence/tests/wire-coverage.txt)
- [Live boundary requirements](SUBMISSION_PROOF.md)
