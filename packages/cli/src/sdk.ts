import { SponsorOS, createLocalSigner } from '@sponsoros/pharos';
import type { Hex, TransactionRequest } from '@sponsoros/pharos';
import { CliApi, CliError, address, text } from './api.js';

export function transactionRequest(input: Record<string, unknown>): TransactionRequest {
  const to = address(input.to, 'Transaction destination');
  const data = text(input.data, 'transaction calldata');
  if (!/^0x(?:[a-f0-9]{2}){4,}$/i.test(data)) {
    throw new CliError('Transaction calldata must be hex with a function selector.', 'INVALID_INPUT');
  }
  const request: TransactionRequest = { to, data: data as Hex };
  for (const field of ['value', 'gasLimit', 'maxFeePerGas', 'maxPriorityFeePerGas'] as const) {
    if (input[field] === undefined) continue;
    const value = text(input[field], 'transaction ' + field);
    if (!/^(0|[1-9][0-9]*)$/.test(value)) {
      throw new CliError('Transaction ' + field + ' must be an unsigned decimal string.', 'INVALID_INPUT');
    }
    request[field] = value;
  }
  return request;
}

export function sender(env: NodeJS.ProcessEnv) {
  const key = text(env.ATLANTIC_SENDER_PRIVATE_KEY, 'ATLANTIC_SENDER_PRIVATE_KEY');
  if (!/^0x[a-fA-F0-9]{64}$/.test(key)) {
    throw new CliError('ATLANTIC_SENDER_PRIVATE_KEY must be a 32-byte hex key.', 'INVALID_CREDENTIALS');
  }
  try {
    return createLocalSigner(key as Hex);
  } catch {
    throw new CliError('ATLANTIC_SENDER_PRIVATE_KEY is not a valid signing key.', 'INVALID_CREDENTIALS');
  }
}

export function sponsorKit(api: CliApi, project: string, apiKey: string, env: NodeJS.ProcessEnv, fetcher?: typeof fetch) {
  return new SponsorOS({
    baseUrl: api.baseUrl,
    projectId: project,
    apiKey,
    network: 'pharos-atlantic',
    sponsorAddress: env.SPONSOROS_SPONSOR_ADDRESS ? address(env.SPONSOROS_SPONSOR_ADDRESS, 'Sponsor address') : undefined,
    fetch: fetcher,
  });
}
