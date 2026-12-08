import { concatHex, fromRlp, keccak256, numberToHex, parseSignature, recoverAddress, toRlp } from "viem";
import type { Address, Hex } from "viem";

export interface AccessListEntry {
  address: Address;
  storageKeys: readonly Hex[];
}

export interface NativeTransaction {
  chainId: number;
  nonce: string;
  maxPriorityFeePerGas: string;
  maxFeePerGas: string;
  gasLimit: string;
  to: Address | null;
  value: string;
  data: Hex;
  accessList?: readonly AccessListEntry[];
  payer: Address;
  payerData: Hex;
}

export interface SenderSignature {
  r: Hex;
  s: Hex;
  yParity: 0 | 1;
}

export const NATIVE_TYPE = "0x53";
const zeroAddress = "0x0000000000000000000000000000000000000000";
const maxUint64 = (1n << 64n) - 1n;
const maxUint256 = (1n << 256n) - 1n;
const curveOrder = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
type RlpValue = Hex | readonly RlpValue[];

function bytes(value: unknown, field: string, length?: number): Hex {
  if (typeof value !== "string" || !/^0x(?:[0-9a-f]{2})*$/i.test(value) ||
      !value.startsWith("0x") || (length !== undefined && value.length !== 2 + length * 2)) {
    throw new TypeError("Invalid " + field + " byte string");
  }
  return value.toLowerCase() as Hex;
}

function uint(value: string, field: string, limit = maxUint64): string {
  if (typeof value !== "string" || value.length > 78 || !/^(0|[1-9][0-9]*)$/.test(value) || BigInt(value) > limit) {
    throw new TypeError("Invalid " + field + " decimal integer");
  }
  return value;
}

function accessList(entries: readonly AccessListEntry[] = []): AccessListEntry[] {
  if (!Array.isArray(entries)) throw new TypeError("Invalid access list");
  return entries.map((entry) => {
    if (!entry || !Array.isArray(entry.storageKeys)) throw new TypeError("Invalid access list entry");
    return {
      address: bytes(entry.address, "access list address", 20),
      storageKeys: entry.storageKeys.map((key: Hex) => bytes(key, "storage key", 32)),
    };
  });
}

export function normalizeTransaction(tx: NativeTransaction): NativeTransaction {
  if (!Number.isSafeInteger(tx.chainId) || tx.chainId < 1) throw new TypeError("Invalid chain ID");
  const payer = bytes(tx.payer, "payer", 20);
  if (payer === zeroAddress) throw new TypeError("Payer must be nonzero");
  const maxFeePerGas = uint(tx.maxFeePerGas, "maxFeePerGas");
  const maxPriorityFeePerGas = uint(tx.maxPriorityFeePerGas, "maxPriorityFeePerGas");
  if (BigInt(maxPriorityFeePerGas) > BigInt(maxFeePerGas)) throw new TypeError("Priority fee exceeds maximum fee");
  return {
    chainId: tx.chainId,
    nonce: uint(tx.nonce, "nonce"),
    maxPriorityFeePerGas,
    maxFeePerGas,
    gasLimit: uint(tx.gasLimit, "gasLimit"),
    to: tx.to === null ? null : bytes(tx.to, "to", 20),
    value: uint(tx.value, "value", maxUint256),
    data: bytes(tx.data, "data"),
    accessList: accessList(tx.accessList),
    payer,
    payerData: bytes(tx.payerData, "payerData"),
  };
}

function rlpInteger(input: string | number | bigint): Hex {
  const value = BigInt(input);
  return value === 0n ? "0x" : numberToHex(value);
}

function unsignedFields(tx: NativeTransaction): RlpValue[] {
  const normalized = normalizeTransaction(tx);
  return [
    rlpInteger(normalized.chainId),
    rlpInteger(normalized.nonce),
    rlpInteger(normalized.maxPriorityFeePerGas),
    rlpInteger(normalized.maxFeePerGas),
    rlpInteger(normalized.gasLimit),
    normalized.to ?? "0x",
    rlpInteger(normalized.value),
    normalized.data,
    (normalized.accessList ?? []).map(({ address, storageKeys }) => [address, storageKeys]),
    normalized.payer,
    normalized.payerData,
  ];
}

function signatureFields(signature: SenderSignature | Hex): SenderSignature {
  let parts: { r: Hex; s: Hex; yParity: number } | Hex = signature;
  if (typeof signature === "string") {
    try {
      parts = parseSignature(bytes(signature, "signature", 65));
    } catch {
      throw new TypeError("Invalid 65-byte sender signature");
    }
  }
  if (typeof parts === "string" || (parts.yParity !== 0 && parts.yParity !== 1)) {
    throw new TypeError("Invalid sender signature parity");
  }
  const r = bytes(parts.r, "signature r", 32);
  const s = bytes(parts.s, "signature s", 32);
  if (BigInt(r) === 0n || BigInt(r) >= curveOrder || BigInt(s) === 0n || BigInt(s) > (curveOrder >> 1n)) {
    throw new TypeError("Sender signature has an invalid scalar or high s");
  }
  return { r, s, yParity: parts.yParity };
}

export function encodeUnsignedTransaction(tx: NativeTransaction): Hex {
  return concatHex([NATIVE_TYPE, toRlp(unsignedFields(tx))]);
}

export function senderDigest(tx: NativeTransaction): Hex {
  return keccak256(encodeUnsignedTransaction(tx));
}

export function encodeSignedTransaction(tx: NativeTransaction, signature: SenderSignature | Hex): Hex {
  const { r, s, yParity } = signatureFields(signature);
  const fields = [...unsignedFields(tx), rlpInteger(yParity), rlpInteger(r), rlpInteger(s)];
  return concatHex([NATIVE_TYPE, toRlp(fields)]);
}

export async function recoverSender(tx: NativeTransaction, signature: SenderSignature | Hex): Promise<Address> {
  return recoverAddress({ hash: senderDigest(tx), signature: signatureFields(signature) });
}

function nativeEnvelope(raw: Hex): Hex {
  const decoded = bytes(raw, "native transaction");
  if (!decoded.startsWith(NATIVE_TYPE) || decoded.length === 4) throw new TypeError("Expected a type 0x53 transaction");
  return decoded;
}

export function transactionHash(raw: Hex): Hex {
  return keccak256(nativeEnvelope(raw));
}

function list(input: RlpValue, field: string, length?: number): readonly RlpValue[] {
  if (!Array.isArray(input) || (length !== undefined && input.length !== length)) throw new TypeError("Invalid " + field + " list");
  return input;
}

function decodedInteger(input: RlpValue, field: string): bigint {
  const value = bytes(input, field);
  if (value.startsWith("0x00")) throw new TypeError("Non-canonical " + field + " integer");
  return value === "0x" ? 0n : BigInt(value);
}

export function decodeSignedTransaction(raw: Hex): { transaction: NativeTransaction; signature: SenderSignature } {
  const envelope = nativeEnvelope(raw);
  let payload: RlpValue;
  try {
    payload = fromRlp(("0x" + envelope.slice(4)) as Hex);
  } catch {
    throw new TypeError("Invalid native transaction RLP");
  }
  const [chainId, nonce, priority, maxFee, gas, to, value, data, access, payer, payerData, parity, r, s] =
    list(payload, "transaction", 14);
  const transaction = normalizeTransaction({
    chainId: Number(decodedInteger(chainId, "chainId")),
    nonce: decodedInteger(nonce, "nonce").toString(),
    maxPriorityFeePerGas: decodedInteger(priority, "priority fee").toString(),
    maxFeePerGas: decodedInteger(maxFee, "maximum fee").toString(),
    gasLimit: decodedInteger(gas, "gas limit").toString(),
    to: to === "0x" ? null : bytes(to, "to", 20),
    value: decodedInteger(value, "value").toString(),
    data: bytes(data, "data"),
    accessList: list(access, "access").map((item) => {
      const [address, storageKeys] = list(item, "access entry", 2);
      return { address: bytes(address, "access address", 20), storageKeys: list(storageKeys, "storage keys").map((key) => bytes(key, "storage key", 32)) };
    }),
    payer: bytes(payer, "payer", 20),
    payerData: bytes(payerData, "payerData"),
  });
  const signature = signatureFields({
    yParity: Number(decodedInteger(parity, "yParity")) as 0 | 1,
    r: numberToHex(decodedInteger(r, "r"), { size: 32 }),
    s: numberToHex(decodedInteger(s, "s"), { size: 32 }),
  });
  return { transaction, signature };
}
