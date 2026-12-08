// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

struct Call {
    address to;
    uint256 value;
    bytes data;
}

struct PaymentContext {
    uint256 chainId;
    address sender;
    uint64 nonce;
    uint64 gasLimit;
    uint256 maxFeePerGas;
    uint256 maxPriorityFeePerGas;
    Call[] calls;
    bytes payerData;
}

interface ISponsor {
    function willPay(PaymentContext calldata ctx) external returns (bool willing);
}
