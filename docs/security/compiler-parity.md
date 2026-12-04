# Stage 1 Compiler & ABI Parity Evidence

- **Vitest (`pnpm test:compiler`):** 7/7 passed (`C01–C07`, `C09`).
- **Foundry (`PolicyHashTest`):** `testPolicyHashMatchesAbiEncode` passed.
- **Base Sepolia On-Chain Parity (`pnpm stage1:e2e --execute`):**
  - Sequential `policyHash`: `0xad3cd146446a8d762c0880b74e0743a8a1c99cbc321febee552f5ceeb9006962` — matched `WorkflowVault(0x254efa1ad8ab91aced5e18320b7641f63a16f44f).policyHash()`.
  - Independent `policyHash`: `0x058904d46b5a38d16af39c406df38b855a67d9b2910f0cc3180d7e5d7f2a5db8` — matched `WorkflowVault(0xda1f6d801ebd51fe1a9b0c42282cb037cfdc6c8a).policyHash()`.
  - CLI (`pnpm policy:compile`): verified deterministic artifact output under `artifacts/<policyHash>/` for `examples/policies/sequential.json` and `examples/policies/independent.json`.
