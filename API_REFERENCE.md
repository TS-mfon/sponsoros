# SponsorOS HTTP API

All routes are below `/api/v1`. JSON write requests use `Content-Type: application/json`. Project SDK clients send a project-scoped bearer key. Operators use a session cookie and same-origin writes.

| Method and path | Request or purpose |
| --- | --- |
| GET `/health` | Database-backed health check. |
| GET `/readiness` | Account access and deployment-level Atlantic provisioning status. |
| POST `/accounts` | Create an account and sign in with `{ "email": "…", "password": "…" }`. |
| GET `/session` | Current role and, for an operator session, its account profile. |
| POST / DELETE `/sessions` | Sign in with `{ "email": "…", "password": "…" }` or clear the session. |
| GET `/reconcile` | Process pending chain observations with the Vercel Cron bearer secret. |
| GET / POST `/projects` | List projects or create with `name`, optional `description` and `dappUrl`. |
| GET / PATCH `/projects/{id}` | Read or update project details. Set `archived` to archive a project. |
| GET / POST `/projects/{id}/policies` | List and create immutable versions using `{ policy }`. |
| POST `/projects/{id}/policies/validate` | Validate `{ policy }` and return field errors. |
| POST `/projects/{id}/policies/{version}/activate` | Activate a policy version. |
| POST `/projects/{id}/pause` | Set `{ paused }`. |
| GET / POST `/projects/{id}/keys` | List key metadata or issue a key with `{ name }`. |
| DELETE `/projects/{id}/keys/{keyId}` | Revoke a project key. |
| GET `/activity` | Receipt records and totals. Filters include `project`, `wallet`, `contract`, `status`, `from`, `to` and `cursor`. |
| GET `/projects/{id}/audit` | Project audit records for the session owner. |

Signup and sign-in return HTTP 201 with `{ role: "operator", account: { id, email } }` and an HttpOnly cookie. Signup requires a password of 12–128 characters. An existing normalized email returns `ACCOUNT_EXISTS`. Invalid sign-in credentials return `INVALID_CREDENTIALS`. Operator sessions see their own projects. Project API keys access a single project and remain separate from account credentials.

## Native sponsorship

`project.liveSponsorship` indicates provisioning for the hosted payer. Live execution also requires deployment readiness and a published policy. New projects can configure draft policies and API keys immediately.

`POST /projects/{id}/eligibility` accepts `{ transaction: { sender, to, data, value, gasLimit?, maxFeePerGas?, maxPriorityFeePerGas? } }`. The response includes `eligible`, `code`, `message` and optional evidence. Gas and amount fields use unsigned decimal strings.

`GET /projects/{id}/quotas?wallet=0x…` returns limits and a sourced allowance snapshot. `source: "unavailable"` means the request has no verified live allowance to report.

`POST /projects/{id}/requests` accepts the same transaction body with an `Idempotency-Key` header. Its response contains `request`, the prepared native `transaction` and `senderDigest`. Sign that digest and send `{ signature: { r, s, yParity } }` to `POST /projects/{id}/requests/{requestId}/signature`. `GET /projects/{id}/requests/{requestId}` returns the current request, receipt, explorer URL and settlement evidence when available.

Errors use `{ error: { code, message, details? } }`. Typical codes are `NO_ACTIVE_POLICY`, `APP_REVERT`, `GAS_CAP`, `ACTIVATION_REQUIRED`, `NONCE_RESERVED`, `IDEMPOTENCY_CONFLICT` and `LIVE_UNAVAILABLE`. A confirmed application revert and a rejected request are distinct lifecycle outcomes.
