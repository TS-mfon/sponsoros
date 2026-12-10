# Pharos Atlantic technical research

Sources and public RPC observations checked December 8, 2026. The material below records protocol definitions, chain observations and remaining deployment inputs separately. [SponsorOS protocol](docs/PROTOCOL.md)

## Network and runtime

| Parameter | Verification |
| --- | --- |
| Network and chain | Pharos Atlantic Testnet, chain ID `688689`. The public RPC returned `0xa8231` for `eth_chainId`. [Network documentation](https://docs.pharos.xyz/getting-started/network/atlantic-testnet.md) |
| Public transport | `https://atlantic.dplabs-internal.com`. Pharos documents 500 requests per five minutes and at most 64 pending transactions per address. [Network documentation](https://docs.pharos.xyz/getting-started/network/atlantic-testnet.md) |
| Dedicated transport | ZAN and Alchemy document dedicated Atlantic transport. Verify that your provider retains the `0x53` transaction and receipt fields before using it for settlement. [ZAN](https://docs.pharos.xyz/tooling-and-infrastructure/rpc/zan.md) · [Alchemy](https://docs.pharos.xyz/tooling-and-infrastructure/rpc/alchemy.md) |
| Fuel and explorer | The campaign calls the gas token PHRS. Explorer transactions use `https://atlantic.pharosscan.xyz/tx/<hash>`. [Campaign rules](https://daffy-helicona-72b.notion.site/Build-Gasless-on-Pharos-Developer-Challenge-42be6346f1e880538bc4d1da4389ca72) · [Explorer](https://atlantic.pharosscan.xyz) |
| Protocol versions | The campaign names v18.0 as its technical baseline. The version map assigns Atlantic v18 to epoch 18911 and v19 to epoch 19577. The v19 release retains `0x53`. The public `web3_clientVersion` result observed here was `portal/1.0.0`, the gateway identifier. [Version map](https://github.com/PharosNetwork/resources/blob/3e306cdfa7a26d2bc825993ae491ec9ec6638526/atlantic.version) · [v18 release](https://github.com/PharosNetwork/resources/releases/tag/v0.18.1) · [v19 release](https://github.com/PharosNetwork/resources/releases/tag/v0.19.0) |

## Native signing and receipt evidence

The pinned Pharos proposal defines the `0x53` type byte and a 14-field RLP payload. The sender signs the type byte plus the first 11 fields. The sender signature covers payer information and the intended call. The proposal includes a deterministic raw transaction, signing digest, signature and transaction hash. The SponsorOS codec tests reproduce that vector and verify canonical integer and signature encoding. [Pharos proposal](https://github.com/PharosNetwork/pharos-proposal/blob/64682a4369f17d061ebabb3bc8e3eddc4a39bb46/proposals/sponsored_transaction.md) · [Codec tests](packages/pharos-wire/test/native.test.mjs)

Read-only RPC queries confirmed both historical transactions below. The receipt hash and block hash were compared with canonical transaction inclusion. The fixture reconstruction recovers the sender and compares its encoded hash with the published hash.

| Fixture | Canonical block | Observed receipt |
| --- | --- | --- |
| FaucetSponsor | `34130885` with one transaction | Type `0x53`, success, signed gas limit `54000`, receipt gas used `41995`, effective price `1000000000` wei. The transaction and receipt payer fields both named `0x0873e89858d3b08da1b7bd63a8846a12ffdb1356`. [Receipt](https://atlantic.pharosscan.xyz/tx/0xdf7effa6cf87895f4956df3d1e2605d39351b17a35627bec7c1f48644ca48c3d) |
| TargetedSponsor | `31731334` with one transaction | Type `0x53`, success, signed gas limit `200000`, receipt gas used `36050`, effective price `1000000000` wei. The transaction and receipt payer fields both named `0x78e4f60a08118f57b63f063bac296cc38a4ada66`. [Receipt](https://atlantic.pharosscan.xyz/tx/0xb5901368b444bd9ef84daf6625571ad92e657330682c7284f3fa440b3ca32fe6) |

For the FaucetSponsor example, `eth_getBalance` returned `94942741162694967445` wei for the sender at blocks `34130884` and `34130885`. The single-transaction block, zero transfer value and unchanged sender balance support its gasless sender behavior. A verified Registry balance delta or per-payer settlement record is needed to quantify the sponsor's actual charge. These are historical campaign fixtures. The submission checklist tracks the separate SponsorOS-powered receipts. [JSON-RPC methods](https://docs.pharos.xyz/api-and-sdk/json-rpc-methods.md) · [SponsorOS submission evidence](SUBMISSION_PROOF.md)

Reproduce the local encoding comparisons with `npm ci` and `npm run test:wire`. Read one of the historical receipts directly with the public RPC.

```sh
curl --fail --silent --show-error https://atlantic.dplabs-internal.com \
  -H 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","id":1,"method":"eth_getTransactionReceipt","params":["0xdf7effa6cf87895f4956df3d1e2605d39351b17a35627bec7c1f48644ca48c3d"]}'
```

## Application and contract compatibility

The proposal defines `willPay((uint256,address,uint64,uint64,uint256,uint256,(address,uint256,bytes)[],bytes))`. The locally computed selector is `0x1e0cf379`. The draft specifies a non-static authorization call from the recovered sender with one call and the original `payerData`. QuotaGuard implements that selector with a `view` function and declares ERC-165 support for the payer interface. The local tests establish Solidity behavior against constructed contexts. A funded native test establishes that the deployed Registry and runtime accept that contract. [Contract authorization draft](https://github.com/PharosNetwork/pharos-proposal/blob/64682a4369f17d061ebabb3bc8e3eddc4a39bb46/proposals/sponsored_transaction.md#contract-payer-authorization) · [Payer interface](contracts/src/ISponsor.sol) · [Foundry tests](contracts/test/QuotaGuard.t.sol)

The documentation's simple call uses Atlantic Multicall3 at `0xcA11bde05977b3631167028862bE2a173976CA11`. The selector `0x42cbb15c` for `getBlockNumber()` returned an encoded block number through `eth_call` on the public RPC. SponsorSim applies the project's saved rules to this call. The live submission script uses the self-deployed `PositiveCounter` to check original sender identity and application revert handling. [Workspace call fixture](apps/web/lib/atlantic-example.ts) · [Reference contract](contracts/src/PositiveCounter.sol) · [Atlantic verification script](scripts/verify-atlantic.ts)

Pharos documents Solidity development via Foundry. Its maintained example repository covers ordinary EVM transactions. SponsorKit uses the verified raw native digest format together with an explicit `signDigest` adapter for the original sender. [Foundry guide](https://docs.pharos.xyz/developer-guide/foundry.md) · [Maintained transactions examples](https://github.com/PharosNetwork/examples/tree/f08e921b7643f3ecfa5f388b8508778daa93b97a/transaction) · [SDK guide](SDK_DOCUMENTATION.md)

## Runtime bindings and settlement

| Input | Source and verification boundary |
| --- | --- |
| Sender activation | The campaign requires one on-chain activation and describes pre-activated assigned roles. Obtain the procedure and deployed boolean read binding from the challenge organizers. [Campaign rules](https://daffy-helicona-72b.notion.site/Build-Gasless-on-Pharos-Developer-Challenge-42be6346f1e880538bc4d1da4389ca72) · [Registration](https://forms.gle/7hU3vY5B9r3NMEKi7) |
| Registry funding | The draft describes `lock` and `lockFor`, the locked balance, the vault gas-price cap and pending withdrawals. Obtain the deployed Registry address, ABI, funding minimum and funding procedure for the live run. [Proposal funding rules](https://github.com/PharosNetwork/pharos-proposal/blob/64682a4369f17d061ebabb3bc8e3eddc4a39bb46/proposals/sponsored_transaction.md#transaction-validity) |
| Charging basis | The native sponsorship proposal calculates the fee obligation from `gasUsed`. The general Pharos gas-model document describes inclusion charging by `gasLimit`. Configure the basis confirmed for the deployed sponsorship runtime and reconcile it against the actual receipt and vault or sender balance evidence. [Sponsored gas accounting draft](https://github.com/PharosNetwork/pharos-proposal/blob/64682a4369f17d061ebabb3bc8e3eddc4a39bb46/proposals/sponsored_transaction.md#gas-accounting-state-transition) · [General Pharos gas model](https://docs.pharos.xyz/getting-started/gas-model.md) |
| Rejected transactions | The proposal specifies rejection before canonical inclusion for funding or authorization failure. The campaign describes an included rejection that may charge the sender. The service can represent both provider rejection without a receipt and a failure receipt with the sender as payer. [Proposal validity](https://github.com/PharosNetwork/pharos-proposal/blob/64682a4369f17d061ebabb3bc8e3eddc4a39bb46/proposals/sponsored_transaction.md#transaction-validity) · [Campaign fee cases](https://daffy-helicona-72b.notion.site/Build-Gasless-on-Pharos-Developer-Challenge-42be6346f1e880538bc4d1da4389ca72) · [Settlement reader](packages/service/src/settlement.ts) |

The adapter takes the verified activation and vault read bindings, funding threshold, fee basis and measured payer authorization gas through a deployment descriptor. It uses the receipt, exact block membership and historical state for settlement. If a shared block lacks per-payer settlement evidence, fee attribution remains unresolved. [Provisioning schema](packages/service/src/provisioning.ts) · [Deployment](DEPLOYMENT.md#atlantic-setup)

## Hosted verification

The deployed product verified private workspaces, project key scope, valid and invalid draft previews, the SDK package and scoped MCP methods against the hosted API. The observed hosted project recorded version 1 as queued with no active version or publication hash. Public readiness reported dedicated RPC, verified activation, Registry and settlement configuration, and funded QuotaGuard as remaining prerequisites. The challenge requires independent confirmed receipts from SponsorOS, including the successful Account B control. [Hosted release evidence](evidence/tests/workflow-production.txt) · [Readiness](https://sponsoros-lime.vercel.app/api/v1/readiness) · [Submission proof](SUBMISSION_PROOF.md)

On December 9, 2026, the official public Atlantic RPC confirmed the QuotaGuard and PositiveCounter deployment transactions. Read-only calls verified the QuotaGuard operator, issuer and support for the `0x1e0cf379` payer interface. The gateway returned historical balances, block-specific `eth_call` results and retained the native payer fields on the sampled warmup receipt. The active Registry contract, vault deposit requirement and native deduction basis still require the organizer's verified settings. [Deployment receipts](evidence/atlantic-deployment.json) · [Public RPC limits](https://docs.pharos.xyz/getting-started/network/atlantic-testnet.md)

On December 10, the campaign page referenced a Quickstart without publishing a link to it. The canonical contracts list omits an Atlantic Sponsor Registry address, and the documented `eth_getAccount` fields do not expose sender activation status. Pharos documents a 100-block `eth_getLogs` limit on rate-limited RPC endpoints. The public-RPC policy publisher searches recent event history in batches of up to 100 blocks and confirms candidate receipts against the saved policy calldata. [Campaign](https://daffy-helicona-72b.notion.site/Build-Gasless-on-Pharos-Developer-Challenge-42be6346f1e880538bc4d1da4389ca72) · [Canonical contracts](https://docs.pharos.xyz/getting-started/canonical-contracts.md) · [JSON-RPC methods and limits](https://docs.pharos.xyz/api-and-sdk/json-rpc-methods.md#notes)

The hosted workspace serves the confirmed policy v3 and its on-chain quota. A packed SDK consumer used production HTTPS to validate the saved policy, retrieve three recorded `NONZERO_VALUE` rejections and retry one request with the same UUID. The matching call still returns `LIVE_UNAVAILABLE` on live eligibility. [Policy v3 receipt](evidence/atlantic-policy-v3.json) · [Current readiness](https://sponsoros-lime.vercel.app/api/v1/readiness)
