// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../src/WorkflowVault.sol";
import "../src/TestToken.sol";

interface VmInv {
    function addr(uint256 privateKey) external returns (address);
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function prank(address) external;
}

contract InvariantTest {
    VmInv constant vm = VmInv(address(uint160(uint256(keccak256("hevm cheat code")))));

    uint256 constant P_PK = 0xA11CE;
    uint256 constant R_PK = 0xB0B;
    uint256 constant H_PK = 0xCA11;

    function testFuzzBudgetAndMaskInvariants(uint256 rawAmtA, uint256 rawAmtB) public {
        uint256 amtA = (rawAmtA % 20_000_000) + 1;
        uint256 amtB = (rawAmtB % 50_000_000) + 1;

        address P = vm.addr(P_PK);
        address R = vm.addr(R_PK);
        address H = vm.addr(H_PK);
        TestToken token = new TestToken("TestUSDC", "TUSDC", 6);
        TestToken acct = new TestToken("Acct", "ACT", 18);

        WorkflowVault.Action[] memory actions = new WorkflowVault.Action[](2);
        actions[0] = WorkflowVault.Action({
            actionId: keccak256("A"),
            recipient: address(0xAAAA),
            maxAmount: 20_000_000,
            dependencyMask: 0
        });
        actions[1] = WorkflowVault.Action({
            actionId: keccak256("B"),
            recipient: address(0xBBBB),
            maxAmount: 50_000_000,
            dependencyMask: 1
        });

        WorkflowVault vault = new WorkflowVault(
            address(acct),
            address(token),
            P,
            P,
            R,
            H,
            0,
            70_000_000,
            block.timestamp + 10_000,
            actions
        );
        token.mint(address(vault), 70_000_000);

        uint256 dl = block.timestamp + 1000;
        _execute(vault, acct, token, 0, address(0xAAAA), amtA, dl, P, R, H);
        _execute(vault, acct, token, 1, address(0xBBBB), amtB, dl, P, R, H);

        require(vault.totalSpent() == amtA + amtB, "sum mismatch");
        require(vault.totalSpent() <= vault.totalBudget(), "budget exceeded");
        require(vault.completedMask() == 3, "mask mismatch");
    }

    function _execute(
        WorkflowVault vault,
        TestToken acct,
        TestToken token,
        uint8 idx,
        address recipient,
        uint256 amt,
        uint256 dl,
        address,
        address,
        address
    ) internal {
        WorkflowVault.Intent memory intent = WorkflowVault.Intent({
            policyHash: vault.policyHash(),
            runId: vault.runId(),
            actionIndex: idx,
            account: address(acct),
            token: address(token),
            recipient: recipient,
            amount: amt,
            deadline: dl
        });
        bytes32 digest = vault.hashIntent(intent);
        (uint8 v1, bytes32 r1, bytes32 s1) = vm.sign(P_PK, digest);
        WorkflowVault.RiskApproval memory riskApp = WorkflowVault.RiskApproval({
            intentHash: digest,
            allowed: true,
            deadline: dl,
            evidenceHash: keccak256("ok")
        });
        (uint8 v2, bytes32 r2, bytes32 s2) = vm.sign(R_PK, vault.hashRiskApproval(riskApp));
        WorkflowVault.HumanApproval memory humanApp = WorkflowVault.HumanApproval({
            intentHash: digest,
            deadline: dl
        });
        (uint8 v3, bytes32 r3, bytes32 s3) = vm.sign(H_PK, vault.hashHumanApproval(humanApp));

        vm.prank(address(acct));
        vault.settle(
            intent,
            abi.encodePacked(r1, s1, v1),
            riskApp,
            abi.encodePacked(r2, s2, v2),
            humanApp,
            abi.encodePacked(r3, s3, v3)
        );
    }
}
