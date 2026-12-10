import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createLocalSigner } from '@sponsoros/pharos';
import type { Hex, NativeTransaction } from '@sponsoros/pharos';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { recoverSender, senderDigest } from '../../pharos-wire/src/index.js';
import { runCommand } from '../src/commands.js';

const origin = 'https://example.sponsoros.invalid';
const target = '0x0000000000000000000000000000000000001000';
const payer = '0x0000000000000000000000000000000000002000';
let directory: string;

beforeAll(async () => { directory = await mkdtemp(join(tmpdir(), 'sponsoros-cli-transport-')); });
afterAll(async () => { if (directory) await rm(directory, { recursive: true }); });

it('uses safe origins and rejects credentialed redirects', async () => {
  const transport = vi.fn<typeof fetch>().mockRejectedValue(new Error('Unexpected redirect'));
  await expect(runCommand(['health', '--url', 'http://public.example'], {}, transport)).rejects.toMatchObject({ code: 'INVALID_URL' });
  await expect(runCommand(['health', '--url', 'https://user:password@public.example'], {}, transport)).rejects.toMatchObject({ code: 'INVALID_URL' });
  await expect(runCommand(['health', '--url', origin], {}, transport)).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  expect(transport.mock.calls).toHaveLength(1);
  expect(transport.mock.calls[0]?.[1]).toMatchObject({ redirect: 'error' });
});

it('prints only typed recovery details from a failed preparation', async () => {
  const requestId = randomUUID();
  const idempotencyKey = randomUUID();
  const server = createServer((_request, response) => {
    response.writeHead(409, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ error: {
      code: 'NO_ACTIVE_POLICY', message: 'Activate a sponsorship policy to continue.',
      details: { requestId, idempotencyKey: 'upstream-value', diagnostic: 'internal information' },
    } }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (typeof address !== 'object' || !address) throw new Error('Expected a loopback listener.');
    const transactionPath = join(directory, 'denied.json');
    await writeFile(transactionPath, JSON.stringify({ sender: target, to: target, data: '0x42cbb15c' }));
    const args = ['--import', 'tsx', fileURLToPath(new URL('../src/cli.ts', import.meta.url)), 'sponsor', 'prepare',
      '--transaction', transactionPath, '--idempotency-key', idempotencyKey];
    const env = {
      SPONSOROS_BASE_URL: 'http://127.0.0.1:' + address.port,
      SPONSOROS_PROJECT_ID: randomUUID(), SPONSOROS_API_KEY: 'fixture-key',
    };
    const result = await promisify(execFile)(process.execPath, args, { env, timeout: 5_000 })
      .catch((error: Error & { code: number; stderr: string }) => error);
    expect(result).toMatchObject({ code: 1, stdout: '' });
    expect(JSON.parse(result.stderr)).toEqual({ error: {
      code: 'NO_ACTIVE_POLICY', message: 'Activate a sponsorship policy to continue.', status: 409,
      details: { requestId, idempotencyKey },
    } });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it('attaches an external native signature and checks status and wait commands', async () => {
  const project = randomUUID();
  const request = randomUUID();
  const hash = '0x' + 'ab'.repeat(32);
  const fixture = { id: request, status: 'confirmed', hash };
  const signaturePath = join(directory, 'signature.json');
  const signature = { r: '0x' + '11'.repeat(32), s: '0x' + '22'.repeat(32), yParity: 0 };
  await writeFile(signaturePath, JSON.stringify(signature));
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ request: fixture }, { status: 202 }))
    .mockImplementation(async () => Response.json({ request: fixture }));
  const env = { SPONSOROS_BASE_URL: origin, SPONSOROS_API_KEY: 'fixture-key', SPONSOROS_PROJECT_ID: project };

  await expect(runCommand(['sponsor', 'attach', '--request', request, '--signature', signaturePath], env, fetcher)).resolves.toMatchObject({
    body: { request: fixture },
  });
  for (const command of [['sponsor', 'status'], ['sponsor', 'wait'], ['watch']]) {
    await expect(runCommand([...command, '--request', request], env, fetcher)).resolves.toMatchObject({ body: fixture });
  }
  const first = new Request(fetcher.mock.calls[0]![0], fetcher.mock.calls[0]![1]);
  expect(first.url).toBe(origin + '/api/v1/projects/' + project + '/requests/' + request + '/signature');
  expect(first.method).toBe('POST');
  expect(await first.json()).toEqual({ signature });
});

it('prepares and sends a signature recoverable to the configured Atlantic sender', async () => {
  const privateKey = ('0x' + randomBytes(32).toString('hex')) as Hex;
  const sender = createLocalSigner(privateKey).address;
  const request = randomUUID();
  const idempotencyKey = randomUUID();
  const native: NativeTransaction = {
    chainId: 688689, nonce: '1', gasLimit: '22000', maxFeePerGas: '1', maxPriorityFeePerGas: '0',
    to: target, data: '0x12345678', value: '0', payer, payerData: '0x',
  };
  const path = join(directory, 'call.json');
  await writeFile(path, JSON.stringify({ sender, to: native.to, data: native.data, value: native.value }));
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ request: { id: request, status: 'prepared' }, transaction: native, senderDigest: senderDigest(native) }))
    .mockResolvedValueOnce(Response.json({ request: { id: request, status: 'submitted' } }, { status: 202 }));
  const env = {
    SPONSOROS_BASE_URL: origin, SPONSOROS_PROJECT_ID: randomUUID(), SPONSOROS_API_KEY: 'fixture-key',
    SPONSOROS_SPONSOR_ADDRESS: payer, ATLANTIC_SENDER_PRIVATE_KEY: privateKey,
  };
  const args = ['sponsor', 'send', '--transaction', path, '--idempotency-key', idempotencyKey];
  await expect(runCommand(args, env, fetcher)).resolves.toMatchObject({ body: { id: request, status: 'submitted' } });
  const [first, second] = fetcher.mock.calls.map(([input, init]) => new Request(input, init));
  expect(first?.headers.get('idempotency-key')).toBe(idempotencyKey);
  expect(first?.url).toMatch(/\/requests$/);
  expect(second?.url).toMatch(/\/signature$/);
  const { signature } = await second!.json();
  expect((await recoverSender(native, signature)).toLowerCase()).toBe(sender.toLowerCase());

  await writeFile(path, JSON.stringify({ sender: target, to: native.to, data: native.data }));
  await expect(runCommand(args, env, fetcher)).rejects.toMatchObject({ code: 'SIGNER_MISMATCH' });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('preserves the result of a write when the session close request fails', async () => {
  const token = 'sponsoros_session=' + 'a'.repeat(43);
  const project = { id: randomUUID() };
  const account = { id: randomUUID(), email: randomUUID() + '@example.com' };
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ role: 'operator', account }, { status: 201, headers: { 'set-cookie': token + '; Secure; HttpOnly' } }))
    .mockResolvedValueOnce(Response.json({ project }, { status: 201 }))
    .mockRejectedValueOnce(new Error('Connection dropped'));
  const password = randomUUID();
  const env = { SPONSOROS_BASE_URL: origin, SPONSOROS_EMAIL: account.email, SPONSOROS_PASSWORD: password };

  await expect(runCommand(['project', 'create', '--name', 'CLI test'], env, fetcher)).resolves.toEqual({ body: { project }, exitCode: 0 });
  const [login, write, logout] = fetcher.mock.calls.map(([input, init]) => new Request(input, init));
  expect(login?.url).toBe(origin + '/api/v1/sessions');
  await expect(login?.json()).resolves.toEqual({ email: account.email, password });
  expect(write?.method).toBe('POST');
  expect(write?.headers.get('cookie')).toBe(token);
  expect(logout?.method).toBe('DELETE');
});

it('requires the account identity in a successful sign-in response', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ role: 'operator' }, {
    status: 201, headers: { 'set-cookie': 'sponsoros_session=' + 'a'.repeat(43) + '; Secure; HttpOnly' },
  }));
  const env = { SPONSOROS_BASE_URL: origin, SPONSOROS_EMAIL: randomUUID() + '@example.com', SPONSOROS_PASSWORD: randomUUID() };

  await expect(runCommand(['session'], env, fetcher)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
