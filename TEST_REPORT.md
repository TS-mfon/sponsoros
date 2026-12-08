# SponsorOS test report

Verification recorded December 8, 2026. The web checks run against the production Next.js build and a separate local PostgreSQL cluster. The request lifecycle tests use an injected Atlantic RPC fixture with real PostgreSQL. Provider fixtures and simulated reports carry no submission evidence.

| Feature | Status | Implementation and test | Result and evidence |
| --- | --- | --- | --- |
| SponsorKit client and packaged integration | Integration tested | `packages/pharos/src/index.ts`, `packages/pharos/test/client.test.ts`, `examples/standalone` | Packaged SDK imported and authenticated against the local service. |
| Native envelope and sender digest | Integration tested | `packages/pharos-wire` | Six codec tests passed. Two historical Atlantic hashes and sender addresses match the RPC records. |
| QuotaGuard allowance and concurrent attempts | Integration tested | `contracts/src/QuotaGuard.sol`, `contracts/test/QuotaGuard.t.sol` | 17 Foundry cases passed, including both execution orders for a competing reservation. 99.41% line coverage and 88.89% branch coverage. |
| SponsorFlow publication and lifecycle | Integration tested | `packages/service/src/projects.ts`, `packages/service/test/http.test.ts`, Playwright workspace suite | Validation, activation, pause, persisted policy versions and the guided browser flow passed locally. The Atlantic adapter uses confirmed chain publication when provisioned. |
| SponsorWatch receipts and fee evidence | Integration tested | `packages/service/src/settlement.ts`, `packages/service/test/settlement.test.ts`, Playwright workspace suite | Tested canonical confirmation, paid and unresolved receipts and project filtering. Historical Atlantic proof is labeled inside the watch view. |
| SponsorSim scenarios and report export | Integration tested | `packages/service/src/simulations.ts`, service tests and Playwright workspace suite | The guided browser run verified all ten scenarios and the JSON export. |
| SponsorHub auth, projects and keys | Integration tested | `packages/service/src/auth.ts`, `packages/service/test/http.test.ts`, Playwright workspace suite | Tested project scope, operator and anonymous sessions, key creation and revocation, and mobile navigation. |
| SponsorOS Atlantic deployment and A/B/C verification | Implemented | `scripts/deploy-atlantic.ts`, `scripts/verify-atlantic.ts` | The commands stop at the provisioning check. See [SUBMISSION_PROOF.md](SUBMISSION_PROOF.md) for the required evidence. |

The SDK and service suite passed 27 tests with 89.15% line coverage and 85.02% statement coverage. The codec suite achieved 100% line coverage. Three Playwright tests passed. The optimized build and TypeScript checks passed, and the npm dependency audit reported zero advisories.

The first browser attempts exposed missing Ubuntu Chromium libraries and selectors that matched multiple links. The final run used the necessary local libraries, precise selectors and an isolated production-mode server. A PostgreSQL teardown race in an earlier run was resolved by waiting for client sockets before stopping the test database.

Reproduce with `npm ci`, `npx playwright install chromium` and `npm run check`. Install the Chromium runtime libraries for your OS when needed.

- [Full check output](evidence/tests/check.txt)
- [Solidity coverage](evidence/tests/solidity-coverage.txt)
- [Wire codec coverage](evidence/tests/wire-coverage.txt)
- [Standalone package run](evidence/tests/standalone.txt)
