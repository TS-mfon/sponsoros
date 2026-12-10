# SponsorOS CLI

Operate a hosted SponsorOS workspace and verify transactions on Pharos Atlantic. The CLI uses the production API and the same native signing code as SponsorKit.

## Build and install

```sh
npm ci
npm run build:packages
npm run build -w @sponsoros/cli
npm pack -w @sponsoros/cli
npm install --global ./sponsoros-cli-0.1.0.tgz
```

Node.js 22 or newer runs the packed CLI. Use `node packages/cli/dist/cli.js` to run directly from the checkout.

Set `SPONSOROS_BASE_URL` to the HTTPS production origin, or pass `--url`. Create an account on the site or run `sponsoros account create`. Set `SPONSOROS_EMAIL` and supply your personal `SPONSOROS_PASSWORD` through a secret manager or the process environment. The CLI opens and closes an account session per management command. For project SDK commands, supply `SPONSOROS_API_KEY` and set `SPONSOROS_PROJECT_ID` or pass `--project`.

## Commands

| Command | Inputs and action |
| --- | --- |
| `health`, `readiness` | Check the hosted database and Atlantic configuration. |
| `account create` | Create an account with the configured email and password. |
| `session` | Sign in with your account and read its ID and email. |
| `project list`, `project get` | List projects or read the selected project. |
| `project create`, `project edit` | Set `--name`, `--description`, or `--dapp-url`. Creation requires a name. |
| `project archive` | Archive the project and pause sponsorship. |
| `project restore` | Restore an archived project. Use `quota resume` to resume sponsorship. |
| `policy validate`, `policy create` | Validate or save the policy object in `--policy <file>`. |
| `policy list`, `policy activate` | List versions or activate `--version <number>`. |
| `quota get`, `quota pause`, `quota resume` | Read quota, optionally for `--wallet <address>`, or change the project pause state. |
| `key list`, `key create`, `key revoke` | List metadata, issue with `--name <label> --out <new-file>`, or revoke `--key <id>`. |
| `preflight` | Check `--transaction <file>` against the active policy and live provider. |
| `sponsor prepare` | Reserve for `--transaction <file>` with `--idempotency-key <key>` and return the native signing digest. |
| `sponsor attach` | Attach a native signature JSON object `{ r, s, yParity }` from `--signature <file>` to `--request <id>`. |
| `sponsor send` | Prepare, sign and send `--transaction <file>` with `--idempotency-key <key>`. |
| `sponsor status`, `sponsor wait`, `watch` | Read or wait for `--request <id>`. |
| `activity` | List receipts and totals with `--project`, `--wallet`, `--contract`, `--status`, `--from`, `--to`, and `--cursor` filters. |
| `audit` | Read project audit events. |
| `verify` | Exercise a disposable project on the selected deployment and produce a structured verification report. |

`key create` writes only the new key to the selected file with mode `0600`. Choose a path outside tracked source. The response includes metadata and the output path.

## Native transaction input

The JSON file contains `sender`, `to`, `data`, and optional `value`, `gasLimit`, `maxFeePerGas` and `maxPriorityFeePerGas`. Use complete addresses, hex calldata with the function selector, and unsigned decimal strings for quantities. For `sponsor send`, set `ATLANTIC_SENDER_PRIVATE_KEY` in the environment. The derived address must match `sender` when supplied. Set `SPONSOROS_SPONSOR_ADDRESS` to pin the expected payer. Retain the idempotency key across retries.

On an error, the CLI writes JSON to stderr. When `error.details.requestId` is present, pass it to `sponsor status --request <id>` to retrieve the request. For an interrupted preparation, retry with `error.details.idempotencyKey` when present and keep the same transaction input. `sponsor status`, `sponsor wait`, and `watch` exit with `0` when they retrieve a record. Read the returned `status` to distinguish `confirmed`, `reverted`, `rejected`, and `failed` outcomes.

## Verify a deployment

```sh
sponsoros readiness --url https://sponsoros.example.com
sponsoros verify --url https://sponsoros.example.com
sponsoros verify --url https://sponsoros.example.com --project <test-project-id>
sponsoros verify --url https://sponsoros.example.com --live --project <test-project-id> --transaction live-call.json
```

`verify` uses your account to create a disposable project, validate and store a policy, exercise project and key isolation, inspect quota and activity, revoke its temporary project key, and archive its project. You can pass `--policy` to validate your own policy in the disposable project.

Pass `--project` to also check an existing project's published Atlantic policy and current on-chain quota. These checks work when policy publication is available and native execution is pending. This mode leaves the selected project's policy, keys, and quota intact.

For actual sponsored execution, select a project you own with Atlantic sponsorship enabled and a published policy. Supply its ID explicitly along with an activated signing wallet, an authorized call, and `SPONSOROS_SPONSOR_ADDRESS`. The live check submits the call with a temporary key and revokes the key afterwards. The result includes the live project ID and the confirmed hash when available.

The report classifies each check as passed, failed, or blocked. Exit code `0` means all checks passed. Exit code `2` means the report contains a failure or a blocked live check. Exit code `1` means an individual command could not run.
