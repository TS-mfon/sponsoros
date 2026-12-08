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

Set `SPONSOROS_BASE_URL` to the HTTPS production origin, or pass `--url`. Provide `SPONSOROS_OPERATOR_PASSWORD` through a secret manager or the process environment for operator commands. Provide `SPONSOROS_API_KEY` for project SDK commands. Set `SPONSOROS_PROJECT_ID` or pass `--project`. The CLI opens and closes an operator session per command.

## Commands

| Command | Inputs and action |
| --- | --- |
| `health`, `readiness` | Check the hosted database and Atlantic configuration. |
| `session` | Sign in and read the current operator role. |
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

## Verify a deployment

```sh
sponsoros readiness --url https://sponsoros.example.com
sponsoros verify --url https://sponsoros.example.com
sponsoros verify --url https://sponsoros.example.com --live --policy live-policy.json --transaction live-call.json
```

`verify` uses your operator credential to create a project, validate and store a policy, exercise project and key isolation, inspect quota and activity, revoke its temporary project key, and archive its project. For actual sponsored execution, supply an activated and funded signing wallet, an eligible call in your authorized test environment, a policy for that call, and the expected sponsor address. A live run spends Atlantic resources only through that policy and call.

The report classifies each check as passed, failed, or blocked. Exit code `0` means all checks passed. Exit code `2` means the report contains a failure or a blocked live check. Exit code `1` means an individual command could not run.
