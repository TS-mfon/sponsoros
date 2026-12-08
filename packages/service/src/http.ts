import { z } from 'zod';
import { ServiceError } from './chain.js';

const maxBodyBytes = 65_536;

export function json(data: unknown, status = 200, headers?: HeadersInit) {
  const replyHeaders = new Headers(headers);
  replyHeaders.set('Cache-Control', 'no-store');
  return Response.json(data, { status, headers: replyHeaders });
}

export function noContent(headers?: HeadersInit) {
  const replyHeaders = new Headers(headers);
  replyHeaders.set('Cache-Control', 'no-store');
  return new Response(null, { status: 204, headers: replyHeaders });
}

export function notFound(): never {
  throw new ServiceError(404, 'ROUTE_NOT_FOUND', 'The requested API route could not be found.');
}

export function sameOrigin(request: Request, configuredOrigin?: string) {
  const expected = configuredOrigin ?? new URL(request.url).origin;
  if (request.headers.get('origin') !== expected) throw new ServiceError(403, 'INVALID_ORIGIN', 'This operation requires a same-origin request.');
}

export async function readBody<T extends z.ZodType>(request: Request, schema: T): Promise<z.output<T>> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new ServiceError(415, 'UNSUPPORTED_CONTENT_TYPE', 'Submit a JSON request body.');
  }
  const reader = request.body?.getReader();
  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (declaredLength > maxBodyBytes) throw new ServiceError(413, 'BODY_TOO_LARGE', 'The JSON request is too large.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader) {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.length;
      if (size > maxBodyBytes) {
        await reader.cancel();
        throw new ServiceError(413, 'BODY_TOO_LARGE', 'The JSON request is too large.');
      }
      chunks.push(chunk.value);
    }
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ServiceError(400, 'INVALID_JSON', 'The body is not valid JSON.');
  }
  return schema.parse(body);
}

export function errorResponse(error: unknown) {
  if (error instanceof ServiceError) {
    const headers = error.status === 401 ? { 'WWW-Authenticate': 'Bearer' } : undefined;
    return json({ error: { code: error.code, message: error.message, details: error.details } }, error.status, headers);
  }
  if (error instanceof z.ZodError) {
    const details = error.issues.map(({ path, message }) => ({ path, message }));
    return json({ error: { code: 'VALIDATION_ERROR', message: 'Check the request fields and try again.', details } }, 400);
  }
  console.error('[sponsoros] Request failed', error instanceof Error ? error.name : 'UnknownError');
  return json({ error: { code: 'INTERNAL_ERROR', message: 'The service could not complete the request.' } }, 500);
}
