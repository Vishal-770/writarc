# Particle CS / Bloxchain Protocol Prize Qualification & Security Scope

**Target Prize:** ETHGlobal Agentic Markets — Particle CS ("Best Governed Agentic App with Bloxchain Protocol")

## 1. Qualification Checklist

| Requirement | Writarc V3 Implementation | Status | Verification Type |
| :--- | :--- | :--- | :--- |
| **Official `@bloxchain/sdk` & `@bloxchain/contracts`** | `@bloxchain/sdk@2.0.2` + `@bloxchain/contracts@2.0.0`, dynamic catalog resolution (`createx-v1.1.0`) with bytecode check | **MET** | Live RPC (`S01`) |
| **Real On-Chain Account (`BasicFactory.cloneBlox`)** | `BasicAccount` instances deployed & inspected on Base Sepolia (`84532`): `0xa27Ef255...AFCB`, `0x5680e7Cb...55fA`, `0x1A5f926D...4cd8` | **MET** | Base Sepolia Tx |
| **RuntimeRBAC & GuardController Separation of Duties** | Distinct `OWNER_ROLE`, `BROADCASTER_ROLE`, `PROPOSER_ROLE`, `APPROVER_ROLE`; self-approval, unauthorized broadcast, wrong target, replay, and mutated calldata blocked on-chain | **MET** | Base Sepolia Tx (`T3–T7`) |
| **Unified V3 Graph Execution (`chain.protectedPayment`)** | Full V3 graph (`trigger.agent -> agent.task -> agent.propose -> payA -> payB -> data.output`) + 2-of-2 DKLs23 MPC (`M`) settled on Base Sepolia | **MET** | Base Sepolia Tx (`0xf77e6e42...`, `0x75186fcf...`, `0x904e6259...`) |
| **Native Cancellation & Multi-Deployment Isolation** | `cancelTimeLockExecutionWithMetaTx` (`0xf7221c13...`) + post-cancel rejection (`TransactionStatusMismatch`) + multi-vault whitelist isolation (`0x1adf...` + `0x0951...`) | **MET** | Base Sepolia Tx |
| **Developer Feedback Submitted** | Technical findings documented in [`FEEDBACK.md`](../../FEEDBACK.md) | **PENDING MANUAL SUBMIT** | Manual (`https://forms.gle/DKkTisEkeEeh7nay7`) |

## 2. Nethermind Security Audit Scope & Remaining Limitations

- **Bloxchain Protocol Core (`BasicAccount`, `GuardController`, `RuntimeRBAC`, `SecureOwnable`):** Writarc clones the official `createx-v1.1.0` implementation (`0xcD82b509a099B69e612eBC8c20bBe9f900b17402`) without modifying core Bloxchain contracts.
- **Writarc Boundary Contracts:** `WorkflowVault.sol` (Foundry `Settlement.t.sol`, `PolicyHash.t.sol`, and 256-run `Invariant.t.sol`) enforces `onlyAccount` (`BasicAccount`), immutable `policyHash`, dependency bitmasks, and budget caps.
- **Remaining Limitations (Explicitly Disclosed):**
  1. `chain.governedCall` (`WorkflowCallGate.sol`) is tested in local Foundry only (`4/4`) and remains **disabled (`implemented: false`)** until deployed and proven through `BasicAccount` on Base Sepolia.
  2. `approveTimeLockExecutionWithMetaTx` is a `review-before-settle` flow (executes on broadcaster submission of signed meta-tx without enforcing a 24h `releaseTime` waiting delay).
  3. Cloud deployment (GCP/Vercel) and live Gmail SMTP delivery remain intentionally deferred (local verification only).

## 3. 2–4 Minute Demo Video Plan

1. **0:00–0:45 — Studio & V3 Graph:** Open Writarc Studio (`/`), inspect V3 workflow graph (`trigger.agent` -> `agent.task` -> `agent.propose` -> `chain.protectedPayment` A -> `chain.protectedPayment` B -> `data.output`), compile deterministically, and show `policyHash` + Bloxchain `PermissionManifest`.
2. **0:45–1:45 — Bloxchain Account & Vault Provisioning:** Show `/accounts/[id]` reading live Base Sepolia `BasicAccount` (`GuardController` + `RuntimeRBAC` roles) and `/deployments/[id]` (`WorkflowVault` funded with TUSDC + Bloxchain config verified).
3. **1:45–3:00 — Agent Proposal -> MPC/Human Approval -> Settlement:** Run BYOA agent / MCP `submit_native_request`, inspect pending approval in `/approvals/[id]`, sign EIP-712 `approveTimeLockExecutionWithMetaTx` (and 2-of-2 DKLs23 MPC co-sign), broadcast via `BROADCASTER_ROLE`, and open the confirmed Base Sepolia tx on BaseScan.
4. **3:00–3:30 — Security Guarantees:** Show on-chain proof of `SignerNotAuthorized`, `TransactionStatusMismatch` after `cancelTimeLockExecutionWithMetaTx`, and multi-deployment whitelist isolation.
