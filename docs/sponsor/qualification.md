# Particle CS / Bloxchain Protocol Prize Qualification & Security Scope

**Target Prize:** ETHGlobal Agentic Markets — Particle CS ("Best Governed Agentic App with Bloxchain Protocol")

## 1. Qualification Checklist

| Requirement | Writarc V3 Implementation | Status |
| :--- | :--- | :--- |
| **Official `@bloxchain/sdk` & `@bloxchain/contracts`** | `@bloxchain/sdk@2.0.2` + `@bloxchain/contracts@2.0.0`, dynamic catalog resolution (`createx-v1.1.0`) with bytecode check | **MET** |
| **Real On-Chain Account (`BasicFactory.cloneBlox`)** | Every workspace deploys & inspects real `BasicAccount` instances on Base Sepolia (`84532`) | **MET** |
| **RuntimeRBAC & GuardController Separation of Duties** | Distinct `OWNER_ROLE`, `BROADCASTER_ROLE`, `AGENT_PROPOSER`, `HUMAN_APPROVER`; self-approval & unauthorized broadcast blocked on-chain | **MET** |
| **AI Agent Proposes, Human / MPC Approves** | BYOA agents (`@gwc/agent-sdk` / MCP) propose via `executeWithTimeLock`; human or 2-of-2 DKLs23 MPC approves via EIP-712 `approveTimeLockExecutionWithMetaTx` | **MET** |
| **Public Repo & Verifiable Base Sepolia Txs** | Full source + Base Sepolia tx proofs (`T1–T7`, Stage 1–3, MPC `0xfd17806b...`) | **MET** |
| **Developer Feedback Submitted** | Detailed technical findings documented in [`FEEDBACK.md`](../../FEEDBACK.md) (pending manual Google Form submission at `https://forms.gle/DKkTisEkeEeh7nay7`) | **PENDING USER FORM SUBMIT** |

## 2. Nethermind Security Audit Scope (Inherited Protocol Guarantees)

- **Bloxchain Protocol Core (`BasicAccount`, `GuardController`, `RuntimeRBAC`, `SecureOwnable`):** Writarc does **not** modify or fork Bloxchain core contracts; it clones the official `createx-v1.1.0` implementation (`0xcD82b509a099B69e612eBC8c20bBe9f900b17402`) from `BasicFactory` (`0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8`).
- **Writarc Boundary Contracts:** `WorkflowVault.sol` (in-repo Foundry `Settlement.t.sol`, `PolicyHash.t.sol`, and 256-run `Invariant.t.sol`) enforces `onlyAccount` (`BasicAccount` address), immutable `policyHash`, dependency bitmasks, and budget caps.

## 3. 2–4 Minute Demo Video Plan

1. **0:00–0:45 — Studio & V3 Graph:** Open Writarc Studio (`/`), inspect V3 workflow graph (`trigger.agent` -> `agent.propose` -> `chain.protectedPayment`), compile deterministically, and show `policyHash` + `PermissionManifest`.
2. **0:45–1:45 — Bloxchain Account & Vault Provisioning:** Show `/accounts/[id]` reading live Base Sepolia `BasicAccount` (`GuardController` + `RuntimeRBAC` roles) and `/deployments/[id]` (`WorkflowVault` funded with TUSDC + Bloxchain config verified).
3. **1:45–3:00 — Agent Proposal -> MPC/Human Approval -> Settlement:** Run BYOA agent / MCP `submit_native_request`, inspect pending approval in `/approvals/[id]`, sign EIP-712 `approveTimeLockExecutionWithMetaTx` (or 2-of-2 DKLs23 MPC co-sign), broadcast via `BROADCASTER_ROLE`, and open the confirmed Base Sepolia tx on BaseScan.
4. **3:00–3:30 — Negative Security Guarantee:** Show on-chain proof of `SignerNotAuthorized` / `MissingDependency` / `revoke()` + `refund()` returning funds to `BasicAccount`.
