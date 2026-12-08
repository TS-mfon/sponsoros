import type { Address, Hex, PreflightResult } from './chain.js';
import { evaluatePolicy, policySchema, type Policy, type Transaction, type Usage } from './policy.js';

export const scenarioNames = [
  'eligible', 'ineligible-wallet', 'wallet-quota', 'project-quota', 'global-budget',
  'unsupported-contract', 'unsupported-function', 'invalid-policy', 'repeated', 'concurrent',
] as const;

type Scenario = typeof scenarioNames[number];

interface ScenarioSetup {
  policy: Policy;
  transaction: Transaction;
  usage?: Usage;
  repeat?: boolean;
  concurrent?: boolean;
  override?: Record<string, unknown>;
}

function result(eligible: boolean, code: string, message: string): PreflightResult {
  return { eligible, code, message };
}

function mismatch<T extends string>(values: T[], length: number): T {
  let candidate = 1;
  while (values.includes(`0x${candidate.toString(16).padStart(length, '0')}` as T)) candidate += 1;
  return `0x${candidate.toString(16).padStart(length, '0')}` as T;
}

function setup(policy: Policy): Record<Scenario, [string, ScenarioSetup]> {
  const { target, selector } = policy.calls[0];
  const alternateWallet = mismatch<Address>(policy.wallets, 40);
  const tx: Transaction = {
    sender: policy.wallets[0] ?? alternateWallet,
    to: target,
    data: selector,
    value: '0',
    gasLimit: '21000',
    maxFeePerGas: '1',
    maxPriorityFeePerGas: '0',
  };
  const base = { policy, transaction: tx };
  return {
    eligible: ['ELIGIBLE', base],
    'ineligible-wallet': [policy.allowAnyWallet ? 'ELIGIBLE' : 'INELIGIBLE_WALLET', { ...base, transaction: { ...tx, sender: alternateWallet } }],
    'wallet-quota': ['WALLET_QUOTA', { ...base, usage: { walletDaily: policy.walletDailyLimit } }],
    'project-quota': ['PROJECT_QUOTA', { ...base, usage: { projectDaily: policy.projectDailyLimit } }],
    'global-budget': ['GLOBAL_BUDGET', { ...base, usage: { globalRemainingWei: 0n } }],
    'unsupported-contract': ['UNSUPPORTED_CONTRACT', { ...base, transaction: { ...tx, to: mismatch<Address>(policy.calls.map((call) => call.target), 40) } }],
    'unsupported-function': ['UNSUPPORTED_FUNCTION', { ...base, transaction: { ...tx, data: mismatch<Hex>(policy.calls.filter((call) => call.target === target).map((call) => call.selector), 8) } }],
    'invalid-policy': ['INVALID_POLICY', { ...base, override: { dailyBudgetWei: '-1' } }],
    repeated: ['REPEATED_REQUEST', { ...base, repeat: true }],
    concurrent: ['PROJECT_QUOTA', { ...base, usage: { projectDaily: policy.projectDailyLimit - 1 }, concurrent: true }],
  };
}

async function execute(input: ScenarioSetup) {
  if (input.override) {
    const validation = policySchema.safeParse({ ...input.policy, ...input.override });
    return {
      actual: validation.success
        ? result(true, 'ELIGIBLE', 'Policy unexpectedly accepted invalid configuration.')
        : result(false, 'INVALID_POLICY', 'Policy validation rejected the input.'),
      details: { validation: validation.success ? [] : validation.error.issues.map(({ path, message }) => ({ path, message })) },
    };
  }
  const completed = new Set<string>();
  let projectDaily = input.usage?.projectDaily ?? 0;
  const reserve = (key: string) => {
    if (completed.has(key)) return result(false, 'REPEATED_REQUEST', 'The original request already holds this allowance.');
    const decision = evaluatePolicy(input.policy, input.transaction, { ...input.usage, projectDaily });
    if (decision.eligible) {
      completed.add(key);
      projectDaily += 1;
    }
    return decision;
  };
  if (input.concurrent) {
    const decisions = await Promise.all([Promise.resolve().then(() => reserve('first')), Promise.resolve().then(() => reserve('second'))]);
    return { actual: decisions[1], details: { accepted: decisions.filter(({ eligible }) => eligible).length, decisions } };
  }
  const first = reserve('first');
  if (input.repeat) return { actual: reserve('first'), details: { accepted: completed.size, first } };
  return { actual: first, details: { accepted: completed.size } };
}

export async function runScenarios(policy: Policy, scenarios: readonly Scenario[]) {
  const fixtures = setup(policy);
  return Promise.all(scenarios.map(async (scenario) => {
    const [code, input] = fixtures[scenario];
    const { actual, details } = await execute(input);
    const expected = { eligible: code === 'ELIGIBLE', code };
    const usage = Object.fromEntries(Object.entries(input.usage ?? {}).map(([key, value]) => [key, typeof value === 'bigint' ? value.toString() : value]));
    return {
      scenario,
      input: { transaction: input.transaction, usage, ...(input.override ? { policyOverride: input.override } : {}) },
      expected,
      actual,
      passed: expected.eligible === actual.eligible && expected.code === actual.code && (!input.concurrent || details.accepted === 1),
      details: { ...details, environment: 'isolated policy simulation' },
      ...(actual.eligible ? {} : { error: { code: actual.code, message: actual.message } }),
    };
  }));
}
