# SponsorOS architecture

SponsorOS centralizes project ownership and policy management in a hosted API. QuotaGuard makes the live admission decision and commits the allowance on-chain. The sender keeps the signing authority for the sponsored call, and SponsorWatch reports spend from corroborated evidence. [Sponsorship protocol](docs/PROTOCOL.md)

## Components

```mermaid
flowchart LR
  Workspace[Next.js operator workspace] --> API[SponsorOS project API]
  Kit[SponsorKit and CLI] --> API
  MCP[Project-scoped MCP] --> API
  API --> Mongo[(MongoDB Atlas)]
  API --> Adapter[Atlantic adapter]
  Adapter --> Guard[QuotaGuard]
  Adapter --> Registry[Sponsor Registry and activation reads]
  Adapter --> Atlantic[Pharos Atlantic RPC]
  Atlantic --> Application[dApp contract]
```

| Component | Responsibility and source of truth |
| --- | --- |
| SponsorHub | Stores accounts, projects, key metadata and audit records. A session identifies the owner and a key identifies a single project. MongoDB backs those records. |
| SponsorFlow | Stores validated immutable versions and publication progress. A confirmed policy receipt advances the active version pointer. |
| SponsorSim | Evaluates a saved version or checks live eligibility. Saved-version inputs run through the same rule evaluator used by the service. Live checks add current Atlantic state and contract preview. |
| QuotaGuard | Checks the exact reservation and commits wallet, project and sponsor allowances in Solidity. The contract is authoritative for live quotas. |
| SponsorKit | Uses the scoped API, verifies prepared native terms, recovers the original sender and sends the signed request through the service. |
| SponsorWatch | Joins admission and delivery records with canonical receipts and available settlement. It reports exact decimal-string fee totals. |
| CLI and MCP | The CLI administers user projects and can use an activated sender signer. MCP exposes scoped read and preview tools with stored receipt evidence. |

The frontend and API run on Vercel with Node.js 26. MongoDB Atlas stores workspace state. The SDK package supports Node.js 22 or newer and bundles the native codec. [Deployment](DEPLOYMENT.md) · [SDK](SDK_DOCUMENTATION.md) · [MCP](MCP.md)

## Project and policy lifecycle

1. Signup creates an account. The browser receives an HttpOnly session cookie with the account's identity. Project queries are scoped to its owner. The workspace overview links the owner's next action to the selected project's saved state.
2. SponsorHub and the SDK quickstart issue project-scoped keys through the same owner API. The plaintext key is returned once and MongoDB stores its digest. The owner can revoke it. Mutating routes authenticated through the browser cookie enforce the same origin.
3. SponsorFlow validates the wallet allowlist, target and selector rules, count and spend limits and fee caps. Saving persists an immutable version while leaving the project usable for rule previews.
4. **Save and activate** saves a version and requests direct publication through the managed sponsor. Without an allocation it remains a draft. Once a write is submitted, its hash is persisted so later attempts can check confirmation. Existing queued requests can be checked and canceled before submission.
5. The service checks confirmation and the exact policy transaction before updating the active pointer. Pending publication and active policy can coexist. Draft previews use the selected saved version. Live sponsorship uses the active published version.
6. A pause blocks new reservations and final payer authorization for a live project. Archiving retains history and pauses sponsorship. Restoring a project leaves it paused until the owner resumes it.

MongoDB indexes projects and policies, scoped API keys, request idempotency and pending records. Database leases coordinate per-project and per-request updates and the shared chain signers across Vercel invocations. Scheduled jobs and owner retries can resume publication from stored state. [Projects](packages/service/src/projects.ts) · [Project routing](packages/service/src/service.ts) · [Database indexes and leases](packages/service/src/database.ts)

SponsorKit uses one server client scoped to the same project ID and key. Its project, policy, sponsorship, request and quota methods reuse the existing authorization, transport and native signing path. The initial project read needs only the project key. A saved policy preview also needs a public wallet address. Native submission uses an explicit sender signer and a separate confirmation read. [SDK integration](SDK_DOCUMENTATION.md) · [Public SDK prior art](docs/PRIVY_RESEARCH.md)

## Native request path

```mermaid
sequenceDiagram
    participant Sender
    participant API as SponsorOS API
    participant Guard as QuotaGuard
    participant Chain as Pharos Atlantic
    Sender->>API: Evaluate current eligibility
    API->>Chain: Read activation, vault, nonce and gas
    API->>Guard: Read preview
    Sender->>API: Prepare with stable idempotency key
    API->>Guard: Issue and confirm exact reservation
    API-->>Sender: Return prepared terms and native digest
    Sender->>API: Attach original sender signature
    API->>API: Persist signed bytes and hash
    API->>Chain: Submit native 0x53
    Chain->>Guard: Invoke willPay with recovered sender
    Chain-->>API: Canonical receipt and available payer evidence
```

The issuer reserves maximum fee exposure and the wallet and project slots as one on-chain operation. For already prepared requests, `willPay` checks sender, nonce, expiry, call, gas terms, pauses and version. Native execution uses the original sender. Application reverts leave the earlier reservation committed. [Token envelope and reservations](docs/PROTOCOL.md) · [QuotaGuard](contracts/src/QuotaGuard.sol)

The SDK retains the idempotency key across retried prepares. The service stores the bytes and locally computed hash before attempting broadcast. A network timeout can leave a request in `submission_pending`. A subsequent check searches for that transaction and can resume delivery of the original bytes. The raw snapshot status endpoint and MCP receipt tool read persisted evidence. [Request lifecycle](packages/service/src/requests.ts) · [HTTP reference](API_REFERENCE.md)

## Evidence and operations

| Record | How it is used |
| --- | --- |
| Draft preview | Policy-only evaluation for the supplied sender and call. It supports configuration and debugging. |
| Live preflight | A current read and estimate through the Atlantic adapter. Admission still checks state when reserving. |
| Persisted admission or delivery result | Request lifecycle, machine-readable reason and an optional native hash. An admission rejection before signature can have neither hash nor receipt. |
| Chain receipt | The canonical included result for the exact hash and transaction type after the confirmation window. |
| Settlement evidence | Confirms the payer and effective charged amount for reporting. SponsorWatch includes only reconciled charges from the native payer in sponsor expenditure. |

Vercel's scheduled reconciliation and request reads update pending states. The MCP evidence route uses the stored snapshot and supports inspectable agent workflows. The documented protocol fixture is useful for codec compatibility, the hosted workflow verifies persistence and integration, and the boundary script requires funded Atlantic execution to generate the submission's confirmed receipts. [Settlement](packages/service/src/settlement.ts) · [Activity aggregation](packages/service/src/activity.ts) · [Test report](TEST_REPORT.md) · [Submission proof](SUBMISSION_PROOF.md)
