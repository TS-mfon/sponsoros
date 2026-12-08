import { createMcpHandler } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { createTools, type ApiCall, type ApiResult, type JsonObject } from './tools.js';

type ApiHandler = (request: Request) => Promise<Response>;

const apiBase = 'https://sponsoros.internal/api/v1/';
const projectIdSchema = z.uuid();
const bearer = /^Bearer so_[A-Za-z0-9_-]{43}$/;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function transportError(status: number, code: number, message: string, headers?: HeadersInit) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('Cache-Control', 'no-store');
  return Response.json({ jsonrpc: '2.0', id: null, error: { code, message } }, { status, headers: responseHeaders });
}

function authenticationError(status: number) {
  switch (status) {
    case 401:
      return transportError(401, -32001, 'A valid SponsorOS project API key is required.', { 'WWW-Authenticate': 'Bearer realm="SponsorOS"' });
    case 404:
      return transportError(404, -32004, 'The SponsorOS project is unavailable.');
    case 429:
      return transportError(429, -32029, 'The project API rate limit was reached.');
    default:
      return transportError(503, -32603, 'The SponsorOS project API is unavailable.');
  }
}

function projectApi(handleApi: ApiHandler, authorization: string, signal: AbortSignal): ApiCall {
  return async (path, body): Promise<ApiResult> => {
    try {
      const response = await handleApi(new Request(apiBase + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: authorization, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      }));
      const payload: unknown = await response.json().catch(() => null);
      if (response.ok && isObject(payload)) return { ok: true, payload };
      const upstream = isObject(payload) && isObject(payload.error) ? payload.error : undefined;
      const code = upstream?.code;
      const message = upstream?.message;
      if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(code) && typeof message === 'string' &&
          message.length <= 400 && !message.includes(authorization.slice(7))) {
        return { ok: false, status: response.status, code, message };
      }
      return { ok: false, status: response.ok ? 502 : response.status, code: 'API_UNAVAILABLE', message: 'SponsorOS could not complete the operation.' };
    } catch {
      return { ok: false, status: 503, code: 'API_UNAVAILABLE', message: 'SponsorOS could not complete the operation.' };
    }
  };
}

export function createSponsorMcp(handleApi: ApiHandler, canonicalOrigin?: string) {
  const allowedOrigin = canonicalOrigin ? new URL(canonicalOrigin).origin : undefined;
  return async (request: Request, projectId: string): Promise<Response> => {
    const origin = request.headers.get('Origin');
    if (origin !== null && origin !== (allowedOrigin ?? new URL(request.url).origin)) {
      return transportError(403, -32003, 'The request origin is not allowed.');
    }
    if (request.method !== 'POST' || request.headers.get('Mcp-Method') === 'subscriptions/listen') {
      return transportError(405, -32000, 'This endpoint accepts stateless MCP requests by POST.', { Allow: 'POST' });
    }
    const authorization = request.headers.get('Authorization');
    if (!authorization || !bearer.test(authorization)) return authenticationError(401);
    if (!projectIdSchema.safeParse(projectId).success) return authenticationError(404);

    const api = projectApi(handleApi, authorization, request.signal);
    const project = await api(`projects/${projectId}`);
    if (!project.ok) return authenticationError(project.status);
    if (!isObject(project.payload.project) || project.payload.project.id !== projectId) return authenticationError(503);

    const handler = createMcpHandler(() => createTools(api, projectId, project), {
      legacy: 'stateless', maxRequestBodySize: 65_536,
    });
    const reply = await handler.fetch(request);
    const headers = new Headers(reply.headers);
    headers.set('Cache-Control', 'no-store');
    return new Response(reply.body, { status: reply.status, statusText: reply.statusText, headers });
  };
}
