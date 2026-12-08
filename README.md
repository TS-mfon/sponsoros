# SponsorOS

SponsorOS is a Track 2 developer toolkit for native gas sponsorship on Pharos Atlantic. Use SponsorKit to check and submit a `0x53` transaction, QuotaGuard to cap what the payer can authorize, and SponsorWatch to inspect the confirmed receipt and fee evidence.

| Module | Workflow |
| --- | --- |
| SponsorHub | Register a dApp, scope an API key to its project, and manage its lifecycle. |
| SponsorFlow | Edit eligible wallets, calls and limits in a form or JSON. Save and activate immutable policy versions. |
| QuotaGuard | Reserve wallet, project and sponsor allowance on-chain. Inspect the remaining capacity and pause sponsorship. |
| SponsorKit | Pack a TypeScript SDK, preflight the original sender’s call, and submit a native transaction. |
| SponsorSim | Run and export policy scenarios against isolated inputs and allowance snapshots. |
| SponsorWatch | Filter real service activity and reconcile actual spend from confirmed evidence. |

## Run locally

```sh
npm ci
npm run dev
```

Open `http://127.0.0.1:3000` and select **Open guided demo**. The dev runner starts a local PostgreSQL cluster under `.sponsoros/` unless `DATABASE_URL` is set. Set `SPONSOROS_OPERATOR_PASSWORD` in a local `.env` before starting to use the operator console. The guided demo and simulations are available without that password.

For a standalone SDK integration, use [SDK_DOCUMENTATION.md](SDK_DOCUMENTATION.md). For the complete walkthrough, see [DEMO_SCRIPT.md](DEMO_SCRIPT.md).

## Atlantic status

The codec matches the proposal vector and two confirmed Atlantic transactions. The included historical receipt is compatibility evidence. The live release requires your registered A/B/C wallets, a dedicated Atlantic RPC and the organizer-verified activation, funding and settlement details. See [TECHNICAL_RESEARCH.md](TECHNICAL_RESEARCH.md) and [SUBMISSION_PROOF.md](SUBMISSION_PROOF.md).

## Verification and operations

```sh
npx playwright install chromium
npm run check
```

Install Foundry and the Chromium runtime libraries for your OS before running the full check. [TEST_REPORT.md](TEST_REPORT.md) records actual runs and verification status. [DEPLOYMENT.md](DEPLOYMENT.md) covers local roles, deployment and Render setup. [API_REFERENCE.md](API_REFERENCE.md) describes the project API. [SECURITY.md](SECURITY.md) describes the signing and quota boundaries.
