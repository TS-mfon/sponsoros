import assert from 'node:assert/strict';
import { test } from 'vitest';
import { evaluatePolicy, policySchema, seedPolicy, seedTransaction } from '../src/policy.js';
import { runScenarios, scenarioNames } from '../src/simulations.js';

test('a policy restricts the target and function as a pair', () => {
  const policy = policySchema.parse(seedPolicy);
  assert.equal(evaluatePolicy(policy, seedTransaction).code, 'ELIGIBLE');
  assert.equal(evaluatePolicy(policy, { ...seedTransaction, data: '0xaabbccdd' }).code, 'UNSUPPORTED_FUNCTION');
  assert.equal(evaluatePolicy(policy, { ...seedTransaction, to: '0x0000000000000000000000000000000000000003' }).code, 'UNSUPPORTED_CONTRACT');
});

test('invalid amounts, duplicate permissions and empty restricted wallets fail validation', () => {
  assert.equal(policySchema.safeParse({ ...seedPolicy, dailyBudgetWei: '-1' }).success, false);
  assert.equal(policySchema.safeParse({ ...seedPolicy, calls: [...seedPolicy.calls, ...seedPolicy.calls] }).success, false);
  assert.equal(policySchema.safeParse({ ...seedPolicy, wallets: [] }).success, false);
});

test('all scenarios execute against a snapshot with explicit results', async () => {
  const results = await runScenarios(seedPolicy, scenarioNames);
  assert.equal(results.length, 10);
  assert.equal(results.every((row) => row.passed), true);
  assert.equal(results.find((row) => row.scenario === 'concurrent')?.details.accepted, 1);
  assert.equal(seedPolicy.walletDailyLimit, 5);
});
