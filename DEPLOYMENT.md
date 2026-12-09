# Deploy SponsorOS

## Vercel production

SponsorOS runs on Vercel at `https://sponsoros-lime.vercel.app`. Use the Next.js framework, Node 26, `apps/web` as Root Directory and include the workspace outside that directory. Install from the workspace root with `MONGOMS_DISABLE_POSTINSTALL=1 npm ci` and run `npm run build:packages --prefix ../.. && npm run build` from the web directory.

Set `MONGODB_URI` as a sensitive production variable with access to `MONGODB_DB` (default `sponsoros`). Set `CRON_SECRET` as a sensitive variable. For a fixed HTTPS host, set `SPONSOROS_ORIGIN`. Redeploy after updating secrets, then check `/api/v1/health` and `/api/v1/readiness`. New users sign up at `/workspace/signup`. MongoDB creates the unique email index at service startup.

Projects from the shared-login release retain their legacy owner in MongoDB. To transfer one, verify the intended owner, revoke old project keys and update that project's `owner_key` to the account ID from `GET /api/v1/session`.

## Atlantic setup

1. Set `ATLANTIC_RPC_URL` to an Atlantic HTTPS endpoint. Pharos’s public RPC supports contract deployment and low-volume reads and writes. Use a dedicated Atlantic RPC for the campaign boundary run. Register your own A/B/C addresses and obtain the organizer’s activation and Sponsor Registry instructions. [Atlantic RPC](https://docs.pharos.xyz/getting-started/network/atlantic-testnet.md) · [Registration](https://forms.gle/7hU3vY5B9r3NMEKi7)
2. Set the live settings in a secure server environment. Start from `.env.example`. `SPONSOROS_PROVISIONING` is a JSON descriptor based on the published procedures for your deployment, with these fields.

| Field | Required input |
| --- | --- |
| `source` | HTTPS source for the confirmed runtime rules. |
| `activation` | Contract `address`, a single `abi` view declaration taking the wallet address, and `field` if the boolean is inside a tuple or multi-result response. |
| `vault` | Contract `address`, a single `abi` view declaration taking the payer address, `lockedField`, optional `maxFeeField` and `pendingWithdrawalField`, plus `minimumLockedBalanceWei`. Use named tuple members or zero-based result indexes. |
| `settlementBasis` | The verified charging basis, `gasUsed` or `gasLimit`. |
| `authorizationGas` | Measured authorization overhead for the deployed sponsor, as an unsigned decimal gas amount. |

If the organizer supplies a different read interface, implement it at the provisioning adapter and verify it on Atlantic before enabling the live runtime.

3. Compile and deploy the owned contract pair with a funded operator wallet. The deploy command checks chain ID and gas exposure, records transaction hashes as they are submitted, and resumes those hashes on retry. Set `SPONSOROS_SPONSOR_ADDRESS` and `SPONSOROS_REFERENCE_APP` from the confirmed addresses. [Deployment evidence](evidence/atlantic-deployment.json)

```sh
npm run build:packages
forge build --root contracts
npm run deploy:atlantic
```

4. Fund the deployed payer through the organizer-verified Registry procedure. Configure its address and the reference app address. Use QuotaGuard's `setProjectLifetimeLimit` to confirm a positive limit for the approved project. This delegates policy and pause writes paid by the managed operator signer, so allocate it only to a trusted account. When the project queues publication, SponsorOS reads and records this grant after verifying the vault and project allocation. Users manage their policies through the workspace. Use a verified explicit gas cap for the A/B/C script.

```sh
npm run verify:atlantic
```

5. Use **Save and activate** or **Activate saved version** in SponsorFlow. The deployment checks the vault and the project's confirmed allocation before signing. Use **Check publication** to check an already submitted transaction. After the version is active, use SponsorSim to check the target, calldata and sender. Run `sponsoros verify --live --project <id> --transaction live-call.json` with your owned accounts, then check the receipt and settled spend in SponsorWatch. [CLI instructions](packages/cli/README.md)

Hosted operators can queue a specific version on behalf of a project at `POST /api/v1/publish-policies`. Use the project's delegated bearer key, `CRON_SECRET` in the `X-SponsorOS-Operations-Key` header and a JSON body with the exact `projectId` and `version`. The route records the request for the project and the action appears in its audit history. Keep both credentials in your secret manager.

An explicit `live_sponsorship: false` records an operator withdrawal. An existing on-chain allocation cannot override that decision through queued publication. Use the on-chain project pause when withdrawing sponsorship to stop existing approvals.
