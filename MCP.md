# SponsorOS MCP

Connect an MCP client to `https://sponsoros-lime.vercel.app/mcp/<project-id>` with the selected project's SponsorOS API key. The endpoint uses stateless Streamable HTTP with the current MCP protocol and 2025 Streamable HTTP clients. [MCP TypeScript serving guide](https://ts.sdk.modelcontextprotocol.io/v2/serving/http)

## Connect with Codex

1. Open your SponsorOS project. Copy its project ID and create a dedicated integration key in SponsorHub.
2. Set the key in your shell or secret manager. In a Bash shell, this reads it without displaying it or putting it in shell history.

   ```bash
   read -r -p 'SponsorOS project ID: ' SPONSOROS_PROJECT_ID
   read -rs -p 'SponsorOS API key: ' SPONSOROS_API_KEY
   printf '\n'
   export SPONSOROS_API_KEY
   ```

3. Add the server and start Codex from the shell that has the key available.

   ```bash
   codex mcp add sponsoros \
     --url "https://sponsoros-lime.vercel.app/mcp/$SPONSOROS_PROJECT_ID" \
     --bearer-token-env-var SPONSOROS_API_KEY
   codex
   ```

For another Streamable HTTP client, set `Authorization: Bearer <project-api-key>` using its secret configuration. SponsorHub key revocation applies to the endpoint on the next request.

## Tools

| Tool | Input | Result |
| --- | --- | --- |
| `get_readiness` | None | Atlantic configuration and provisioning blockers. |
| `get_project` | None | Workspace details and the active or pending policy version. |
| `list_policies` | None | Saved rule versions and any confirmed publication hashes. |
| `preview_policy` | `version`, `transaction` | Draft policy evaluation for the proposed call. |
| `check_eligibility` | `transaction` | Eligibility through the active policy and configured Atlantic preflight. |
| `get_quota` | Optional `wallet` | Project or wallet limits and on-chain usage when available. |
| `get_transaction` | `requestId` | Stored sponsorship status, receipt and fee evidence. Use the request ID returned by SponsorKit. |

`transaction` accepts `sender`, `to` and `data` as hexadecimal strings and optional `value`, `gasLimit`, `maxFeePerGas` and `maxPriorityFeePerGas` as unsigned decimal strings. A draft preview evaluates the selected rules against your input. Live preflight depends on a published policy and funded sponsor configuration.

The project in the URL fixes the scope of every call. Transaction lookups return the latest stored result. Use [SponsorKit](SDK_DOCUMENTATION.md) to sign, submit or refresh a transaction against Atlantic.

## Verify the endpoint

With the same shell configuration, list tools through the protocol directly.

```bash
printf 'Authorization: Bearer %s\n' "$SPONSOROS_API_KEY" | \
  curl --fail-with-body --silent --show-error \
    -H @- \
    -H 'Accept: application/json, text/event-stream' \
    -H 'Content-Type: application/json' \
    -H 'MCP-Protocol-Version: 2025-11-25' \
    --data '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' \
    "https://sponsoros-lime.vercel.app/mcp/$SPONSOROS_PROJECT_ID"
```

Test the transport and project authorization locally with the isolated MongoDB fixture.

```bash
npm run build:packages
npx vitest run packages/mcp/test/route.test.ts
```
