// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title GuardedProbe
/// @notice Minimal Stage 0 sponsor-proof target restricted to a single Bloxchain BasicAccount.
contract GuardedProbe {
    address public immutable account;
    bytes32 public lastValue;
    bool public adminFlag;

    error NotGovernedAccount(address caller, address expectedAccount);
    error IntentionalProbeRevert(bytes32 reason);

    event Recorded(bytes32 indexed value, address indexed caller);
    event AdminActionExecuted(address indexed caller);

    constructor(address _account) {
        require(_account != address(0), "zero account");
        account = _account;
    }

    modifier onlyAccount() {
        if (msg.sender != account) revert NotGovernedAccount(msg.sender, account);
        _;
    }

    function record(bytes32 value) external onlyAccount {
        lastValue = value;
        emit Recorded(value, msg.sender);
    }

    function reject() external view onlyAccount {
        revert IntentionalProbeRevert(lastValue);
    }

    function adminAction() external onlyAccount {
        adminFlag = true;
        emit AdminActionExecuted(msg.sender);
    }
}
