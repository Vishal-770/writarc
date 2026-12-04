// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../src/WorkflowVault.sol";
import "../src/TestToken.sol";

interface VmSettle {
    function addr(uint256 privateKey) external returns (address);
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function prank(address) external;
    function expectRevert(bytes4) external;
    function expectRevert(bytes calldata) external;
    function warp(uint256) external;
}

contract SettlementTest {
    VmSettle constant vm = VmSettle(address(uint160(uint256(keccak256("hevm cheat code")))));

    uint256 constant P_PK = 0xA11CE;
    uint256 constant R_PK = 0xB0B;
    uint256 constant H_PK = 0xCA11;
    uint256 constant BAD_PK = 0xBAD;

    address P;
    address R;
    address H;
    address RECIP_A = address(0xAAAA);
    address RECIP_B = address(0xBBBB);

    TestToken token;
    TestToken accountContract;

    function setUp() public {
        P = vm.addr(P_PK);
        R = vm.addr(R_PK);
        H = vm.addr(H_PK);
        token = new TestToken("TestUSDC", "TUSDC", 6);
        accountContract = new TestToken("MockAcct", "MA", 18);
    }

    function _deployVault(uint256 maskB) internal returns (WorkflowVault) {
        WorkflowVault.Action[] memory actions = new WorkflowVault.Action[](2);
        actions[0] = WorkflowVault.Action({
            actionId: keccak256("A"),
            recipient: RECIP_A,
            maxAmount: 20_000_000,
            dependencyMask: 0
        });
        actions[1] = WorkflowVault.Action({
            actionId: keccak256("B"),
            recipient: RECIP_B,
            maxAmount: 50_000_000,
            dependencyMask: maskB
        });
        WorkflowVault vault = new WorkflowVault(
            address(accountContract),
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
        token.mint(address(vault), 100_000_000);
        return vault;
    }

    function _signPack(
        WorkflowVault vault,
        uint8 actionIndex,
        address recipient,
        uint256 amount,
        uint256 deadline,
        uint256 pPk,
        uint256 rPk,
        uint256 hPk,
        bool riskAllowed
    )
        internal
        returns (
            WorkflowVault.Intent memory intent,
            bytes memory pSig,
            WorkflowVault.RiskApproval memory riskApp,
            bytes memory rSig,
            WorkflowVault.HumanApproval memory humanApp,
            bytes memory hSig
        )
    {
        intent = WorkflowVault.Intent({
            policyHash: vault.policyHash(),
            runId: vault.runId(),
            actionIndex: actionIndex,
            account: address(accountContract),
            token: address(token),
            recipient: recipient,
            amount: amount,
            deadline: deadline
        });
        bytes32 digest = vault.hashIntent(intent);
        (uint8 v1, bytes32 r1, bytes32 s1) = vm.sign(pPk, digest);
        pSig = abi.encodePacked(r1, s1, v1);

        riskApp = WorkflowVault.RiskApproval({
            intentHash: digest,
            allowed: riskAllowed,
            deadline: deadline,
            evidenceHash: keccak256("ok")
        });
        (uint8 v2, bytes32 r2, bytes32 s2) = vm.sign(rPk, vault.hashRiskApproval(riskApp));
        rSig = abi.encodePacked(r2, s2, v2);

        humanApp = WorkflowVault.HumanApproval({
            intentHash: digest,
            deadline: deadline
        });
        (uint8 v3, bytes32 r3, bytes32 s3) = vm.sign(hPk, vault.hashHumanApproval(humanApp));
        hSig = abi.encodePacked(r3, s3, v3);
    }

    function testV01_SequentialAThenBSucceeds() public {
        WorkflowVault vault = _deployVault(1);
        uint256 dl = block.timestamp + 1000;

        (
            WorkflowVault.Intent memory iA,
            bytes memory pA,
            WorkflowVault.RiskApproval memory rA,
            bytes memory rsA,
            WorkflowVault.HumanApproval memory hA,
            bytes memory hsA
        ) = _signPack(vault, 0, RECIP_A, 20_000_000, dl, P_PK, R_PK, H_PK, true);

        vm.prank(address(accountContract));
        vault.settle(iA, pA, rA, rsA, hA, hsA);
        require(token.balanceOf(RECIP_A) == 20_000_000, "A balance");
        require(vault.completedMask() == 1, "mask A");

        (
            WorkflowVault.Intent memory iB,
            bytes memory pB,
            WorkflowVault.RiskApproval memory rB,
            bytes memory rsB,
            WorkflowVault.HumanApproval memory hB,
            bytes memory hsB
        ) = _signPack(vault, 1, RECIP_B, 50_000_000, dl, P_PK, R_PK, H_PK, true);

        vm.prank(address(accountContract));
        vault.settle(iB, pB, rB, rsB, hB, hsB);
        require(token.balanceOf(RECIP_B) == 50_000_000, "B balance");
        require(vault.completedMask() == 3, "mask AB");
        require(vault.totalSpent() == 70_000_000, "totalSpent");
    }

    function testV02_NonAccountCallerReverts() public {
        WorkflowVault vault = _deployVault(1);
        uint256 dl = block.timestamp + 1000;
        (
            WorkflowVault.Intent memory iA,
            bytes memory pA,
            WorkflowVault.RiskApproval memory rA,
            bytes memory rsA,
            WorkflowVault.HumanApproval memory hA,
            bytes memory hsA
        ) = _signPack(vault, 0, RECIP_A, 10_000_000, dl, P_PK, R_PK, H_PK, true);

        vm.expectRevert(abi.encodeWithSelector(WorkflowVault.NotGovernedAccount.selector, P, address(accountContract)));
        vm.prank(P);
        vault.settle(iA, pA, rA, rsA, hA, hsA);
    }

    function testV03_SequentialBBeforeAReverts() public {
        WorkflowVault vault = _deployVault(1);
        uint256 dl = block.timestamp + 1000;
        (
            WorkflowVault.Intent memory iB,
            bytes memory pB,
            WorkflowVault.RiskApproval memory rB,
            bytes memory rsB,
            WorkflowVault.HumanApproval memory hB,
            bytes memory hsB
        ) = _signPack(vault, 1, RECIP_B, 50_000_000, dl, P_PK, R_PK, H_PK, true);

        vm.expectRevert(abi.encodeWithSelector(WorkflowVault.MissingDependency.selector, 1, 0));
        vm.prank(address(accountContract));
        vault.settle(iB, pB, rB, rsB, hB, hsB);
    }

    function testV04_IndependentBFirstSucceeds() public {
        WorkflowVault vault = _deployVault(0);
        uint256 dl = block.timestamp + 1000;
        (
            WorkflowVault.Intent memory iB,
            bytes memory pB,
            WorkflowVault.RiskApproval memory rB,
            bytes memory rsB,
            WorkflowVault.HumanApproval memory hB,
            bytes memory hsB
        ) = _signPack(vault, 1, RECIP_B, 50_000_000, dl, P_PK, R_PK, H_PK, true);

        vm.prank(address(accountContract));
        vault.settle(iB, pB, rB, rsB, hB, hsB);
        require(token.balanceOf(RECIP_B) == 50_000_000, "B first balance");
        require(vault.completedMask() == 2, "mask B");
    }

    function testV05_ReplayReverts() public {
        WorkflowVault vault = _deployVault(0);
        uint256 dl = block.timestamp + 1000;
        (
            WorkflowVault.Intent memory iA,
            bytes memory pA,
            WorkflowVault.RiskApproval memory rA,
            bytes memory rsA,
            WorkflowVault.HumanApproval memory hA,
            bytes memory hsA
        ) = _signPack(vault, 0, RECIP_A, 10_000_000, dl, P_PK, R_PK, H_PK, true);

        vm.prank(address(accountContract));
        vault.settle(iA, pA, rA, rsA, hA, hsA);

        vm.expectRevert(abi.encodeWithSelector(WorkflowVault.AlreadyExecuted.selector, uint8(0)));
        vm.prank(address(accountContract));
        vault.settle(iA, pA, rA, rsA, hA, hsA);
    }

    function testV07_V08_WrongSignerOrRiskDeniedReverts() public {
        WorkflowVault vault = _deployVault(0);
        uint256 dl = block.timestamp + 1000;

        (
            WorkflowVault.Intent memory iA,
            bytes memory pA,
            WorkflowVault.RiskApproval memory rA,
            bytes memory rsA,
            WorkflowVault.HumanApproval memory hA,
            bytes memory hsA
        ) = _signPack(vault, 0, RECIP_A, 10_000_000, dl, BAD_PK, R_PK, H_PK, true);
        vm.expectRevert(abi.encodeWithSelector(WorkflowVault.WrongProposer.selector, P, vm.addr(BAD_PK)));
        vm.prank(address(accountContract));
        vault.settle(iA, pA, rA, rsA, hA, hsA);

        (iA, pA, rA, rsA, hA, hsA) = _signPack(vault, 0, RECIP_A, 10_000_000, dl, P_PK, R_PK, H_PK, false);
        vm.expectRevert(WorkflowVault.RiskDenied.selector);
        vm.prank(address(accountContract));
        vault.settle(iA, pA, rA, rsA, hA, hsA);
    }

    function testV10_ActionCapExceededReverts() public {
        WorkflowVault vault = _deployVault(0);
        uint256 dl = block.timestamp + 1000;
        (
            WorkflowVault.Intent memory iA,
            bytes memory pA,
            WorkflowVault.RiskApproval memory rA,
            bytes memory rsA,
            WorkflowVault.HumanApproval memory hA,
            bytes memory hsA
        ) = _signPack(vault, 0, RECIP_A, 20_000_001, dl, P_PK, R_PK, H_PK, true);

        vm.expectRevert(abi.encodeWithSelector(WorkflowVault.ActionBudgetExceeded.selector, 20_000_001, 20_000_000));
        vm.prank(address(accountContract));
        vault.settle(iA, pA, rA, rsA, hA, hsA);
    }

    function testV12_V13_RevokeBlocksSettleAndRefundsToAccount() public {
        WorkflowVault vault = _deployVault(0);
        uint256 dl = block.timestamp + 1000;
        (
            WorkflowVault.Intent memory iA,
            bytes memory pA,
            WorkflowVault.RiskApproval memory rA,
            bytes memory rsA,
            WorkflowVault.HumanApproval memory hA,
            bytes memory hsA
        ) = _signPack(vault, 0, RECIP_A, 10_000_000, dl, P_PK, R_PK, H_PK, true);

        vm.expectRevert(WorkflowVault.NotRevoked.selector);
        vm.prank(address(accountContract));
        vault.refund();

        vm.prank(address(accountContract));
        vault.revoke();

        vm.expectRevert(WorkflowVault.PolicyRevoked.selector);
        vm.prank(address(accountContract));
        vault.settle(iA, pA, rA, rsA, hA, hsA);

        vm.prank(address(accountContract));
        vault.refund();
        require(token.balanceOf(address(accountContract)) == 100_000_000, "refunded to account");
        require(token.balanceOf(address(vault)) == 0, "vault empty");
    }
}
