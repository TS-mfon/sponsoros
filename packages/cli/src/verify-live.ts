import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { type CliApi, CliError, address, projectPath, record, text } from './api.js';
import { sender, sponsorKit, transactionRequest } from './sdk.js';

export type Check = { operation: string; status: 'passed' | 'failed' | 'blocked'; detail?: string };
type RunCheck = (operation: string, action: () => Promise<unknown>) => Promise<boolean>;
type BlockCheck = (operation: string, detail: string) => void;

export const liveOperations = [
  'SponsorFlow read published Atlantic policy',
  'QuotaGuard read live allowance',
  'SponsorSim run live preflight',
  'SponsorKit prepare and attach native signature',
  'SponsorKit verify idempotent submission',
  'SponsorWatch confirm native receipt',
  'SponsorWatch attribute settled sponsor fee',
] as const;

const operator = { auth: 'operator' } as const;
const hashPattern = /^0x[a-f0-9]{64}$/i;

interface LiveCheckOptions {
  projectId: string;
  transaction: Record<string, unknown>;
  env: NodeJS.ProcessEnv;
  fetcher?: typeof fetch;
}

async function checkPolicy(api: CliApi, projectId: string) {
  const path = projectPath(projectId);
  const project = record(record(await api.request(path, operator)).project);
  if (project.liveSponsorship !== true || project.archived !== false || project.paused !== false) {
    throw new CliError('Select an enabled, unpaused Atlantic test project.', 'LIVE_PROJECT_UNAVAILABLE');
  }
  const { policies } = record(await api.request(path + '/policies', operator));
  assert.ok(Array.isArray(policies));
  const active = policies.map((policy) => record(policy)).find((policy) => policy.version === project.activeVersion);
  if (!active || typeof active.activationHash !== 'string' || !hashPattern.test(active.activationHash)) {
    throw new CliError('Publish a policy to the Atlantic test project before verifying.', 'NO_ACTIVE_POLICY');
  }
}

export async function verifyPublication(api: CliApi, projectId: string, run: RunCheck) {
  if (!await run(liveOperations[0], () => checkPolicy(api, projectId))) return false;
  return run(liveOperations[1], async () => {
    const quota = record(await api.request(projectPath(projectId) + '/quotas', operator));
    assert.equal(quota.source, 'onchain');
  });
}

export async function verifyLive(api: CliApi, options: LiveCheckOptions, run: RunCheck, block: BlockCheck) {
  const { projectId, env } = options;
  const account = sender(env);
  const payer = address(env.SPONSOROS_SPONSOR_ADDRESS, 'Sponsor address');
  const transaction = transactionRequest(options.transaction);
  if (address(options.transaction.sender, 'Transaction sender').toLowerCase() !== account.address.toLowerCase()) {
    throw new CliError('The signing wallet does not match the transaction sender.', 'SIGNER_MISMATCH');
  }
  const keys = projectPath(projectId) + '/keys';
  let keyId: string | undefined;
  let apiKey: string | undefined;
  try {
    const issued = await run('SponsorHub issue Atlantic verification key', async () => {
      const result = record(await api.request(keys, {
        ...operator, method: 'POST', body: { name: 'CLI Atlantic verification key' },
      }));
      keyId = text(record(result.key).id, 'the new key ID');
      apiKey = text(result.secret, 'the generated API key');
    });
    if (!issued || !apiKey) return undefined;

    const sdk = sponsorKit(api, projectId, apiKey, env, options.fetcher);
    const input = { account, transaction, idempotencyKey: randomUUID() };
    const allowed = await run(liveOperations[2], async () => {
      assert.equal((await sdk.checkEligibility({ account, transaction })).eligible, true);
    });
    if (!allowed) return undefined;

    let requestId: string | undefined;
    await run(liveOperations[3], async () => {
      const request = await sdk.sponsor(input);
      assert.ok(['submitted', 'submission_pending', 'confirmed'].includes(request.status));
      requestId = request.id;
    });
    if (!requestId) return undefined;

    await run(liveOperations[4], async () => {
      assert.equal((await sdk.sponsor(input)).id, requestId);
    });
    const id = requestId;
    let confirmed: Awaited<ReturnType<typeof sdk.getTransaction>> | undefined;
    await run(liveOperations[5], async () => {
      const result = await sdk.waitForConfirmation(id);
      assert.equal(result.status, 'confirmed');
      assert.match(text(result.hash, 'the confirmed transaction hash'), hashPattern);
      assert.equal(record(result.receipt).type, '0x53');
      confirmed = result;
    });
    if (!confirmed) return undefined;

    const { hash, feePayer, feeWei, settlement } = confirmed;
    if (!feePayer || !feeWei || !settlement) {
      block(liveOperations[6], 'The confirmed receipt is awaiting fee settlement.');
    } else {
      await run(liveOperations[6], async () => {
        assert.equal(feePayer.toLowerCase(), payer.toLowerCase());
        assert.ok(BigInt(feeWei) > 0n);
      });
    }
    return hash;
  } finally {
    if (keyId) {
      const path = keys + '/' + encodeURIComponent(keyId);
      await run('SponsorHub revoke Atlantic verification key', () => api.request(path, { ...operator, method: 'DELETE' }));
    }
  }
}
