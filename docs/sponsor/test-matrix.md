# Bloxchain Sponsor Verification & Test Matrix

## 1. Adapter & Live Base Sepolia Readback (`packages/bloxchain-adapter/test/sponsor-adapter.test.ts`)

| ID | Check | Target | Status |
| :--- | :--- | :--- | :--- |
| **S01** | `resolveDeployment` loads official `createx-v1.1.0` catalog & verifies bytecode | Base Sepolia (`84532`) | **VERIFIED** |
| **S02** | `resolveDeployment` fails closed on non-official chain ID (`31337`) | Adapter guard | **VERIFIED** |
| **S03** | `NATIVE_ROLE_HASHES` & `roleHashForName` avoid `@bloxchain/sdk@2.0.2` `ROLES` `bytes66` bug | Adapter role hashes | **VERIFIED** |
| **S04** | `inspectAccount` reads live `BasicAccount` state (`owner`, `broadcasters`, `recovery`, `timeLockPeriodSec`, `supportedRoles`) | `0xa27Ef255...AFCB` | **VERIFIED** |
| **S05** | `materializeConfig` skips existing roles and deduplicates target whitelisting across deployments | `0xa27Ef255...AFCB` | **VERIFIED** |
| **S06** | `cancelRequest`, `buildCancelApproval`, `submitCancelApproval` exported & typed | Adapter cancel flow | **VERIFIED** |

## 2. Preserved Base Sepolia Live Transaction Proofs

| Suite | Scope | Status | Reference |
| :--- | :--- | :--- | :--- |
| **Stage 0 (`T1–T7`)** | `cloneBlox`, `GuardedProbe`, P/H/B flow, self-approve rejection, fast-path rejection, inner `TxStatus.FAILED`, replay/mutated-calldata rejection, `OWNER_ROLE` admin action | **VERIFIED** | [docs/sponsor/proof.md](proof.md) |
| **Stage 1 (`WorkflowVault`)** | `WorkflowVault` + `BasicAccount` (`0x5680e7Cb...55fA`), dependency mask enforcement (`MissingDependency` -> unlock -> settle), `revoke()` + `refund()` | **VERIFIED** | [docs/security/vault-tests.md](../security/vault-tests.md) |
| **Stage 2 (E2E App)** | API + PostgreSQL + Worker + `P`/`R`/`H`/`B` settling `A` ([`0x5b937ef6...`](https://sepolia.basescan.org/tx/0x5b937ef69fbd44cc51b8b50074d27cddb7985184da658218eaf6125c55f5ec70)) & `B` ([`0x0dfbb9a4...`](https://sepolia.basescan.org/tx/0x0dfbb9a44b7e5509ea32c56bd4371783d337e8fac606d6ee30912a95b9ff9790)) | **VERIFIED** | [docs/status.md](../status.md) |
| **Stage 3 (2-of-2 MPC)** | DKLs23 2-of-2 threshold ECDSA co-signing `H` (`0xAF42...b4D3`) + Bloxchain `BasicAccount` settlement [`0xfd17806b...`](https://sepolia.basescan.org/tx/0xfd17806b8483c2b54f2cf267f91be2804b3b03cedf8f80fef2063d50d6fc9770) | **VERIFIED** | [docs/mpc/proof.md](../mpc/proof.md) |

## 3. Foundry, Compiler, Runtime, MPC, & API Suites

| Suite | Command | Classification |
| :--- | :--- | :--- |
| **Foundry Contracts** | `pnpm test:contracts` | **VERIFIED** (256 fuzz runs + `Settlement`, `PolicyHash`, `WorkflowCallGate`) |
| **Compiler (V1 + V3)** | `pnpm test:compiler` | **VERIFIED** |
| **V3 Runtime** | `pnpm test:runtime` | **VERIFIED** |
| **MPC Participant** | `pnpm test:mpc` | **VERIFIED** |
| **API Security & V3** | `pnpm test:api:security` & `pnpm test:api:v3` | **VERIFIED** |
| **`WorkflowCallGate` on Base Sepolia** | N/A | **NOT DEPLOYED / DISABLED** (`chain.governedCall` kept `implemented: false`) |
