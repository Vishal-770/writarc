// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../src/WorkflowVault.sol";
import "../src/TestToken.sol";

interface VmPH {
    function chainId(uint256) external;
}

contract PolicyHashTest {
    VmPH constant vm = VmPH(address(uint160(uint256(keccak256("hevm cheat code")))));

    function testPolicyHashMatchesAbiEncode() public {
        vm.chainId(84532);
        TestToken tok = new TestToken("TestUSDC", "TUSDC", 6);
        // Dummy contract account (has code)
        TestToken acct = new TestToken("Acct", "ACT", 18);

        address p = address(0x1111);
        address r = address(0x2222);
        address h = address(0x3333);

        WorkflowVault.Action[] memory actions = new WorkflowVault.Action[](2);
        actions[0] = WorkflowVault.Action({
            actionId: keccak256("A"),
            recipient: address(0x4444),
            maxAmount: 20_000_000,
            dependencyMask: 0
        });
        actions[1] = WorkflowVault.Action({
            actionId: keccak256("B"),
            recipient: address(0x5555),
            maxAmount: 50_000_000,
            dependencyMask: 1
        });

        WorkflowVault vault = new WorkflowVault(
            address(acct),
            address(tok),
            p,
            p,
            r,
            h,
            0,
            70_000_000,
            1893456000,
            actions
        );

        bytes32 expected = keccak256(
            abi.encode(
                uint256(1),
                uint256(84532),
                address(acct),
                address(tok),
                p,
                p,
                r,
                h,
                uint8(0),
                uint256(70_000_000),
                uint256(1893456000),
                actions
            )
        );
        require(vault.policyHash() == expected, "policyHash mismatch");
        require(vault.actionCount() == 2, "actionCount mismatch");
    }
}
