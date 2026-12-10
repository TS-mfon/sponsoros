import { open, unlink } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { CliApi, CliError, accountCredentials, address, projectPath, query, readObject, record, text } from './api.js';
import { verify } from './verify.js';
import { sender, sponsorKit, transactionRequest } from './sdk.js';

const options = {
  url: { type: 'string' },
  project: { type: 'string' },
  name: { type: 'string' },
  description: { type: 'string' },
  'dapp-url': { type: 'string' },
  policy: { type: 'string' },
  version: { type: 'string' },
  transaction: { type: 'string' },
  wallet: { type: 'string' },
  contract: { type: 'string' },
  status: { type: 'string' },
  from: { type: 'string' },
  to: { type: 'string' },
  cursor: { type: 'string' },
  key: { type: 'string' },
  out: { type: 'string' },
  request: { type: 'string' },
  signature: { type: 'string' },
  'idempotency-key': { type: 'string' },
  live: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
} as const;

const usage = 'Usage: sponsoros <command> [action] [options]\n' +
  '  health | readiness | session\n' +
  '  verify [--project <id>] [--live --transaction <json>]\n' +
  '  account create\n' +
  '  project list|get|create|edit|archive|restore\n' +
  '  policy list|validate|create|activate\n' +
  '  quota get|pause|resume\n' +
  '  key list|create|revoke\n' +
  '  preflight --project <id> --transaction <json>\n' +
  '  sponsor prepare|attach|send|status|wait\n' +
  '  watch | activity | audit\n' +
  'Use --url or SPONSOROS_BASE_URL. Set SPONSOROS_EMAIL and SPONSOROS_PASSWORD for account commands.';

const mutations = {
  paused: { paused: true },
  resumed: { paused: false },
  archived: { archived: true },
  restored: { archived: false },
};

async function storeKey(api: CliApi, path: string, name: string, out: string) {
  const file = await open(out, 'wx', 0o600).catch(() => {
    throw new CliError('Use a new writable path for the API key file.', 'KEY_FILE_UNAVAILABLE');
  });
  let keyId: string | undefined;
  try {
    const response = record(await api.request(path, { auth: 'operator', method: 'POST', body: { name } }));
    const key = record(response.key, 'key metadata');
    keyId = text(key.id, 'the new key ID');
    await file.writeFile(text(response.secret, 'the generated API key') + '\n', 'utf8');
    return { key, secretFile: out };
  } catch (error) {
    if (keyId) {
      await api.request(path + '/' + encodeURIComponent(keyId), { auth: 'operator', method: 'DELETE' }).catch(() => undefined);
    }
    await file.close().catch(() => undefined);
    await unlink(out).catch(() => undefined);
    throw error;
  } finally {
    await file.close();
  }
}

export interface CommandResult {
  body: unknown;
  exitCode: number;
}

export async function runCommand(args: string[], env: NodeJS.ProcessEnv = process.env, fetcher?: typeof fetch): Promise<CommandResult> {
  const { values, positionals } = parseArgs({ args, options, allowPositionals: true });
  if (values.help || !positionals.length || positionals[0] === 'help') return { body: usage, exitCode: 0 };

  const command = positionals.join(' ');
  const api = new CliApi(text(values.url ?? env.SPONSOROS_BASE_URL, '--url or SPONSOROS_BASE_URL'), fetcher);
  const project = () => text(values.project ?? env.SPONSOROS_PROJECT_ID, '--project or SPONSOROS_PROJECT_ID');
  const path = () => projectPath(project());
  const projectKey = () => text(env.SPONSOROS_API_KEY, 'SPONSOROS_API_KEY');
  const requestId = () => encodeURIComponent(text(values.request, '--request'));
  const transaction = () => readObject(text(values.transaction, '--transaction'), 'transaction');
  const policy = () => readObject(text(values.policy, '--policy'), 'policy');
  const operator = async (run: () => Promise<unknown>) => {
    await api.signIn(accountCredentials(env));
    try {
      return await run();
    } finally {
      // A failed logout must not obscure the result of a write that already completed.
      await api.signOut().catch(() => undefined);
    }
  };
  const admin = { auth: 'operator' } as const;
  const projectAuth = () => ({ auth: 'project' as const, apiKey: projectKey() });
  const sdk = () => sponsorKit(api, project(), projectKey(), env, fetcher);
  const key = (value: string) => encodeURIComponent(text(value, '--key'));
  const version = () => encodeURIComponent(text(values.version, '--version'));
  const update = { name: values.name, description: values.description, dappUrl: values['dapp-url'] };
  let body: unknown;

  switch (command) {
    case 'health': body = await api.request('/health'); break;
    case 'readiness': body = await api.request('/readiness'); break;
    case 'account create':
      body = await api.createAccount(accountCredentials(env));
      await api.signOut().catch(() => undefined);
      break;
    case 'session': body = await operator(() => api.request('/session', admin)); break;
    case 'project list': body = await operator(() => api.request('/projects', admin)); break;
    case 'project get': body = await operator(() => api.request(path(), admin)); break;
    case 'project create':
      body = await operator(() => api.request('/projects', {
        ...admin, method: 'POST', body: { ...update, name: text(values.name, '--name') },
      }));
      break;
    case 'project edit':
      if (Object.values(update).every((value) => value === undefined)) {
        throw new CliError('Set --name, --description, or --dapp-url to edit a project.', 'INVALID_INPUT');
      }
      body = await operator(() => api.request(path(), { ...admin, method: 'PATCH', body: update }));
      break;
    case 'project archive':
    case 'project restore':
      body = await operator(() => api.request(path(), {
        ...admin, method: 'PATCH', body: command === 'project archive' ? mutations.archived : mutations.restored,
      }));
      break;
    case 'policy list': body = await operator(() => api.request(path() + '/policies', admin)); break;
    case 'policy validate':
    case 'policy create':
      body = await operator(async () => api.request(path() + '/policies' + (command === 'policy validate' ? '/validate' : ''), {
        ...admin, method: 'POST', body: { policy: await policy() },
      }));
      break;
    case 'policy activate':
      body = await operator(() => api.request(path() + '/policies/' + version() + '/activate', { ...admin, method: 'POST' }));
      break;
    case 'quota get':
      body = env.SPONSOROS_API_KEY
        ? await sdk().getQuota(values.wallet ? address(values.wallet, 'Wallet') : undefined)
        : await operator(() => api.request(query(path() + '/quotas', { wallet: values.wallet }), admin));
      break;
    case 'quota pause':
    case 'quota resume':
      body = await operator(() => api.request(path() + '/pause', {
        ...admin, method: 'POST', body: command === 'quota pause' ? mutations.paused : mutations.resumed,
      }));
      break;
    case 'key list': body = await operator(() => api.request(path() + '/keys', admin)); break;
    case 'key create':
      body = await operator(() => storeKey(api, path() + '/keys', text(values.name, '--name'), text(values.out, '--out')));
      break;
    case 'key revoke':
      await operator(() => api.request(path() + '/keys/' + key(values.key ?? ''), { ...admin, method: 'DELETE' }));
      body = { status: 'revoked' };
      break;
    case 'preflight': {
      const request = {
        method: 'POST', body: { transaction: await transaction() },
      } as const;
      body = env.SPONSOROS_API_KEY
        ? await api.request(path() + '/eligibility', { ...request, ...projectAuth() })
        : await operator(() => api.request(path() + '/eligibility', { ...request, ...admin }));
      break;
    }
    case 'sponsor prepare':
      body = await api.request(path() + '/requests', {
        ...projectAuth(), method: 'POST', body: { transaction: await transaction() },
        idempotencyKey: text(values['idempotency-key'], '--idempotency-key'),
      });
      break;
    case 'sponsor attach':
      body = await api.request(path() + '/requests/' + requestId() + '/signature', {
        ...projectAuth(), method: 'POST', body: { signature: await readObject(text(values.signature, '--signature'), 'signature') },
      });
      break;
    case 'sponsor send': {
      const account = sender(env);
      const input = await transaction();
      if (input.sender !== undefined && address(input.sender, 'Sender').toLowerCase() !== account.address.toLowerCase()) {
        throw new CliError('The signing wallet does not match the transaction sender.', 'SIGNER_MISMATCH');
      }
      body = await sdk().sponsor({
        account, transaction: transactionRequest(input),
        idempotencyKey: text(values['idempotency-key'], '--idempotency-key'),
      });
      break;
    }
    case 'sponsor status': body = await sdk().getTransaction(text(values.request, '--request')); break;
    case 'sponsor wait':
    case 'watch': body = await sdk().waitForConfirmation(text(values.request, '--request')); break;
    case 'activity':
      body = await operator(() => api.request(query('/activity', {
        project: values.project ?? env.SPONSOROS_PROJECT_ID, wallet: values.wallet, contract: values.contract, status: values.status,
        from: values.from, to: values.to, cursor: values.cursor,
      }), admin));
      break;
    case 'audit': body = await operator(() => api.request(path() + '/audit', admin)); break;
    case 'verify': {
      const result = await verify(api, {
        live: values.live,
        liveProjectId: values.project,
        policy: values.policy ? await policy() : undefined,
        transaction: values.transaction ? await transaction() : undefined,
        env, fetcher,
      });
      return { body: result, exitCode: result.checks.every((check) => check.status === 'passed') ? 0 : 2 };
    }
    default: throw new CliError('Unknown command. Run sponsoros --help.', 'UNKNOWN_COMMAND');
  }
  return { body, exitCode: 0 };
}
