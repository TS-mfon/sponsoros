---
name: sponsoros
description: Use when a developer works with SponsorOS to configure or preview a Pharos Atlantic sponsorship policy, connect SponsorKit or a project MCP client, or inspect publication, quota, or transaction evidence.
---

# SponsorOS

SponsorOS manages native Pharos Atlantic sponsorship on chain ID `688689`. Use the user's project and deployment URL. The public deployment is [SponsorOS](https://sponsoros-lime.vercel.app).

- For public signup, project setup, policy publication, or API key management, read [the workspace guide](references/workspace.md). The account owner can sign in to their private workspace and make those changes.
- For policy previews, a SponsorKit integration, or project MCP access, read [the integration guide](references/integration.md). Use a project-scoped bearer key from the user's server environment or secret manager.

## Verify the outcome

Map any result to its actual state before reporting it.

| Observation | Result to report |
| --- | --- |
| SponsorSim or the SDK returns `mode: "draft"` | The saved policy's rules allowed or rejected the supplied call. |
| `pendingPolicyVersion` is set | Publication has been requested. A submission hash, if present, is awaiting confirmation. |
| `activeVersion` matches the version and the policy has an `activationHash` | The policy was published on Atlantic. |
| Quota returns `source: "unavailable"` | Verified on-chain allowance is unavailable. Report configured limits as configuration. |
| SponsorWatch or the SDK returns a transaction hash and a receipt | Report the confirmed execution outcome. Use the settlement evidence to attribute the fee, or report attribution as pending. |

Keep account passwords, bearer keys, and signing material out of chat, logs, source, and browser code. Use a public wallet address for preflight. Only sign or broadcast a live transaction within the user's authorized scope, with a persistent idempotency key for that exact intent.
