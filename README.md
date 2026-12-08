# SponsorOS

SponsorOS is a Track 2 developer toolkit for native gas sponsorship on Pharos Atlantic. Use SponsorKit to check and submit a `0x53` transaction, QuotaGuard to cap what the payer can authorize, and SponsorWatch to inspect the confirmed receipt and fee evidence.

| Module | Workflow |
| --- | --- |
| SponsorHub | Register a dApp, scope an API key to its project, and manage its lifecycle. |
| SponsorFlow | Edit eligible wallets, calls and limits in a form or JSON. Save, preview and request publication of immutable policy versions. |
| QuotaGuard | Reserve wallet, project and sponsor allowance on-chain. Inspect the remaining capacity and pause sponsorship. |
| SponsorKit | Install the hosted SDK, preview saved policies, preflight calls and submit a native transaction. |
| SponsorSim | Evaluate a saved policy or check live eligibility against the project's active policy and Atlantic state. |
| SponsorWatch | Filter real service activity and reconcile actual spend from confirmed evidence. |

## Use SponsorOS

Create an account with your email and a password of at least 12 characters. Your dashboard shows your own projects, policies, API keys and activity. Create a project in SponsorHub, save a policy in SponsorFlow and issue a scoped key for your integration. Live policy activation requires a provisioned Atlantic sponsor for your project. [Create an account](https://sponsoros-lime.vercel.app/workspace/signup)

Install the CLI for project administration, preflight, signing and verification. Connect agents with the SponsorOS MCP endpoint and reusable skill. [CLI instructions](packages/cli/README.md) · [SDK guide](SDK_DOCUMENTATION.md) · [MCP guide](MCP.md) · [Agent skill](skills/sponsoros/SKILL.md) · [Production walkthrough](DEMO_SCRIPT.md)

## Atlantic status

The codec matches the proposal vector and two confirmed Atlantic transactions. The included historical receipt is compatibility evidence. The live release requires your registered A/B/C wallets, a dedicated Atlantic RPC and the organizer-verified activation, funding and settlement details. See [TECHNICAL_RESEARCH.md](TECHNICAL_RESEARCH.md) and [SUBMISSION_PROOF.md](SUBMISSION_PROOF.md).

## Verification and operations

```sh
npx playwright install chromium
npm run check
```

Install Foundry and Chromium's OS libraries before running the full check. The integration suite starts isolated MongoDB fixtures. [Test report](TEST_REPORT.md) · [Vercel and Atlas setup](DEPLOYMENT.md) · [Project API](API_REFERENCE.md) · [Signing and quota boundaries](SECURITY.md)
