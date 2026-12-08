# SponsorOS HTTP API

All routes are below `/api/v1`. JSON write requests use `Content-Type: application/json`. Project SDK clients send a project-scoped bearer key. The operator and guided demo use a session cookie and same-origin writes.

| Method and path | Request or purpose |
| --- | --- |
| GET `/health` | Database-backed health check. |
| GET `/readiness` | Operator, live and demo capabilities with provisioning gaps. |
| GET `/session` | Current role. |
| POST / DELETE `/sessions` | Sign in with `{ "password": "…" }` or clear the session. |
| POST `/demo` | Open an isolated demo project. |
| POST `/demo/execute` | Run the fixed live call under the demo policy and project cap. |
| GET / POST `/projects` | List projects or create with `name`, optional `description` and `dappUrl`. |
| GET / PATCH `/projects/{id}` | Read or update project details. Set `archived` to archive a project. |
| GET / POST `/projects/{id}/policies` | List and create immutable versions using `{ policy }`. |
| POST `/projects/{id}/policies/validate` | Validate `{ policy }` and return field errors. |
| POST `/projects/{id}/policies/{version}/activate` | Activate a policy version. |
| POST `/projects/{id}/pause` | Set `{ paused }`. |
| GET / POST `/projects/{id}/keys` | List key metadata or issue a key with `{ name }`. |
| DELETE `/projects/{id}/keys/{keyId}` | Revoke a project key. |
| GET / POST `/projects/{id}/simulations` | List results or run selected `scenarios` with an optional `policy`. |
| GET `/activity` | Receipt records and totals. Filters include `project`, `wallet`, `contract`, `status`, `from`, `to` and `cursor`. |
| GET `/projects/{id}/audit` | Project audit records for the session owner. |

## Native sponsorship

`POST /projects/{id}/eligibility` accepts `{ transaction: { sender, to, data, value, gasLimit?, maxFeePerGas?, maxPriorityFeePerGas? } }`. The response includes `eligible`, `code`, `message` and optional evidence. Gas and amount fields use unsigned decimal strings.

`GET /projects/{id}/quotas?wallet=0x…` returns limits and a sourced allowance snapshot. `source: "unavailable"` means the request has no verified live allowance to report.

`POST /projects/{id}/requests` accepts the same transaction body with an `Idempotency-Key` header. Its response contains `request`, the prepared native `transaction` and `senderDigest`. Sign that digest and send `{ signature: { r, s, yParity } }` to `POST /projects/{id}/requests/{requestId}/signature`. `GET /projects/{id}/requests/{requestId}` returns the current request, receipt, explorer URL and settlement evidence when available.

Errors use `{ error: { code, message, details? } }`. Typical codes are `NO_ACTIVE_POLICY`, `APP_REVERT`, `GAS_CAP`, `ACTIVATION_REQUIRED`, `NONCE_RESERVED`, `IDEMPOTENCY_CONFLICT` and `LIVE_UNAVAILABLE`. A confirmed application revert and a rejected request are distinct lifecycle outcomes.
