import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { atlanticChainId, atlanticClients } from '../packages/service/src/atlantic.js';
import { parseDedicatedRpc, parsePrivateKey, parseProvisioning } from '../packages/service/src/provisioning.js';
import type { Abi, Hex } from 'viem';

async function artifact(name: string) {
  const body = JSON.parse(await readFile(new URL('../contracts/out/' + name + '.sol/' + name + '.json', import.meta.url), 'utf8'));
  return { abi: body.abi as Abi, bytecode: body.bytecode.object as Hex };
}

async function deploy() {
  const env = process.env;
  if (!env.ATLANTIC_RPC_URL || !env.SPONSOROS_PROVISIONING ||
      !env.SPONSOROS_OPERATOR_PRIVATE_KEY || !env.SPONSOROS_ISSUER_PRIVATE_KEY) {
    console.error('Deployment requires ATLANTIC_RPC_URL, SPONSOROS_PROVISIONING, and funded operator and issuer roles.');
    process.exitCode = 2;
    return;
  }
  const provisioning = parseProvisioning(env.SPONSOROS_PROVISIONING);
  const { publicClient, wallet } = atlanticClients(parseDedicatedRpc(env.ATLANTIC_RPC_URL));
  const owner = wallet(parsePrivateKey(env.SPONSOROS_OPERATOR_PRIVATE_KEY));
  const issuer = wallet(parsePrivateKey(env.SPONSOROS_ISSUER_PRIVATE_KEY));
  if (await publicClient.getChainId() !== atlanticChainId) throw new Error('Wrong chain');
  if (await publicClient.getBalance({ address: owner.account.address }) === 0n ||
      await publicClient.getBalance({ address: issuer.account.address }) === 0n) throw new Error('Unfunded roles');
  const daily = BigInt(env.SPONSOROS_GLOBAL_DAILY_WEI || '100000000000000000');
  const weekly = BigInt(env.SPONSOROS_GLOBAL_WEEKLY_WEI || '500000000000000000');
  if (daily <= 0n || weekly < daily) throw new Error('Invalid global budgets');
  const contracts = await Promise.all([artifact('QuotaGuard'), artifact('PositiveCounter')]);
  const destination = new URL('../evidence/atlantic-deployment.json', import.meta.url);
  await mkdir(new URL('../evidence/', import.meta.url), { recursive: true });
  const evidence = { chainId: atlanticChainId, provisioningSource: provisioning.source, deployments: {} as Record<string, unknown> };
  for (const [index, name] of ['QuotaGuard', 'PositiveCounter'].entries()) {
    const contract = contracts[index]!;
    const args = index === 0 ? [owner.account.address, issuer.account.address, daily, weekly] : [];
    const hash = await owner.deployContract({ ...contract, args });
    const receipt = await publicClient.waitForTransactionReceipt({ hash, confirmations: 3 });
    if (!receipt.contractAddress || receipt.status !== 'success') throw new Error('Deployment reverted');
    evidence.deployments[name] = {
      address: receipt.contractAddress, hash, blockNumber: String(receipt.blockNumber), blockHash: receipt.blockHash,
      explorerUrl: 'https://atlantic.pharosscan.xyz/tx/' + hash,
    };
    await writeFile(destination, JSON.stringify(evidence, null, 2) + '\n');
  }
  console.log(JSON.stringify(evidence, null, 2));
  console.log('Fund the deployed QuotaGuard through the verified Sponsor Registry instructions before live validation.');
}

deploy().catch((error) => {
  console.error('Atlantic deployment halted:', error instanceof Error ? error.name : 'Unknown error',
    'Check the dedicated RPC, role balances, compiled artifacts and provisioning descriptor.');
  process.exitCode = 1;
});
