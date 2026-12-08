# Deploy SponsorOS

## Local and hosted app

Run `npm ci` and `npm run dev` for the local project. For a production-mode check, run `npm run build` followed by `npm run dev -- --production` to reuse the local database runner.

Import `render.yaml` as a Blueprint using the authorized TS-mfon GitHub repository. Render runs the Node web service and supplies the PostgreSQL connection string. Set the operator password in Render's secret environment settings. Check `/api/v1/health` and `/api/v1/readiness` before publishing the judge URL. Use `SPONSOROS_ORIGIN` for a custom HTTPS host. The free service resumes from idle and the database follows Render's retention policy. [Render free tier](https://render.com/docs/free)

## Atlantic setup

1. Register your own A/B/C addresses through the campaign and obtain the organizer's activation and sponsor provisioning details. Use an authorized dedicated Atlantic RPC. Record the address activation and initial balances from that endpoint. [Registration](https://forms.gle/7hU3vY5B9r3NMEKi7)
2. Set the live settings in a secure server environment. Start from `.env.example`. `SPONSOROS_PROVISIONING` is a JSON descriptor based on the published procedures for your deployment, with these fields.

| Field | Required input |
| --- | --- |
| `source` | HTTPS source for the confirmed runtime rules. |
| `activation` | Contract `address`, a single `abi` view declaration taking the wallet address, and `field` if the boolean is inside a tuple or multi-result response. |
| `vault` | Contract `address`, a single `abi` view declaration taking the payer address, `lockedField`, optional `maxFeeField` and `pendingWithdrawalField`, plus `minimumLockedBalanceWei`. Use named tuple members or zero-based result indexes. |
| `settlementBasis` | The verified charging basis, `gasUsed` or `gasLimit`. |
| `authorizationGas` | Measured authorization overhead for the deployed sponsor, as an unsigned decimal gas amount. |

If the organizer supplies a different read interface, implement it at the provisioning adapter and verify it on Atlantic before enabling the live runtime.

3. Compile and deploy the owned contract pair. The deploy command writes addresses and receipt hashes under `evidence/`.

```sh
npm run build:packages
forge build --root contracts
npm run deploy:atlantic
```

4. Fund the deployed payer through the organizer-verified Registry procedure. Configure its address and the reference app address. Create an operator project, publish a policy, issue a project API key and run the SDK example. Use a verified explicit gas cap for the A/B/C script.

```sh
npm run verify:atlantic
```

5. For the public demo, set `SPONSOROS_DEMO_PROJECT_ID` to an operator-controlled project ID and supply the pre-activated demo sender in `SPONSOROS_DEMO_PRIVATE_KEY`. Publish a policy with that single wallet, `setPositive(uint256)` on the deployed PositiveCounter, the project call count and gas limits. The adapter enforces a maximum of 20 reservations per UTC day and sets a lifetime cap of 100 or less. Confirm readiness and execute the public workflow with a separate visitor session.
