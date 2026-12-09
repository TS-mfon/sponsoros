import { readFile, mkdir, rename, writeFile } from 'node:fs/promises';
import { atlanticChainId, atlanticClients } from '../packages/service/src/atlantic.js';
import { parseAtlanticRpc, parsePrivateKey } from '../packages/service/src/provisioning.js';
import { encodeDeployData, formatEther, type Abi, type Address, type Hex } from 'viem';

const names = ['QuotaGuard', 'PositiveCounter'] as const;
const directory = new URL('../evidence/', import.meta.url);
const destination = new URL('atlantic-deployment.json', directory);
const temporary = new URL('atlantic-deployment.json.tmp', directory);

interface Evidence {
  chainId: number;
  operator: Address;
  issuer: Address;
  deployments: Partial<Record<(typeof names)[number], {
    hash: Hex; address?: Address; blockNumber?: string; blockHash?: Hex;
    gasUsed?: string; gasLimit?: string; effectiveGasPrice?: string; explorerUrl: string;
  }>>;
}

async function artifact(name: string) {
  const body = JSON.parse(await readFile(new URL('../contracts/out/' + name + '.sol/' + name + '.json', import.meta.url), 'utf8'));
  return { abi: body.abi as Abi, bytecode: body.bytecode.object as Hex };
}

async function loadEvidence(operator: Address, issuer: Address): Promise<Evidence> {
  try {
    const evidence = JSON.parse(await readFile(destination, 'utf8')) as Evidence;
    if (evidence.chainId !== atlanticChainId || evidence.operator !== operator || evidence.issuer !== issuer) {
      throw new Error('Existing deployment evidence belongs to different roles or a different chain.');
    }
    return evidence;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return { chainId: atlanticChainId, operator, issuer, deployments: {} };
  }
}

async function saveEvidence(evidence: Evidence) {
  await writeFile(temporary, JSON.stringify(evidence, null, 2) + '\n');
  await rename(temporary, destination);
}

async function deploy() {
  const env = process.env;
  if (!env.ATLANTIC_RPC_URL || !env.SPONSOROS_OPERATOR_PRIVATE_KEY || !env.SPONSOROS_ISSUER_PRIVATE_KEY) {
    console.error('Deployment requires ATLANTIC_RPC_URL and the operator and issuer roles. Fund the operator for deployment gas.');
    process.exitCode = 2;
    return;
  }
  const { publicClient, wallet } = atlanticClients(parseAtlanticRpc(env.ATLANTIC_RPC_URL));
  const owner = wallet(parsePrivateKey(env.SPONSOROS_OPERATOR_PRIVATE_KEY));
  const issuer = wallet(parsePrivateKey(env.SPONSOROS_ISSUER_PRIVATE_KEY)).account.address;
  if (await publicClient.getChainId() !== atlanticChainId) throw new Error('Wrong chain');
  const daily = BigInt(env.SPONSOROS_GLOBAL_DAILY_WEI || '100000000000000000');
  const weekly = BigInt(env.SPONSOROS_GLOBAL_WEEKLY_WEI || '500000000000000000');
  if (daily <= 0n || weekly < daily) throw new Error('Invalid global budgets');
  const contracts = await Promise.all(names.map(artifact));
  await mkdir(directory, { recursive: true });
  const evidence = await loadEvidence(owner.account.address, issuer);
  for (const [index, name] of names.entries()) {
    const contract = contracts[index]!;
    const args = name === 'QuotaGuard' ? [owner.account.address, issuer, daily, weekly] : [];
    const data = encodeDeployData({ ...contract, args });
    let hash = evidence.deployments[name]?.hash;
    if (!hash) {
      const [history, maxPriorityFeePerGas, balance] = await Promise.all([
        publicClient.getFeeHistory({ blockCount: 1, rewardPercentiles: [] }),
        publicClient.estimateMaxPriorityFeePerGas(),
        publicClient.getBalance({ address: owner.account.address }),
      ]);
      const baseFee = history.baseFeePerGas.at(-1);
      if (baseFee === undefined || baseFee <= 0n) throw new Error('The current Atlantic base fee is unavailable.');
      const maxFeePerGas = baseFee * 2n + maxPriorityFeePerGas;
      const fees = { type: 'eip1559' as const, maxFeePerGas, maxPriorityFeePerGas };
      const estimate = await publicClient.estimateGas({ account: owner.account.address, data, ...fees });
      const gas = (estimate * 120n + 99n) / 100n;
      const ceiling = gas * maxFeePerGas;
      if (ceiling > balance) {
        console.error(`${name} requires up to ${formatEther(ceiling)} PHRS for this gas cap. Operator balance is ${formatEther(balance)} PHRS.`);
        process.exitCode = 2;
        return;
      }
      hash = await owner.deployContract({ ...contract, args, gas, ...fees });
      evidence.deployments[name] = { hash, explorerUrl: 'https://atlantic.pharosscan.xyz/tx/' + hash };
      await saveEvidence(evidence);
      console.log(`${name} deployment submitted ${hash}`);
    }
    const receipt = await publicClient.waitForTransactionReceipt({ hash, confirmations: 3, timeout: 45_000 });
    const tx = await publicClient.getTransaction({ hash });
    if (!receipt.contractAddress || receipt.status !== 'success' || tx.to !== null ||
        tx.from.toLowerCase() !== owner.account.address.toLowerCase() || tx.input !== data) {
      throw new Error('The deployment receipt or transaction did not match the requested contract.');
    }
    evidence.deployments[name] = {
      address: receipt.contractAddress, hash, blockNumber: String(receipt.blockNumber), blockHash: receipt.blockHash,
      gasUsed: String(receipt.gasUsed), gasLimit: String(tx.gas), effectiveGasPrice: String(receipt.effectiveGasPrice),
      explorerUrl: 'https://atlantic.pharosscan.xyz/tx/' + hash,
    };
    await saveEvidence(evidence);
  }
  console.log(JSON.stringify(evidence, null, 2));
  console.log('Fund the deployed QuotaGuard through the verified Sponsor Registry instructions before live validation.');
}

deploy().catch((error) => {
  console.error('Atlantic deployment halted:', error instanceof Error ? error.name : 'Unknown error',
    'Check the RPC, operator balance, compiled artifacts and saved deployment evidence.');
  process.exitCode = 1;
});
