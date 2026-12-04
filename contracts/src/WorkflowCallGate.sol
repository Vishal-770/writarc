// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title WorkflowCallGate
/// @notice Isolated, non-custodial, single-run fixed-calldata gate for reviewed nonpayable contract writes.
contract WorkflowCallGate is EIP712, ReentrancyGuard {
    struct CallIntent {
        bytes32 policyHash;
        bytes32 runId;
        address account;
        address target;
        bytes32 calldataHash;
        uint256 deadline;
    }

    struct CallRiskApproval {
        bytes32 intentHash;
        bool allowed;
        uint256 deadline;
        bytes32 evidenceHash;
    }

    struct CallHumanApproval {
        bytes32 intentHash;
        uint256 deadline;
    }

    bytes32 public constant CALL_INTENT_TYPEHASH = keccak256(
        "CallIntent(bytes32 policyHash,bytes32 runId,address account,address target,bytes32 calldataHash,uint256 deadline)"
    );
    bytes32 public constant CALL_RISK_TYPEHASH = keccak256(
        "CallRiskApproval(bytes32 intentHash,bool allowed,uint256 deadline,bytes32 evidenceHash)"
    );
    bytes32 public constant CALL_HUMAN_TYPEHASH = keccak256(
        "CallHumanApproval(bytes32 intentHash,uint256 deadline)"
    );

    uint256 public constant MAX_CALLDATA_BYTES = 4096;

    address public immutable account;
    address public immutable proposer;
    address public immutable reviewer;
    address public immutable approver;
    uint8 public immutable signerScheme;
    address public immutable target;
    bytes32 public immutable expectedTargetCodehash;
    bytes4 public immutable allowedSelector;
    bytes32 public immutable allowedCalldataHash;
    uint256 public immutable policyExpiry;
    bytes32 public immutable actionId;
    bytes32 public immutable policyHash;
    bytes32 public immutable runId;

    bool public executed;
    bool public revoked;

    event CallExecuted(
        bytes32 indexed policyHash,
        bytes32 indexed runId,
        address indexed target,
        bytes4 selector,
        bytes32 calldataHash,
        bytes32 intentHash
    );
    event GateRevoked(bytes32 indexed policyHash, address indexed account);

    error OnlyAccount();
    error GateAlreadyExecuted();
    error GateIsRevoked();
    error PolicyExpired();
    error InvalidActor();
    error InvalidTarget();
    error CodehashMismatch();
    error InvalidCalldata();
    error IntentMismatch();
    error RiskDenied();
    error ApprovalExpired();
    error InvalidSignature();
    error TargetCallFailed();

    constructor(
        address _account,
        address _proposer,
        address _reviewer,
        address _approver,
        uint8 _signerScheme,
        address _target,
        bytes32 _expectedTargetCodehash,
        bytes4 _allowedSelector,
        bytes32 _allowedCalldataHash,
        uint256 _policyExpiry,
        bytes32 _actionId
    ) EIP712("WritarcCallGate", "1") {
        if (
            _account == address(0) ||
            _proposer == address(0) ||
            _reviewer == address(0) ||
            _approver == address(0)
        ) revert InvalidActor();
        if (
            _proposer == _reviewer ||
            _proposer == _approver ||
            _reviewer == _approver ||
            _account == _proposer ||
            _account == _reviewer ||
            _account == _approver
        ) revert InvalidActor();
        if (_signerScheme > 1) revert InvalidActor();
        if (_target == address(0) || _target == _account || _target == address(this)) revert InvalidTarget();
        if (_target.code.length == 0 || _target.codehash != _expectedTargetCodehash) revert CodehashMismatch();
        if (_allowedSelector == bytes4(0) || _allowedCalldataHash == bytes32(0)) revert InvalidCalldata();
        if (_policyExpiry <= block.timestamp) revert PolicyExpired();

        account = _account;
        proposer = _proposer;
        reviewer = _reviewer;
        approver = _approver;
        signerScheme = _signerScheme;
        target = _target;
        expectedTargetCodehash = _expectedTargetCodehash;
        allowedSelector = _allowedSelector;
        allowedCalldataHash = _allowedCalldataHash;
        policyExpiry = _policyExpiry;
        actionId = _actionId;

        bytes32 pHash = keccak256(
            abi.encode(
                block.chainid,
                address(this),
                _account,
                _proposer,
                _reviewer,
                _approver,
                _signerScheme,
                _target,
                _expectedTargetCodehash,
                _allowedSelector,
                _allowedCalldataHash,
                _policyExpiry,
                _actionId
            )
        );
        policyHash = pHash;
        runId = keccak256(abi.encode(pHash, _proposer, uint256(0)));
    }

    function executeCall(
        CallIntent calldata intent,
        bytes calldata callData,
        bytes calldata proposerSig,
        CallRiskApproval calldata risk,
        bytes calldata riskSig,
        CallHumanApproval calldata human,
        bytes calldata humanSig
    ) external nonReentrant {
        if (msg.sender != account) revert OnlyAccount();
        if (revoked) revert GateIsRevoked();
        if (executed) revert GateAlreadyExecuted();
        if (block.timestamp > policyExpiry) revert PolicyExpired();

        if (
            intent.policyHash != policyHash ||
            intent.runId != runId ||
            intent.account != account ||
            intent.target != target ||
            intent.calldataHash != allowedCalldataHash
        ) revert IntentMismatch();

        if (intent.deadline < block.timestamp || intent.deadline > policyExpiry) revert ApprovalExpired();
        if (target.codehash != expectedTargetCodehash) revert CodehashMismatch();

        if (callData.length < 4 || callData.length > MAX_CALLDATA_BYTES) revert InvalidCalldata();
        if (bytes4(callData[:4]) != allowedSelector) revert InvalidCalldata();
        if (keccak256(callData) != allowedCalldataHash) revert InvalidCalldata();

        bytes32 intentHash = keccak256(
            abi.encode(
                CALL_INTENT_TYPEHASH,
                intent.policyHash,
                intent.runId,
                intent.account,
                intent.target,
                intent.calldataHash,
                intent.deadline
            )
        );

        if (ECDSA.recover(_hashTypedDataV4(intentHash), proposerSig) != proposer) revert InvalidSignature();

        if (!risk.allowed) revert RiskDenied();
        if (risk.intentHash != intentHash) revert IntentMismatch();
        if (risk.deadline < block.timestamp || risk.deadline > policyExpiry) revert ApprovalExpired();
        bytes32 riskHash = keccak256(
            abi.encode(CALL_RISK_TYPEHASH, risk.intentHash, risk.allowed, risk.deadline, risk.evidenceHash)
        );
        if (ECDSA.recover(_hashTypedDataV4(riskHash), riskSig) != reviewer) revert InvalidSignature();

        if (human.intentHash != intentHash) revert IntentMismatch();
        if (human.deadline < block.timestamp || human.deadline > policyExpiry) revert ApprovalExpired();
        bytes32 humanHash = keccak256(abi.encode(CALL_HUMAN_TYPEHASH, human.intentHash, human.deadline));
        if (ECDSA.recover(_hashTypedDataV4(humanHash), humanSig) != approver) revert InvalidSignature();

        executed = true;

        (bool ok, ) = target.call{value: 0}(callData);
        if (!ok) revert TargetCallFailed();

        emit CallExecuted(policyHash, runId, target, allowedSelector, allowedCalldataHash, intentHash);
    }

    function revoke() external {
        if (msg.sender != account) revert OnlyAccount();
        revoked = true;
        emit GateRevoked(policyHash, account);
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }
}
