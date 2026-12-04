// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title WorkflowVault
/// @notice Immutable per-deployment settlement vault enforcing compiled DAG dependencies, caps, expiry, and P/R/H EIP-712 signatures.
contract WorkflowVault is EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct Action {
        bytes32 actionId;
        address recipient;
        uint256 maxAmount;
        uint256 dependencyMask;
    }

    struct Intent {
        bytes32 policyHash;
        bytes32 runId;
        uint8 actionIndex;
        address account;
        address token;
        address recipient;
        uint256 amount;
        uint256 deadline;
    }

    struct RiskApproval {
        bytes32 intentHash;
        bool allowed;
        uint256 deadline;
        bytes32 evidenceHash;
    }

    struct HumanApproval {
        bytes32 intentHash;
        uint256 deadline;
    }

    bytes32 public constant INTENT_TYPEHASH = keccak256(
        "Intent(bytes32 policyHash,bytes32 runId,uint8 actionIndex,address account,address token,address recipient,uint256 amount,uint256 deadline)"
    );
    bytes32 public constant RISK_APPROVAL_TYPEHASH = keccak256(
        "RiskApproval(bytes32 intentHash,bool allowed,uint256 deadline,bytes32 evidenceHash)"
    );
    bytes32 public constant HUMAN_APPROVAL_TYPEHASH = keccak256(
        "HumanApproval(bytes32 intentHash,uint256 deadline)"
    );

    address public immutable account;
    address public immutable token;
    address public immutable nativeRequester;
    address public immutable proposer;
    address public immutable riskSigner;
    address public immutable humanApprover;
    uint8 public immutable signerScheme;
    uint256 public immutable totalBudget;
    uint256 public immutable expiry;
    bytes32 public immutable policyHash;
    bytes32 public immutable runId;

    Action[] private _actions;
    uint256 public completedMask;
    uint256 public totalSpent;
    bool public revoked;

    error NotGovernedAccount(address caller, address expected);
    error PolicyRevoked();
    error PolicyExpired(uint256 expiry, uint256 currentTimestamp);
    error WrongPolicy(bytes32 expected, bytes32 observed);
    error WrongRun(bytes32 expected, bytes32 observed);
    error WrongAccount(address expected, address observed);
    error WrongToken(address expected, address observed);
    error InvalidAction(uint8 actionIndex);
    error AlreadyExecuted(uint8 actionIndex);
    error MissingDependency(uint256 requiredMask, uint256 actualMask);
    error WrongRecipient(address expected, address observed);
    error InvalidAmount();
    error ActionBudgetExceeded(uint256 amount, uint256 maxAmount);
    error GlobalBudgetExceeded(uint256 requested, uint256 remaining);
    error InsufficientVaultBalance(uint256 required, uint256 available);
    error IntentExpired(uint256 deadline, uint256 currentTimestamp);
    error ApprovalExpired(uint256 deadline, uint256 currentTimestamp);
    error ApprovalMismatch(bytes32 expectedIntentHash, bytes32 observedIntentHash);
    error RiskDenied();
    error WrongProposer(address expected, address recovered);
    error WrongRiskSigner(address expected, address recovered);
    error WrongHumanSigner(address expected, address recovered);
    error NotRevoked();
    error AlreadyRevoked();
    error InvalidConstructorParam(string reason);

    event ActionSettled(
        bytes32 indexed policyHash,
        bytes32 indexed runId,
        uint8 indexed actionIndex,
        address token,
        address recipient,
        uint256 amount,
        bytes32 intentHash
    );
    event VaultRevoked(bytes32 indexed policyHash, address indexed account);
    event Refunded(bytes32 indexed policyHash, address indexed token, address indexed account, uint256 amount);

    constructor(
        address account_,
        address token_,
        address nativeRequester_,
        address proposer_,
        address riskSigner_,
        address humanApprover_,
        uint8 signerScheme_,
        uint256 totalBudget_,
        uint256 expiry_,
        Action[] memory actions_
    ) EIP712("GovernedWorkflowVault", "1") {
        if (account_ == address(0) || account_.code.length == 0) revert InvalidConstructorParam("account");
        if (token_ == address(0) || token_.code.length == 0) revert InvalidConstructorParam("token");
        if (
            nativeRequester_ == address(0) ||
            proposer_ == address(0) ||
            riskSigner_ == address(0) ||
            humanApprover_ == address(0)
        ) revert InvalidConstructorParam("zero signer");

        if (
            proposer_ == riskSigner_ ||
            proposer_ == humanApprover_ ||
            riskSigner_ == humanApprover_ ||
            nativeRequester_ == riskSigner_ ||
            nativeRequester_ == humanApprover_
        ) revert InvalidConstructorParam("role collision");

        if (signerScheme_ > 1) revert InvalidConstructorParam("signerScheme");
        if (signerScheme_ == 0 && nativeRequester_ != proposer_) revert InvalidConstructorParam("eoa requester mismatch");
        if (signerScheme_ == 1 && nativeRequester_ == proposer_) revert InvalidConstructorParam("mpc requester collision");

        if (totalBudget_ == 0) revert InvalidConstructorParam("zero budget");
        if (expiry_ <= block.timestamp) revert InvalidConstructorParam("expired");
        if (actions_.length == 0 || actions_.length > 4) revert InvalidConstructorParam("actions length");

        for (uint256 i = 0; i < actions_.length; i++) {
            Action memory a = actions_[i];
            if (a.actionId == bytes32(0)) revert InvalidConstructorParam("zero actionId");
            if (a.recipient == address(0) || a.recipient == address(this)) revert InvalidConstructorParam("recipient");
            if (a.maxAmount == 0 || a.maxAmount > totalBudget_) revert InvalidConstructorParam("maxAmount");
            if ((a.dependencyMask >> i) != 0) revert InvalidConstructorParam("invalid mask");
            for (uint256 j = 0; j < i; j++) {
                if (actions_[j].actionId == a.actionId) revert InvalidConstructorParam("duplicate actionId");
            }
            _actions.push(a);
        }

        account = account_;
        token = token_;
        nativeRequester = nativeRequester_;
        proposer = proposer_;
        riskSigner = riskSigner_;
        humanApprover = humanApprover_;
        signerScheme = signerScheme_;
        totalBudget = totalBudget_;
        expiry = expiry_;

        bytes32 pHash = keccak256(
            abi.encode(
                uint256(1),
                block.chainid,
                account_,
                token_,
                nativeRequester_,
                proposer_,
                riskSigner_,
                humanApprover_,
                signerScheme_,
                totalBudget_,
                expiry_,
                actions_
            )
        );
        policyHash = pHash;
        runId = keccak256(abi.encode(pHash, proposer_, uint256(0)));
    }

    modifier onlyAccount() {
        if (msg.sender != account) revert NotGovernedAccount(msg.sender, account);
        _;
    }

    function actionCount() external view returns (uint256) {
        return _actions.length;
    }

    function actionAt(uint256 index) external view returns (Action memory) {
        return _actions[index];
    }

    function availableBudget() external view returns (uint256) {
        return totalBudget - totalSpent;
    }

    function tokenBalance() external view returns (uint256) {
        return IERC20(token).balanceOf(address(this));
    }

    function hashIntent(Intent calldata intent) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    INTENT_TYPEHASH,
                    intent.policyHash,
                    intent.runId,
                    intent.actionIndex,
                    intent.account,
                    intent.token,
                    intent.recipient,
                    intent.amount,
                    intent.deadline
                )
            )
        );
    }

    function hashRiskApproval(RiskApproval calldata approval) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    RISK_APPROVAL_TYPEHASH,
                    approval.intentHash,
                    approval.allowed,
                    approval.deadline,
                    approval.evidenceHash
                )
            )
        );
    }

    function hashHumanApproval(HumanApproval calldata approval) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(abi.encode(HUMAN_APPROVAL_TYPEHASH, approval.intentHash, approval.deadline))
        );
    }

    function settle(
        Intent calldata intent,
        bytes calldata proposerSig,
        RiskApproval calldata riskApproval,
        bytes calldata riskSig,
        HumanApproval calldata humanApproval,
        bytes calldata humanSig
    ) external onlyAccount nonReentrant {
        if (revoked) revert PolicyRevoked();
        if (block.timestamp > expiry) revert PolicyExpired(expiry, block.timestamp);
        if (intent.policyHash != policyHash) revert WrongPolicy(policyHash, intent.policyHash);
        if (intent.runId != runId) revert WrongRun(runId, intent.runId);
        if (intent.account != account) revert WrongAccount(account, intent.account);
        if (intent.token != token) revert WrongToken(token, intent.token);
        if (intent.actionIndex >= _actions.length) revert InvalidAction(intent.actionIndex);

        uint256 bit = uint256(1) << intent.actionIndex;
        if ((completedMask & bit) != 0) revert AlreadyExecuted(intent.actionIndex);

        Action memory action = _actions[intent.actionIndex];
        if ((completedMask & action.dependencyMask) != action.dependencyMask) {
            revert MissingDependency(action.dependencyMask, completedMask);
        }
        if (intent.recipient != action.recipient) revert WrongRecipient(action.recipient, intent.recipient);
        if (intent.amount == 0) revert InvalidAmount();
        if (intent.amount > action.maxAmount) revert ActionBudgetExceeded(intent.amount, action.maxAmount);
        uint256 remaining = totalBudget - totalSpent;
        if (intent.amount > remaining) revert GlobalBudgetExceeded(intent.amount, remaining);

        uint256 bal = IERC20(token).balanceOf(address(this));
        if (bal < intent.amount) revert InsufficientVaultBalance(intent.amount, bal);

        if (block.timestamp > intent.deadline || intent.deadline > expiry) {
            revert IntentExpired(intent.deadline, block.timestamp);
        }

        bytes32 intentDigest = hashIntent(intent);
        address recoveredProposer = ECDSA.recover(intentDigest, proposerSig);
        if (recoveredProposer != proposer) revert WrongProposer(proposer, recoveredProposer);

        if (!riskApproval.allowed) revert RiskDenied();
        if (riskApproval.intentHash != intentDigest) {
            revert ApprovalMismatch(intentDigest, riskApproval.intentHash);
        }
        if (block.timestamp > riskApproval.deadline || riskApproval.deadline > intent.deadline) {
            revert ApprovalExpired(riskApproval.deadline, block.timestamp);
        }
        address recoveredRisk = ECDSA.recover(hashRiskApproval(riskApproval), riskSig);
        if (recoveredRisk != riskSigner) revert WrongRiskSigner(riskSigner, recoveredRisk);

        if (humanApproval.intentHash != intentDigest) {
            revert ApprovalMismatch(intentDigest, humanApproval.intentHash);
        }
        if (block.timestamp > humanApproval.deadline || humanApproval.deadline > intent.deadline) {
            revert ApprovalExpired(humanApproval.deadline, block.timestamp);
        }
        address recoveredHuman = ECDSA.recover(hashHumanApproval(humanApproval), humanSig);
        if (recoveredHuman != humanApprover) revert WrongHumanSigner(humanApprover, recoveredHuman);

        completedMask |= bit;
        totalSpent += intent.amount;

        IERC20(token).safeTransfer(intent.recipient, intent.amount);

        emit ActionSettled(
            policyHash,
            runId,
            intent.actionIndex,
            token,
            intent.recipient,
            intent.amount,
            intentDigest
        );
    }

    function revoke() external onlyAccount {
        if (revoked) revert AlreadyRevoked();
        revoked = true;
        emit VaultRevoked(policyHash, account);
    }

    function refund() external onlyAccount nonReentrant {
        if (!revoked) revert NotRevoked();
        uint256 bal = IERC20(token).balanceOf(address(this));
        if (bal > 0) {
            IERC20(token).safeTransfer(account, bal);
        }
        emit Refunded(policyHash, token, account, bal);
    }
}
