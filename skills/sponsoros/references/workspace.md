# SponsorOS workspace

## Set up a project

1. Create an account or sign in. The account opens its private workspace. [Create an account](https://sponsoros-lime.vercel.app/workspace/signup) · [Sign in](https://sponsoros-lime.vercel.app/workspace/login)
2. Choose **Create a project** in the overview or **New project** in SponsorHub. Enter the dApp name and optionally its URL. The project ID appears in **Project details**.
3. Open SponsorFlow and choose the eligible wallet addresses, allowed contracts and four-byte function selectors. Set daily and weekly wallet and project limits plus sponsorship fee and gas caps. Use the application ABI or verified calldata to identify the selector. Choose **Validate policy**, then **Save policy version**. A saved draft is an immutable version.
4. Open **Preview saved rules** or the version's **Preview** link. In SponsorSim, select the version and supply the public sender address, contract address, and calldata. **Preview policy** evaluates the saved rules. SponsorSim's live eligibility option uses the published policy and checks against Atlantic state when available.

## Publish and monitor

- In SponsorFlow, choose **Publish policy** for the desired saved version. If the sponsor is awaiting setup, the request stays queued. Use **Check publication** to see its progress. **Project details** shows the published version separately from draft and queue status.
- Use the **Activation transaction** link on the version to verify a confirmed publication. A **View submitted publication** link shows an outstanding publication transaction.
- In QuotaGuard, enter a public wallet address and check its allowance. The usage panel distinguishes configured policy limits from on-chain counters.
- In SponsorWatch, filter the project by wallet, contract, date, or status. Open the request for the original transaction receipt, explorer link, and any fee-settlement evidence.

## Connect a server application or MCP client

1. In SponsorHub, open **API keys** for the project and give the key a name. Copy the secret when it is displayed and save it in the integration's secret manager.
2. Open SponsorKit with that project selected. Use its SDK download and preview integration. Set the deployment origin, project ID, and corresponding API key in the trusted environment. [Integration guide](integration.md)
3. Revoke the project key in SponsorHub when replacing a credential or ending access.

An account session manages the project. The API key identifies just that project and is used by SDK and MCP clients.
