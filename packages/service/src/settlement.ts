import { isAddress, isHash } from 'viem';
import type { Address, Hex } from 'viem';
import type { ChainObservation } from './chain.js';

export interface SettlementReader {
  raw(method: 'eth_getTransactionByHash' | 'eth_getTransactionReceipt', hash: Hex): Promise<Record<string, unknown> | null>;
  head(): Promise<bigint>;
  block(number: bigint): Promise<{ hash: Hex | null; timestamp: bigint; transactions: readonly Hex[] }>;
  balance(address: Address, block?: bigint): Promise<bigint>;
  locked(payer: Address, block: bigint): Promise<bigint>;
}

const hexQuantity = /^0x[0-9a-f]+$/i;

function quantity(value: unknown): bigint {
  if (typeof value !== 'string' || !hexQuantity.test(value)) throw new Error('Invalid Atlantic quantity');
  return BigInt(value);
}
function addressField(value: unknown): Address | undefined {
  return typeof value === 'string' && isAddress(value, { strict: false }) ? value.toLowerCase() as Address : undefined;
}

async function reconcileSingleTransaction(
  reader: SettlementReader,
  input: { hash: Hex; block: bigint; sender: Address; payer: Address; fee: bigint },
): Promise<Record<string, unknown> | undefined> {
  const { hash, block, sender, payer, fee } = input;
  const [senderBefore, senderAfter] = await Promise.all([reader.balance(sender, block - 1n), reader.balance(sender, block)]);
  if (payer === sender) {
    if (senderBefore - senderAfter !== fee) return;
    return { kind: 'isolated-sender-balance', hash, senderBeforeWei: String(senderBefore), senderAfterWei: String(senderAfter) };
  }
  if (senderBefore !== senderAfter) return;
  const [lockedBefore, lockedAfter] = await Promise.all([reader.locked(payer, block - 1n), reader.locked(payer, block)]);
  if (lockedBefore - lockedAfter !== fee) return;
  return {
    kind: 'isolated-sponsor-settlement', hash, senderBeforeWei: String(senderBefore), senderAfterWei: String(senderAfter),
    lockedBeforeWei: String(lockedBefore), lockedAfterWei: String(lockedAfter),
  };
}

export async function observeAtlantic(
  reader: SettlementReader,
  hash: Hex,
  basis: 'gasUsed' | 'gasLimit',
): Promise<ChainObservation | null> {
  const [receipt, tx] = await Promise.all([
    reader.raw('eth_getTransactionReceipt', hash), reader.raw('eth_getTransactionByHash', hash),
  ]);
  if (!tx) return null;
  if (!receipt) return { status: 'submitted', hash };
  if (receipt.transactionHash !== hash || tx.hash !== hash || tx.type !== '0x53' ||
      typeof receipt.blockHash !== 'string' || !isHash(receipt.blockHash)) {
    throw new Error('Atlantic receipt does not match the submitted native transaction');
  }
  const number = quantity(receipt.blockNumber);
  if (await reader.head() < number + 2n) return { status: 'submitted', hash };
  const block = await reader.block(number);
  if (block.hash !== receipt.blockHash || !block.transactions.includes(hash)) return { status: 'submitted', hash };

  const sender = addressField(tx.from);
  const nominalPayer = addressField(tx.payer);
  const receiptPayer = addressField(receipt.payer);
  const status = quantity(receipt.status);
  if ((status !== 0n && status !== 1n) || !sender || !nominalPayer) throw new Error('Unexpected native receipt');
  const confirmedAt = new Date(Number(block.timestamp) * 1000).toISOString();

  let result: ChainObservation = {
    status: status === 1n ? 'confirmed' : 'reverted', hash, receipt, confirmedAt,
  };
  if (!receiptPayer || ![nominalPayer, sender].includes(receiptPayer)) return result;
  if (receiptPayer === sender && sender !== nominalPayer && status === 0n) {
    result = { ...result, status: 'rejected', code: 'INCLUDED_REJECTION', message: 'Atlantic returned a sender-paid rejection receipt.' };
  }
  // A shared or multi-transaction block needs a verified per-payer settlement record.
  if (number === 0n || block.transactions.length !== 1 || quantity(tx.value) !== 0n) return result;
  const gas = quantity(basis === 'gasUsed' ? receipt.gasUsed : tx.gas);
  const fee = gas * quantity(receipt.effectiveGasPrice);
  if (fee <= 0n) return result;
  try {
    const settlement = await reconcileSingleTransaction(reader, { hash, block: number, sender, payer: receiptPayer, fee });
    if (settlement) return { ...result, feePayer: receiptPayer, feeWei: String(fee), settlement: { ...settlement, basis } };
  } catch {
    // Historical state may be unavailable on the configured provider. The canonical receipt remains valid.
  }
  return result;
}
