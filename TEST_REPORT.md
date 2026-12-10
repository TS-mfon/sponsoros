# SponsorOS test report

## Developer onboarding and SponsorKit quickstart

December 10, 2026. The project overview uses saved state to select the next action. The browser suite followed signup, project creation, policy configuration, and a saved-policy preview. It also created a scoped server key in the SDK quickstart, authenticated a project read with it, and checked the mobile layouts and Activity request IDs. [Public integration research](docs/PRIVY_RESEARCH.md) · [Browser checks](apps/web/tests/workspace.spec.ts)

The builds and type checks passed, with 92 TypeScript tests, six wire tests, 17 Foundry tests and 12 local Playwright tests. SDK and service line coverage reached 93.04%. A standalone installation of the tarball exercised the project and quota reads, typed credential errors and the explicit send guard. [Quickstart release output](evidence/tests/sdk-quickstart-release.txt)

The promoted Vercel deployment served the new quickstart and issued a project key. Connection timeouts interrupted the hosted test's follow-up authenticated read. The browser test passed through revocation in the local suite with MongoDB. The production test key and session were revoked, and the saved test logs were redacted. The npm registry audit endpoint timed out on this release. Dependency manifests and the lockfile are unchanged from the earlier clean audit. [Quickstart release output](evidence/tests/sdk-quickstart-release.txt)

## Confirmed policy publication and hosted SponsorKit verification

December 10, 2026. SponsorFlow reports invalid fields when a submission is blocked and checks queued transactions through the activation endpoint while readiness loads. SponsorHub selects a newly created project without waiting for a page request. The CLI preserves the recorded request ID and the retry key and can verify a published policy and its quota while native execution is unavailable.

The release passed workspace and script type checks, 89 TypeScript tests, six wire tests, 17 Foundry tests and 11 local Playwright tests. SDK and service line coverage reached 92.89%. The cached local Next.js build aborted during type checking. A clean local build completed and supplied the artifact for the browser suite. [Release verification output](evidence/tests/policy-publication-release.txt)

The packed SDK verified policy v3, a cleared publication request and the on-chain quota through production HTTPS. It recorded three new `NONZERO_VALUE` rejections, retrieved all three, and recovered the same request ID on retry. SponsorWatch has 47 recorded rejections for the verification project. Each new request stopped before broadcast and incurred zero transaction fees. The allowed call returned `ELIGIBLE` from the policy preview and `LIVE_UNAVAILABLE` from live eligibility. [Confirmed policy](evidence/atlantic-policy-v3.json) · [Hosted SDK output](evidence/tests/policy-publication-release.txt) · [Submission evidence](SUBMISSION_PROOF.md)

## Atlantic deployment and direct policy activation

December 9, 2026. QuotaGuard and PositiveCounter deployed through Pharos’s public Atlantic RPC on chain `688689`. Both receipts passed the three-confirmation check, and the transaction inputs matched the compiled deployments. The deployed guard reported the configured operator and issuer and supported the eight-field `willPay` selector. A separate confirmed owner transaction allocated four slots for the version 2 project, matching its saved weekly request limit. The issuer received `0.001 PHRS` and the operator held `0.006340715 PHRS` after deployment and allocation. [Deployment receipts](evidence/atlantic-deployment.json) · [Funding and allocation receipts](evidence/atlantic-project-allocation.json)

SponsorFlow validates and saves a specific version before requesting immediate activation. Browser checks confirmed validation and draft saving leave the queue empty, and existing queued requests can be checked and canceled. Service fixtures verified confirmed activation, funding rejection with a draft retained, and polling a recorded publication hash without signing again. All ten hosted Playwright checks, 84 TypeScript tests, six wire tests and 17 Foundry tests passed. SDK and service line coverage was 92.73%. The CLI verifier now recognizes missing-allocation denials under the direct activation flow. The test MongoDB dependency was upgraded to 12.0.0 and the audit reported zero findings after the upgrade. [Release verification output](evidence/tests/atlantic-activation-release.txt)

Production readiness identifies the verified activation, Registry and settlement configuration as the remaining setup dependency. Policy v2 is queued pending those settings and the confirmed vault deposit. The receipts in this release document deployments and allocation. The native sponsorship boundary run still awaits on-chain evidence. [Live readiness](https://sponsoros-lime.vercel.app/api/v1/readiness) · [Submission evidence](SUBMISSION_PROOF.md)

## Workspace tour, protocol guide and admission reporting

December 9, 2026. The Vercel production build passed all nine Playwright checks, including tour replay with a delayed project list, keyboard and hover help, reduced-motion touch use, private workspace isolation and SponsorWatch receipt display. The final release passed type checking, 80 TypeScript tests, six wire codec tests and 17 Foundry tests. SDK and service line coverage reached 92.86%. [Release verification output](evidence/tests/workspace-guidance-release.txt)

The published SDK installed outside the workspace, authenticated to the tested project and read its queued version 1. The tester submitted 36 valid API preparations and retrieved 36 distinct `NO_ACTIVE_POLICY` records. An idempotent retry returned the original UUID. The records had null reservation, native hash, receipt, payer and fee fields. A browser test verified that SponsorWatch displays the rejection reason and receipt state for a recorded admission denial. [SponsorWatch](https://sponsoros-lime.vercel.app/workspace/watch) · [HTTP request evidence](API_REFERENCE.md#native-requests)

The first production tour check reproduced a project selection race, and the HTTP withdrawal fixture reproduced an incorrect request ID on a later denial. Both regression checks pass in the final run. The temporary local browser database disconnected during a dev run. Two serial production reruns ended with `SIGTERM`. The complete browser suite then passed against Vercel with three workers.

Isolated integration tests verify managed publication after observing the queued project's on-chain allocation and preserve explicit withdrawal. The hosted project remains queued. The managed operator and issuer each had zero PHRS in a read-only Atlantic check. Live verification needs a dedicated RPC, verified activation, Registry and settlement bindings, and a funded QuotaGuard deployment. [Live readiness](https://sponsoros-lime.vercel.app/api/v1/readiness) · [Atlantic evidence requirements](SUBMISSION_PROOF.md)

## Guided workflow, SDK and MCP release

December 8, 2026. The Vercel production build completed and all six Playwright tests passed against it. Local verification passed 73 TypeScript tests, six wire codec tests and 17 Solidity tests. SDK and service line coverage reached 92.63%. The local Webpack build exited with 137 under memory pressure. The Vercel build supplied the artifact used for browser tests.

The publicly downloaded SDK authenticated against the requested project and read its saved policy. The managed operation queued version 1. The matching draft call returned `ELIGIBLE`, a different selector returned `UNSUPPORTED_FUNCTION`, and live preflight reported `NO_ACTIVE_POLICY`. All seven hosted MCP tools returned the expected responses. The hosted guides and SDK and skill downloads returned HTTP 200. The skill passed its manifest validator.

Atlantic publication and sponsored execution remain pending a funded QuotaGuard deployment, dedicated RPC and verified activation, Registry and settlement configuration. The Atlantic RPC reported zero PHRS for both managed signer addresses. [Production workflow evidence](evidence/tests/workflow-production.txt) · [Local release test output](evidence/tests/workflow-check.txt)

## Public accounts release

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
