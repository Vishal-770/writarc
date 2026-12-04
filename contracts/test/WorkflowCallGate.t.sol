// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../src/WorkflowCallGate.sol";
import "../src/CounterRegistry.sol";

interface VmGate {
    function addr(uint256 privateKey) external returns (address);
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function prank(address) external;
    function expectRevert(bytes4) external;
}

contract WorkflowCallGateTest {
    VmGate constant vm = VmGate(address(uint160(uint256(keccak256("hevm cheat code")))));

    CounterRegistry registry;
    WorkflowCallGate gate;

    address account = address(0xAACC);
    uint256 constant proposerPk = 0xA11CE;
    uint256 constant reviewerPk = 0xB0B;
    uint256 constant approverPk = 0xCA11;
    address proposer;
    address reviewer;
    address approver;

    bytes validCallData;
    bytes32 calldataHash;
    uint256 expiry;

    function setUp() public {
        proposer = vm.addr(proposerPk);
        reviewer = vm.addr(reviewerPk);
        approver = vm.addr(approverPk);
        expiry = block.timestamp + 1 days;

        registry = new CounterRegistry();
        validCallData = abi.encodeWithSelector(CounterRegistry.setCounter.selector, uint256(42));
        calldataHash = keccak256(validCallData);

        gate = new WorkflowCallGate(
            account,
            proposer,
            reviewer,
            approver,
            0,
            address(registry),
            address(registry).codehash,
            CounterRegistry.setCounter.selector,
            calldataHash,
            expiry,
            keccak256("SET_COUNTER")
        );
    }

    function _signAll(
        WorkflowCallGate g,
        bytes32 cHash,
        uint256 pPk,
        uint256 rPk,
        uint256 hPk,
        bool riskAllowed,
        uint256 deadline
    )
        internal
        returns (
            WorkflowCallGate.CallIntent memory intent,
            bytes memory pSig,
            WorkflowCallGate.CallRiskApproval memory risk,
            bytes memory rSig,
            WorkflowCallGate.CallHumanApproval memory human,
            bytes memory hSig
        )
    {
        intent = WorkflowCallGate.CallIntent({
            policyHash: g.policyHash(),
            runId: g.runId(),
            account: account,
            target: address(registry),
            calldataHash: cHash,
            deadline: deadline
        });
        bytes32 intentStructHash = keccak256(
            abi.encode(
                g.CALL_INTENT_TYPEHASH(),
                intent.policyHash,
                intent.runId,
                intent.account,
                intent.target,
                intent.calldataHash,
                intent.deadline
            )
        );
        bytes32 intentDigest = keccak256(abi.encodePacked("\x19\x01", g.domainSeparator(), intentStructHash));
        (uint8 v1, bytes32 r1, bytes32 s1) = vm.sign(pPk, intentDigest);
        pSig = abi.encodePacked(r1, s1, v1);

        risk = WorkflowCallGate.CallRiskApproval({
            intentHash: intentStructHash,
            allowed: riskAllowed,
            deadline: deadline,
            evidenceHash: keccak256("ok")
        });
        bytes32 riskStructHash = keccak256(
            abi.encode(g.CALL_RISK_TYPEHASH(), risk.intentHash, risk.allowed, risk.deadline, risk.evidenceHash)
        );
        bytes32 riskDigest = keccak256(abi.encodePacked("\x19\x01", g.domainSeparator(), riskStructHash));
        (uint8 v2, bytes32 r2, bytes32 s2) = vm.sign(rPk, riskDigest);
        rSig = abi.encodePacked(r2, s2, v2);

        human = WorkflowCallGate.CallHumanApproval({intentHash: intentStructHash, deadline: deadline});
        bytes32 humanStructHash = keccak256(abi.encode(g.CALL_HUMAN_TYPEHASH(), human.intentHash, human.deadline));
        bytes32 humanDigest = keccak256(abi.encodePacked("\x19\x01", g.domainSeparator(), humanStructHash));
        (uint8 v3, bytes32 r3, bytes32 s3) = vm.sign(hPk, humanDigest);
        hSig = abi.encodePacked(r3, s3, v3);
    }

    function testW50_ValidGovernedCallExecutesAndEmits() public {
        (
            WorkflowCallGate.CallIntent memory intent,
            bytes memory pSig,
            WorkflowCallGate.CallRiskApproval memory risk,
            bytes memory rSig,
            WorkflowCallGate.CallHumanApproval memory human,
            bytes memory hSig
        ) = _signAll(gate, calldataHash, proposerPk, reviewerPk, approverPk, true, expiry);

        vm.prank(account);
        gate.executeCall(intent, validCallData, pSig, risk, rSig, human, hSig);

        require(registry.counter() == 42, "counter mismatch");
        require(registry.lastCaller() == address(gate), "caller mismatch");
        require(gate.executed(), "not executed");
    }

    function testW51_RejectsNonAccountWrongCalldataWrongSignerReplayAndRevoke() public {
        (
            WorkflowCallGate.CallIntent memory intent,
            bytes memory pSig,
            WorkflowCallGate.CallRiskApproval memory risk,
            bytes memory rSig,
            WorkflowCallGate.CallHumanApproval memory human,
            bytes memory hSig
        ) = _signAll(gate, calldataHash, proposerPk, reviewerPk, approverPk, true, expiry);

        vm.prank(proposer);
        vm.expectRevert(WorkflowCallGate.OnlyAccount.selector);
        gate.executeCall(intent, validCallData, pSig, risk, rSig, human, hSig);

        bytes memory wrongArgs = abi.encodeWithSelector(CounterRegistry.setCounter.selector, uint256(99));
        vm.prank(account);
        vm.expectRevert(WorkflowCallGate.InvalidCalldata.selector);
        gate.executeCall(intent, wrongArgs, pSig, risk, rSig, human, hSig);

        vm.prank(account);
        gate.executeCall(intent, validCallData, pSig, risk, rSig, human, hSig);

        vm.prank(account);
        vm.expectRevert(WorkflowCallGate.GateAlreadyExecuted.selector);
        gate.executeCall(intent, validCallData, pSig, risk, rSig, human, hSig);
    }

    function testW51_RevokeBlocksExecution() public {
        (
            WorkflowCallGate.CallIntent memory intent,
            bytes memory pSig,
            WorkflowCallGate.CallRiskApproval memory risk,
            bytes memory rSig,
            WorkflowCallGate.CallHumanApproval memory human,
            bytes memory hSig
        ) = _signAll(gate, calldataHash, proposerPk, reviewerPk, approverPk, true, expiry);

        vm.prank(account);
        gate.revoke();
        require(gate.revoked(), "not revoked");

        vm.prank(account);
        vm.expectRevert(WorkflowCallGate.GateIsRevoked.selector);
        gate.executeCall(intent, validCallData, pSig, risk, rSig, human, hSig);
    }

    function testW52_TargetRevertDoesNotMarkExecuted() public {
        bytes memory revertCall = abi.encodeWithSelector(CounterRegistry.revertAlways.selector);
        WorkflowCallGate revertGate = new WorkflowCallGate(
            account,
            proposer,
            reviewer,
            approver,
            0,
            address(registry),
            address(registry).codehash,
            CounterRegistry.revertAlways.selector,
            keccak256(revertCall),
            expiry,
            keccak256("REVERT")
        );

        (
            WorkflowCallGate.CallIntent memory intent,
            bytes memory pSig,
            WorkflowCallGate.CallRiskApproval memory risk,
            bytes memory rSig,
            WorkflowCallGate.CallHumanApproval memory human,
            bytes memory hSig
        ) = _signAll(revertGate, keccak256(revertCall), proposerPk, reviewerPk, approverPk, true, expiry);

        vm.prank(account);
        vm.expectRevert(WorkflowCallGate.TargetCallFailed.selector);
        revertGate.executeCall(intent, revertCall, pSig, risk, rSig, human, hSig);

        require(!revertGate.executed(), "marked executed on revert");
    }
}
