// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title CounterRegistry
/// @notice Simple reviewed nonpayable target contract for Stage E WorkflowCallGate verification.
contract CounterRegistry {
    uint256 public counter;
    address public lastCaller;

    event CounterUpdated(uint256 indexed newValue, address indexed caller);

    function setCounter(uint256 newValue) external {
        counter = newValue;
        lastCaller = msg.sender;
        emit CounterUpdated(newValue, msg.sender);
    }

    function revertAlways() external pure {
        revert("INTENTIONAL_TARGET_REVERT");
    }

    function attemptReenter(address gate, bytes calldata payload) external {
        (bool ok, ) = gate.call(payload);
        require(ok, "REENTER_FAILED");
    }
}
