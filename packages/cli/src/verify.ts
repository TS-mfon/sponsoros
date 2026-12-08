import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CliApi, address, projectPath, record, text } from './api.js';
import { sender, sponsorKit, transactionRequest } from './sdk.js';

interface VerificationOptions {
  password?: string;
  live?: boolean;
  policy?: Record<string, unknown>;
  transaction?: Record<string, unknown>;
  env: NodeJS.ProcessEnv;
  fetcher?: typeof fetch;
}

export type Check = { operation: string; status: 'passed' | 'failed' | 'blocked'; detail?: string };

const operator = { auth: 'operator' } as const;
const liveOperations = [
  'SponsorFlow activate policy on Atlantic',
  'QuotaGuard read live allowance',
  'SponsorSim run live preflight',
  'SponsorKit prepare and attach native signature',
  'SponsorKit verify idempotent submission',
  'SponsorWatch confirm native receipt',
  'SponsorWatch attribute settled sponsor fee',
] as const;

const referenceAddress = '0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356';
const validationTransaction = { sender: referenceAddress, to: referenceAddress, data: '0x1e0cf379', value: '0' };
const validationPolicy = {
  enabled: false,
  allowAnyWallet: false,
  wallets: [referenceAddress],
  calls: [{ target: referenceAddress, selector: '0x1e0cf379' }],
  walletDailyLimit: 1,
  walletWeeklyLimit: 1,
  projectDailyLimit: 1,
  projectWeeklyLimit: 1,
  dailyBudgetWei: '1',
  weeklyBudgetWei: '1',
  maxGas: '21000',
  maxFeePerGasWei: '1',
};

// Every request in this group should be rejected without a transaction.
async function expectRejection(action: () => Promise<unknown>, status: number) {
  await assert.rejects(action, (error: Error & { status?: number }) => error.status === status);
}

function array(value: unknown): Record<string, unknown>[] {
  assert.ok(Array.isArray(value));
  return value.map((item) => record(item));
}

function failure(error: unknown) {
  if (error instanceof Error && 'code' in error && typeof error.code === 'string') {
    return error.code + ('status' in error && typeof error.status === 'number' ? ' (HTTP ' + error.status + ')' : '');
  }
  return error instanceof Error ? error.name : 'UNKNOWN_ERROR';
}

export async function verify(api: CliApi, options: VerificationOptions) {
  const checks: Check[] = [];
  const run = async (operation: string, action: () => Promise<unknown>): Promise<boolean> => {
    try {
      await action();
      checks.push({ operation, status: 'passed' });
      return true;
    } catch (error) {
      checks.push({ operation, status: 'failed', detail: failure(error) });
      return false;
    }
  };
  const blockLive = (detail: string) => {
    for (const operation of liveOperations) {
      if (!checks.some((check) => check.operation === operation)) checks.push({ operation, status: 'blocked', detail });
    }
  };

  await run('Hosted database health', async () => {
    assert.equal(record(await api.request('/health')).status, 'ok');
  });
  let liveReady = false;
  let readinessBlockers = '';
  await run('Hosted Atlantic readiness', async () => {
    const readiness = record(await api.request('/readiness'));
    assert.equal(readiness.chainId, 688689);
    assert.equal(typeof readiness.live, 'boolean');
    liveReady = readiness.live === true;
    readinessBlockers = Array.isArray(readiness.blockers)
      ? readiness.blockers.filter((value): value is string => typeof value === 'string').join(' ')
      : '';
  });

  let projectId: string | undefined;
  let path: string | undefined;
  let apiKey: string | undefined;
  let keyId: string | undefined;
  let version: string | undefined;
  let nativeHash: string | undefined;
  const verificationId = randomUUID();
  const signIn = await run('SponsorHub operator sign in', () => api.signIn(text(options.password, 'SPONSOROS_OPERATOR_PASSWORD')));
  if (!signIn) {
    blockLive('Operator sign in is required.');
    return { baseUrl: api.baseUrl, projectId, nativeHash, checks };
  }

  try {
    await run('SponsorHub read operator session', async () => {
      assert.equal(record(await api.request('/session', operator)).role, 'operator');
    });
    await run('SponsorHub create disposable project', async () => {
      const result = record(await api.request('/projects', {
        ...operator, method: 'POST', body: { name: 'CLI verification ' + verificationId },
      }));
      projectId = text(record(result.project).id, 'project ID');
      path = projectPath(projectId);
    });
    if (!path || !projectId) {
      blockLive('The disposable project could not be created.');
      return { baseUrl: api.baseUrl, projectId, nativeHash, checks };
    }
    const project = path;
    await run('SponsorHub list projects', async () => {
      assert.ok(array(record(await api.request('/projects', operator)).projects).some((item) => item.id === projectId));
    });
    await run('SponsorHub read project', async () => {
      assert.equal(record(record(await api.request(project, operator)).project).id, projectId);
    });
    await run('SponsorHub edit project', async () => {
      const result = record(await api.request(project, { ...operator, method: 'PATCH', body: { description: 'SponsorOS CLI verification' } }));
      assert.equal(record(result.project).description, 'SponsorOS CLI verification');
    });

    const policy = options.policy ?? validationPolicy;
    await run('SponsorFlow reject invalid policy', () => expectRejection(() => api.request(project + '/policies/validate', {
      ...operator, method: 'POST', body: { policy: {} },
    }), 400));
    await run('SponsorFlow validate policy', async () => {
      assert.equal(record(await api.request(project + '/policies/validate', { ...operator, method: 'POST', body: { policy } })).valid, true);
    });
    await run('SponsorFlow save policy version', async () => {
      const result = record(await api.request(project + '/policies', { ...operator, method: 'POST', body: { policy } }));
      const number = record(result.version).version;
      assert.ok(typeof number === 'number' && Number.isInteger(number) && number > 0);
      version = String(number);
    });
    await run('SponsorFlow list policy versions', async () => {
      const policies = array(record(await api.request(project + '/policies', operator)).policies);
      assert.ok(policies.some((policy) => String(policy.version) === version));
    });

    for (const paused of [true, false]) {
      await run(paused ? 'QuotaGuard pause project' : 'QuotaGuard resume project', async () => {
        const result = record(await api.request(project + '/pause', { ...operator, method: 'POST', body: { paused } }));
        assert.equal(record(result.project).paused, paused);
      });
    }
    await run('QuotaGuard read quota status', async () => {
      const quota = record(await api.request(project + '/quotas', operator));
      assert.equal(quota.source, 'unavailable');
      assert.equal(quota.paused, false);
    });

    await run('SponsorHub issue project key', async () => {
      const result = record(await api.request(project + '/keys', {
        ...operator, method: 'POST', body: { name: 'CLI verification key' },
      }));
      keyId = text(record(result.key).id, 'key ID');
      apiKey = text(result.secret, 'project key');
    });
    await run('SponsorHub list key metadata', async () => {
      const keys = array(record(await api.request(project + '/keys', operator)).keys);
      assert.ok(keys.some((key) => key.id === keyId && key.secret === undefined && key.digest === undefined));
    });
    if (apiKey) {
      const key = { auth: 'project', apiKey } as const;
      const sdk = sponsorKit(api, projectId, apiKey, options.env, options.fetcher);
      await run('SponsorHub enforce project key isolation', () => expectRejection(
        () => api.request(projectPath(randomUUID()) + '/quotas', key), 404,
      ));
      await run('SponsorKit read project quota with issued key', async () => {
        assert.equal((await sdk.getQuota()).source, 'unavailable');
      });
      await run('SponsorSim reject preflight without active policy', async () => {
        const result = record(await api.request(project + '/eligibility', {
          ...key, method: 'POST', body: { transaction: options.transaction ?? validationTransaction },
        }));
        assert.equal(result.eligible, false);
        assert.equal(result.code, 'NO_ACTIVE_POLICY');
      });
      await run('SponsorKit reject prepare without active policy', () => expectRejection(
        () => api.request(project + '/requests', {
          ...key, method: 'POST', idempotencyKey: verificationId,
          body: { transaction: options.transaction ?? validationTransaction },
        }), 409,
      ));
      await run('SponsorWatch reject unknown request', () => expectRejection(() => sdk.getTransaction(randomUUID()), 404));
      await run('SponsorKit reject attachment without a prepared request', async () => {
        const attach = () => api.request(project + '/requests/' + randomUUID() + '/signature', {
          ...key, method: 'POST', body: { signature: { r: '0x' + '1'.repeat(64), s: '0x' + '2'.repeat(64), yParity: 0 } },
        });
        await assert.rejects(attach, (error: Error & { status?: number; code?: string }) =>
          error.status === 404 || (error.status === 503 && error.code === 'LIVE_UNAVAILABLE'),
        );
      });
    }

    if (!liveReady) {
      if (version) {
        await run('SponsorFlow reject activation while Atlantic is unavailable', () => expectRejection(
          () => api.request(project + '/policies/' + version + '/activate', { ...operator, method: 'POST' }), 503,
        ));
      }
      blockLive(readinessBlockers || 'Atlantic is unavailable on the target.');
    } else if (!options.live || !options.policy || !options.transaction ||
               !options.env.ATLANTIC_SENDER_PRIVATE_KEY || !options.env.SPONSOROS_SPONSOR_ADDRESS) {
      blockLive('Provide --live, --policy, --transaction, an activated signing wallet and SPONSOROS_SPONSOR_ADDRESS for a real Atlantic run.');
    } else if (!version || !apiKey) {
      blockLive('A saved policy and project key are required.');
    } else {
      const tx = options.transaction;
      const transaction = transactionRequest(tx);
      const account = sender(options.env);
      const sdk = sponsorKit(api, projectId, apiKey, options.env, options.fetcher);
      if (address(tx.sender, 'Transaction sender').toLowerCase() !== account.address.toLowerCase()) {
        blockLive('The transaction sender differs from the configured signing wallet.');
      } else if (await run(liveOperations[0], async () => {
        await api.request(project + '/policies/' + version + '/activate', { ...operator, method: 'POST' });
        const policies = array(record(await api.request(project + '/policies', operator)).policies);
        const active = policies.find((policy) => String(policy.version) === version);
        assert.match(String(active?.activationHash), /^0x[a-f0-9]{64}$/i);
      })) {
        await run(liveOperations[1], async () => {
          assert.equal((await sdk.getQuota(account.address)).source, 'onchain');
        });
        const allowed = await run(liveOperations[2], async () => {
          assert.equal((await sdk.checkEligibility({ account, transaction })).eligible, true);
        });
        let requestId: string | undefined;
        const input = { account, transaction, idempotencyKey: randomUUID() };
        if (allowed) {
          await run(liveOperations[3], async () => {
            const request = await sdk.sponsor(input);
            assert.ok(['submitted', 'submission_pending', 'confirmed'].includes(request.status));
            requestId = request.id;
          });
        }
        if (requestId) {
          const id = requestId;
          await run(liveOperations[4], async () => {
            assert.equal((await sdk.sponsor(input)).id, id);
          });
          let confirmed: Awaited<ReturnType<typeof sdk.getTransaction>> | undefined;
          await run(liveOperations[5], async () => {
            const result = await sdk.waitForConfirmation(id);
            assert.equal(result.status, 'confirmed');
            const hash = text(result.hash, 'the confirmed transaction hash');
            assert.match(hash, /^0x[a-f0-9]{64}$/i);
            assert.equal(record(result.receipt).type, '0x53');
            nativeHash = hash;
            confirmed = result;
          });
          if (confirmed) {
            const payer = options.env.SPONSOROS_SPONSOR_ADDRESS;
            if (!payer || !confirmed.feePayer || !confirmed.feeWei || !confirmed.settlement) {
              checks.push({ operation: liveOperations[6], status: 'blocked', detail: 'The expected sponsor address and confirmed fee settlement are required.' });
            } else {
              const evidence = confirmed;
              await run(liveOperations[6], async () => {
                assert.equal(evidence.feePayer?.toLowerCase(), payer.toLowerCase());
                assert.ok(BigInt(evidence.feeWei!) > 0n);
              });
            }
          }
        }
        blockLive('A required live request did not complete.');
      } else {
        blockLive('Policy activation did not complete.');
      }
    }

    await run('SponsorWatch read filtered activity', async () => {
      const result = record(await api.request('/activity?project=' + projectId, operator));
      assert.ok(Array.isArray(result.requests));
      record(result.totals);
    });
    await run('SponsorHub read audit events', async () => {
      assert.ok(array(record(await api.request(project + '/audit', operator)).events).length > 0);
    });
  } catch (error) {
    checks.push({ operation: 'Prepare live verification inputs', status: 'failed', detail: failure(error) });
    blockLive('Check the live policy, transaction and signer inputs.');
  } finally {
    const project = path;
    const id = keyId;
    if (project && id) {
      await run('SponsorHub revoke temporary key', () => api.request(project + '/keys/' + encodeURIComponent(id), { ...operator, method: 'DELETE' }));
      if (apiKey) {
        const token = apiKey;
        await run('SponsorHub reject revoked key', () => expectRejection(
          () => api.request(project + '/quotas', { auth: 'project', apiKey: token }), 401,
        ));
      }
    }
    if (project) {
      await run('SponsorHub archive disposable project', async () => {
        const result = record(await api.request(project, { ...operator, method: 'PATCH', body: { archived: true } }));
        assert.equal(record(result.project).archived, true);
      });
    }
    await run('SponsorHub sign out', () => api.signOut());
  }
  return { baseUrl: api.baseUrl, projectId, nativeHash, checks };
}
