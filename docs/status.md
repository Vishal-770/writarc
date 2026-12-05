# Project Verification Status

## 1. Unified V3 Base Sepolia Live Proofs (`84532`)
- **Dual-Payment V3 Workflow (`scripts/verify-v3-base-sepolia.ts` Part 1):** **PASS** (Actual Base Sepolia Txs)
  - `BasicAccount`: `0x5680e7CbC907671d80461b6d804f0429EEA155fA`
  - `WorkflowVault`: `0x6c74772ae99dd252d27ce774b3432bf1176b6bc1` ([`0x5ca63899...`](https://sepolia.basescan.org/tx/0x5ca63899a1ff43944240b4a45d6323540adb6399d18cbc9f71834a643ae57dc2))
  - Payment A settled (`5,000,000` TUSDC): [`0xf77e6e42...`](https://sepolia.basescan.org/tx/0xf77e6e422fcadde12ead82b7dccd5f6cb971cc569e233913c9c961d62c7d21be)
  - Payment B settled (`5,000,000` TUSDC, unlocked after A): [`0x75186fcf...`](https://sepolia.basescan.org/tx/0x75186fcf104ee30416333964bfb2bc595b76e1b9d820eb16a2999a41e631c69e)
- **Unified V3 with 2-of-2 DKLs23 MPC (`scripts/verify-v3-base-sepolia.ts` Part 2):** **PASS** (Actual Base Sepolia Tx)
  - Derived Threshold Address (`M`): `0x3507c79492F3cfa97c1f6f71C9ACa400D0DCD0a6`
  - `WorkflowVault`: `0x23b22b94c8b0c3bb87a8978027bc6f9a63bbe078` ([`0x00f9e45f...`](https://sepolia.basescan.org/tx/0x00f9e45f2728397369766f93f6c8cf0a27325af432c0de8df0310eb1d7b9cd54))
  - MPC Settlement (`8,000,000` TUSDC): [`0x904e6259...`](https://sepolia.basescan.org/tx/0x904e6259745affd746e4ea3ff73a35352e0582872106c4fb3b18a404370ddae6)
- **Multi-Deployment Isolation & Native Cancellation (`scripts/verify-bloxchain-security.ts`):** **PASS** (Actual Base Sepolia Txs)
  - `BasicAccount`: `0x1A5f926D9976Ff7f07F5B78fF52Ce1Db77dF4cd8` ([`0x9a427146...`](https://sepolia.basescan.org/tx/0x9a42714671876122a26c0543b4a71b9bcd4d32f36bf748a8d5625f16fc0709f5))
  - Vault 1 (`0x1adf...`) + Vault 2 (`0x0951...`) isolated on same `BasicAccount`; repeat `materializeConfig` emitted `0` guard actions.
  - Native meta-tx cancellation (`txId=5`): [`0xf7221c13...`](https://sepolia.basescan.org/tx/0xf7221c13bd6e280f5aeab10a8dfe1a2cc97a86e762c41f3fb86ac39592d966f7); post-cancel settlement rejected with `TransactionStatusMismatch`.

## 2. Automated Local & RPC Suites
- `pnpm test:contracts`: **19/19 PASS** (`PolicyHashTest`, `GuardedProbeTest`, `WorkflowCallGateTest`, `SettlementTest`, 256-run `InvariantTest`)
- `pnpm test:compiler`: **13/13 PASS** (`compiler.test.ts` + `v3-compiler.test.ts`)
- `pnpm test:runtime`: **5/5 PASS** (`v3-handlers.test.ts` covering all 10 runtime node kinds & branching/merge modes)
- `pnpm test:mpc`: **4/4 PASS** (`standalone-mpc.test.ts`)
- `pnpm --filter @writarc/bloxchain-adapter test`: **6/6 PASS** (`sponsor-adapter.test.ts` `S01–S06` with live Base Sepolia RPC readback)
- `pnpm test:api:security`: **PASS** (`phase1-security.test.ts`)
- `pnpm test:api:v3`: **PASS** (`v3-unified-integration.test.ts`, `v3-protected-bridge.test.ts`, `v3-runtime-exhaustive.test.ts`)
- `pnpm --filter @writarc/bloxchain-adapter build`, `pnpm --filter @writarc/api build`, `pnpm --filter @writarc/web build`: **PASS**

## 3. Explicitly Disabled / Deferred Items
- **`chain.governedCall` (`WorkflowCallGate`):** Tested in Foundry (`4/4`) only; **disabled (`implemented: false`)** until deployed and verified on Base Sepolia.
- **Cloud Deployment (GCP/Vercel) & Live Gmail SMTP:** Deferred by scope (local verification only).
- **Particle CS Feedback Form:** Documented in [FEEDBACK.md](../../FEEDBACK.md); pending manual submission at `https://forms.gle/DKkTisEkeEeh7nay7`.
