import { McpServer, type CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';

export type JsonObject = Record<string, unknown>;
export type ApiResult =
  | { ok: true; payload: JsonObject }
  | { ok: false; status: number; code: string; message: string };
export type ApiCall = (path: string, body?: JsonObject) => Promise<ApiResult>;

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const amount = z.string().max(78).regex(/^(0|[1-9][0-9]*)$/);
const transaction = z.object({
  sender: address.describe('Original sender address.'),
  to: address.describe('Target contract address.'),
  data: z.string().max(32_770).regex(/^0x(?:[0-9a-fA-F]{2}){4,}$/).describe('Hex calldata including the function selector.'),
  value: amount.optional(),
  gasLimit: amount.optional(),
  maxFeePerGas: amount.optional(),
  maxPriorityFeePerGas: amount.optional(),
}).strict();
const empty = z.object({}).strict();
const version = z.number().int().min(1).max(2_147_483_647);
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true };

function format(result: ApiResult): CallToolResult {
  const payload = result.ok ? result.payload : { error: { status: result.status, code: result.code, message: result.message } };
  return {
    content: [{ type: 'text', text: JSON.stringify(payload) }],
    structuredContent: payload,
    ...(!result.ok && { isError: true }),
  };
}

export function createTools(api: ApiCall, projectId: string, project: Extract<ApiResult, { ok: true }>) {
  const server = new McpServer({ name: 'SponsorOS', version: '0.1.0' });
  const root = `projects/${projectId}`;

  server.registerTool('get_readiness', {
    description: 'Check network configuration and current blockers for Atlantic sponsorship.', inputSchema: empty, annotations,
  }, async () => format(await api('readiness')));

  server.registerTool('get_project', {
    description: 'Read the authenticated project, its active policy version and pending publication.', inputSchema: empty, annotations,
  }, () => format(project));

  server.registerTool('list_policies', {
    description: 'List the project’s saved policy versions and their activation hashes when present.', inputSchema: empty, annotations,
  }, async () => format(await api(`${root}/policies`)));

  server.registerTool('preview_policy', {
    description: 'Evaluate a saved policy version against a proposed call using the draft rules, before any live checks.',
    inputSchema: z.object({ version, transaction }).strict(), annotations,
  }, async ({ version, transaction }) => format(await api(`${root}/policies/${version}/preview`, { transaction })));

  server.registerTool('check_eligibility', {
    description: 'Check a proposed call against the active policy and configured Atlantic preflight.',
    inputSchema: z.object({ transaction }).strict(), annotations,
  }, async ({ transaction }) => format(await api(`${root}/eligibility`, { transaction })));

  server.registerTool('get_quota', {
    description: 'Read project quota, optionally for a wallet, including confirmed on-chain usage when available.',
    inputSchema: z.object({ wallet: address.optional() }).strict(), annotations,
  }, async ({ wallet }) => format(await api(`${root}/quotas${wallet ? `?wallet=${wallet}` : ''}`)));

  server.registerTool('get_transaction', {
    description: 'Read a saved sponsorship request, receipt and fee evidence when present. Uses the request ID from SponsorKit.',
    inputSchema: z.object({ requestId: z.uuid() }).strict(), annotations,
  }, async ({ requestId }) => format(await api(`${root}/requests/${requestId}?refresh=false`)));

  return server;
}
