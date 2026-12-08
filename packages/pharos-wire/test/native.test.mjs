import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decodeSignedTransaction,
  encodeSignedTransaction,
  normalizeTransaction,
  recoverSender,
  senderDigest,
  transactionHash,
} from "../dist/index.js";

// Published Pharos proposal test vector. This verifies encoding and signatures only.
const draft = {
  chainId: 1337,
  nonce: "0",
  maxPriorityFeePerGas: "1",
  maxFeePerGas: "10",
  gasLimit: "50000",
  to: null,
  value: "0",
  data: "0x6000",
  accessList: [],
  payer: "0x1563915e194d8cfba1943570603f7606a3115508",
  payerData: "0x8db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f00",
};

const draftSignature = {
  r: "0x95792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0",
  s: "0x4ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb",
  yParity: 1,
};

const draftRaw = "0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f0001a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb";

test("reproduces the proposal's raw transaction, signing digest, hash, and sender", async () => {
  assert.equal(senderDigest(draft), "0xbcdd6a47eb61aebd0bf0c10495715e0b79117e7574f9c29232a13c1dd469e761");
  assert.equal(encodeSignedTransaction(draft, draftSignature), draftRaw);
  assert.equal(transactionHash(draftRaw), "0xc66e09ea428485b2dbf61a7c74b39acaf302aa8670b3dd7d4f212c06709607fe");
  assert.equal((await recoverSender(draft, draftSignature)).toLowerCase(), "0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a");
  assert.deepEqual(decodeSignedTransaction(draftRaw), { transaction: draft, signature: draftSignature });
});

test("binds sender signatures to payer data and the exact target", () => {
  assert.notEqual(senderDigest(draft), senderDigest({ ...draft, payerData: "0x" }));
  assert.notEqual(senderDigest(draft), senderDigest({ ...draft, to: draft.payer }));
});

test("round-trips an access list and 65-byte wallet signature", () => {
  const tx = { ...draft, accessList: [{ address: draft.payer, storageKeys: ["0x" + "11".repeat(32)] }] };
  const sig = draftSignature.r + draftSignature.s.slice(2) + "1c";
  const raw = encodeSignedTransaction(tx, sig);
  assert.deepEqual(decodeSignedTransaction(raw), { transaction: tx, signature: draftSignature });
});

test("validates the native integer widths, payer, signatures and data", () => {
  for (const tx of [
    { ...draft, gasLimit: "18446744073709551616" },
    { ...draft, payer: "0x" + "0".repeat(40) },
    { ...draft, payerData: "0x1" },
    { ...draft, maxPriorityFeePerGas: "11" },
    { ...draft, nonce: "-1" },
    { ...draft, value: "0x1" },
    { ...draft, chainId: Number.MAX_SAFE_INTEGER + 1 },
    { ...draft, to: "0x33" },
    { ...draft, accessList: [{ address: draft.payer, storageKeys: ["0x33"] }] },
  ]) {
    assert.throws(() => normalizeTransaction(tx), TypeError);
  }
  assert.throws(() => encodeSignedTransaction(draft, { ...draftSignature, yParity: 2 }), TypeError);
  assert.throws(() => encodeSignedTransaction(draft, { ...draftSignature, r: "0x" + "0".repeat(64) }), TypeError);
  assert.throws(() => encodeSignedTransaction(draft, { ...draftSignature, s: "0x" + "f".repeat(64) }), TypeError);
  assert.throws(() => encodeSignedTransaction(draft, "0xab"), TypeError);
  assert.throws(() => decodeSignedTransaction("0x02f8"), TypeError);
  assert.throws(() => decodeSignedTransaction("0x53c0"), TypeError);
  assert.throws(() => decodeSignedTransaction("0x53f8"), TypeError);
  assert.throws(() => transactionHash("0x530"), TypeError);
});

const historical = [
  {
    hash: "0xdf7effa6cf87895f4956df3d1e2605d39351b17a35627bec7c1f48644ca48c3d",
    from: "0xdca57ed3cdc69629133496156213504c0eea7cbe",
    payer: "0x0873e89858d3b08da1b7bd63a8846a12ffdb1356",
    gas: 54000,
    nonce: 43,
    maxFee: 1000000000,
    r: "90796441cc8553441be24ae19d35149655a7a1b0673ee7037ae0f348827e8844",
    s: "5a8ed6a185d588481123021d5296504fd6ae00ac984394f0defb76f29dfe6087",
    yParity: 0,
  },
  {
    hash: "0xb5901368b444bd9ef84daf6625571ad92e657330682c7284f3fa440b3ca32fe6",
    from: "0x3df046586e67937b2dc1cbbd376da36a23503bae",
    payer: "0x78e4f60a08118f57b63f063bac296cc38a4ada66",
    gas: 200000,
    nonce: 0,
    maxFee: 20000000000,
    r: "11dd0788fda2b8563dfbad032c9d457678ab3c1691055e1c0b70e65b20804714",
    s: "31ce9e6a19af6487206d4a237573ab2c53d1bcdcbc02f364343e7319a2f182b8",
    yParity: 1,
  },
];

for (const fixture of historical) {
  test("re-encodes confirmed Atlantic transaction " + fixture.hash, async () => {
    const transaction = {
      chainId: 688689,
      nonce: String(fixture.nonce),
      maxPriorityFeePerGas: "0",
      maxFeePerGas: String(fixture.maxFee),
      gasLimit: String(fixture.gas),
      to: fixture.from,
      value: "0",
      data: "0x",
      accessList: [],
      payer: fixture.payer,
      payerData: "0x",
    };
    const signature = {
      r: "0x" + fixture.r.padStart(64, "0"),
      s: "0x" + fixture.s.padStart(64, "0"),
      yParity: fixture.yParity,
    };
    const raw = encodeSignedTransaction(transaction, signature);
    assert.equal(transactionHash(raw), fixture.hash);
    assert.equal((await recoverSender(transaction, signature)).toLowerCase(), fixture.from);
    assert.deepEqual(decodeSignedTransaction(raw), { transaction, signature });
  });
}
