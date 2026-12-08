# SponsorOS

SponsorOS is a Track 2 developer toolkit for native gas sponsorship on Pharos Atlantic. Use SponsorKit to check and submit a `0x53` transaction, QuotaGuard to cap what the payer can authorize, and SponsorWatch to inspect the confirmed receipt and fee evidence.

| Module | Workflow |
| --- | --- |
| SponsorHub | Register a dApp, scope an API key to its project, and manage its lifecycle. |
| SponsorFlow | Edit eligible wallets, calls and limits in a form or JSON. Save and activate immutable policy versions. |
| QuotaGuard | Reserve wallet, project and sponsor allowance on-chain. Inspect the remaining capacity and pause sponsorship. |
| SponsorKit | Pack a TypeScript SDK, preflight the original sender’s call, and submit a native transaction. |
| SponsorSim | Check actual calls against the project's active policy and Atlantic state. |
| SponsorWatch | Filter real service activity and reconcile actual spend from confirmed evidence. |

## Use SponsorOS

Open the Vercel site and sign in as the operator after configuring Atlas. Create a project, save its policy and issue an API key for a trusted integration. Activate the policy when the project has a verified Atlantic sponsor. [SponsorOS](https://sponsoros-lime.vercel.app)

Install the CLI for project administration, preflight, signing and verification. [CLI instructions](packages/cli/README.md) · [SDK guide](SDK_DOCUMENTATION.md) · [Production walkthrough](DEMO_SCRIPT.md)

## Atlantic status

The codec matches the proposal vector and two confirmed Atlantic transactions. The included historical receipt is compatibility evidence. The live release requires your registered A/B/C wallets, a dedicated Atlantic RPC and the organizer-verified activation, funding and settlement details. See [TECHNICAL_RESEARCH.md](TECHNICAL_RESEARCH.md) and [SUBMISSION_PROOF.md](SUBMISSION_PROOF.md).

## Verification and operations

```sh
npx playwright install chromium
npm run check
```

Install Foundry and Chromium's OS libraries before running the full check. The integration suite starts isolated MongoDB fixtures. [Test report](TEST_REPORT.md) · [Vercel and Atlas setup](DEPLOYMENT.md) · [Project API](API_REFERENCE.md) · [Signing and quota boundaries](SECURITY.md)
