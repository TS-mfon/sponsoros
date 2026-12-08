// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

contract PositiveCounter {
    error PositiveValueRequired();

    mapping(address sender => uint256 value) public values;

    event PositiveSet(address indexed sender, uint256 value);

    function setPositive(uint256 value) external {
        if (value == 0) revert PositiveValueRequired();
        values[msg.sender] = value;
        emit PositiveSet(msg.sender, value);
    }
}
