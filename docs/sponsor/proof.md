# Bloxchain Sponsor & Unified V3 Base Sepolia Proof Evidence (`84532`)

All transaction hashes below are **actual Base Sepolia (`84532`) transactions** executed and verified on-chain.

## 1. Unified V3 Financial Execution Path (Base Sepolia `84532`)
**Script:** `scripts/verify-v3-base-sepolia.ts` (against live NestJS API + PostgreSQL + Base Sepolia)
**Governed `BasicAccount`:** `0x5680e7CbC907671d80461b6d804f0429EEA155fA`

### Part A — V3 Dual-Payment EOA Flow (`trigger.agent -> agent.task -> agent.propose -> chain.protectedPayment A -> chain.protectedPayment B -> data.output`)
- **`WorkflowVault` Deployed:** `0x6c74772ae99dd252d27ce774b3432bf1176b6bc1` ([`0x5ca63899...`](https://sepolia.basescan.org/tx/0x5ca63899a1ff43944240b4a45d6323540adb6399d18cbc9f71834a643ae57dc2))
- **Vault Funded (15,000,000 TUSDC):** [`0x1fed5f54...`](https://sepolia.basescan.org/tx/0x1fed5f54f198df53e9fe7b1cfd3b52954d3db79ffa40a5db8e4e42807e68ea43)
- **Payment A Settled (5,000,000 TUSDC, after `AUTHORIZE_INVOCATION`, `EXECUTE_AGENT_TASK`, `PROPOSE_ACTION`, `SIGN_INTENT`, `EVALUATE_RISK`, `APPLICATION` approval, `executeWithTimeLock`, `approveTimeLockExecutionWithMetaTx`):** [`0xf77e6e42...`](https://sepolia.basescan.org/tx/0xf77e6e422fcadde12ead82b7dccd5f6cb971cc569e233913c9c961d62c7d21be)
- **Payment B Settled (5,000,000 TUSDC, unlocked & settled only after A):** [`0x75186fcf...`](https://sepolia.basescan.org/tx/0x75186fcf104ee30416333964bfb2bc595b76e1b9d820eb16a2999a41e631c69e)
- **Terminal `data.output`:** Completed with `{ txA, txB }` only after Payment B settled.

### Part B — Unified V3 with 2-of-2 DKLs23 MPC (`signerScheme = threshold-ecdsa-2of2`)
- **2-of-2 DKLs23 Threshold Address (`M`):** `0x3507c79492F3cfa97c1f6f71C9ACa400D0DCD0a6`
- **`WorkflowVault` Deployed:** `0x23b22b94c8b0c3bb87a8978027bc6f9a63bbe078` ([`0x00f9e45f...`](https://sepolia.basescan.org/tx/0x00f9e45f2728397369766f93f6c8cf0a27325af432c0de8df0310eb1d7b9cd54))
- **Vault Funded (8,000,000 TUSDC):** [`0x65df6627...`](https://sepolia.basescan.org/tx/0x65df66274175c9a0220c2270beb11b311fb750582753911a26f17c0409aeb63c)
- **MPC-Signed V3 Settlement (`069995aa-0bf8-45ab-b615-ed3f0d4b4100`):** [`0x904e6259...`](https://sepolia.basescan.org/tx/0x904e6259745affd746e4ea3ff73a35352e0582872106c4fb3b18a404370ddae6) (verified `AUTHORIZE_INVOCATION`, `SIGN_INTENT` via 2-of-2 DKLs23 MPC, `EVALUATE_RISK`, `APPLICATION` approval, `CREATE_NATIVE_REQUEST`, and `NATIVE` Bloxchain approval).

## 2. Multi-Deployment Isolation & Native Cancellation (Base Sepolia `84532`)
**Script:** `scripts/verify-bloxchain-security.ts`
- **Fresh `BasicAccount` (`cloneBlox`):** `0x1A5f926D9976Ff7f07F5B78fF52Ce1Db77dF4cd8` ([`0x9a427146...`](https://sepolia.basescan.org/tx/0x9a42714671876122a26c0543b4a71b9bcd4d32f36bf748a8d5625f16fc0709f5))
- **Vault 1 Configured:** `0x1adf1fb094b85f686a71b1c15f9d12902e9918c3` (`guardConfigBatch` [`0xfc12efb2...`](https://sepolia.basescan.org/tx/0xfc12efb2f95020fe6ad07e82ef9666defd3718743a797a4c40bdc3f6ed158d63), `roleConfigBatch` [`0x8eb0af70...`](https://sepolia.basescan.org/tx/0x8eb0af709c90bf782675304c1513cb64ed85706421d3622ec3efe143c7198953))
- **Vault 2 Deployed & Configured:** `0x0951b9f0c014cd78b19ad71064177e49ffefb12d` (deploy [`0xffba378f...`](https://sepolia.basescan.org/tx/0xffba378f2c9009fda0233e49779564963beed340c0d93da4ad56cac384ca6c1c); `guardConfigBatch` [`0xda7e2866...`](https://sepolia.basescan.org/tx/0xda7e2866bb82c678df8f8a6879c296d91366e15b08d10860c9ec3d49f0b250a9), `roleConfigBatch` [`0x797a7d77...`](https://sepolia.basescan.org/tx/0x797a7d773313e646905a6650f49f92884646987a624c47c6cb8b85c55ba3f12c)).
  - Verified `materializeConfig` repeat run emitted `0` guard actions and `GuardController.getFunctionWhitelistTargets` retained both Vault 1 and Vault 2.
- **Native Cancellation (`txId = 5`):**
  - Pending request created: [`0x3bc30849...`](https://sepolia.basescan.org/tx/0x3bc308492f2c44ea2bfc1418f051d037db71779be2ac77a5b69467b73725989e)
  - Cancelled via `OWNER_ROLE` `SIGN_META_CANCEL` + `BROADCASTER_ROLE` `cancelTimeLockExecutionWithMetaTx`: [`0xf7221c13...`](https://sepolia.basescan.org/tx/0xf7221c13bd6e280f5aeab10a8dfe1a2cc97a86e762c41f3fb86ac39592d966f7) (`TxStatus.CANCELLED`)
  - Post-cancel `approveTimeLockExecutionWithMetaTx` rejected on-chain with `TransactionStatusMismatch`.

## 3. Preserved Stage 0 Probe (`T1–T7`, `0xa27Ef255...AFCB`)
- **Command:** `pnpm sponsor:probe --execute`
- **`BasicAccount`:** `0xa27Ef255c5E9b50F8a9eE0b24580a8A90983AFCB` ([`0x8b30efc8...`](https://sepolia.basescan.org/tx/0x8b30efc8b36347c8513d331c0f44d8e86e068d78c553b8706d4cb68da8e67ad5))
- **`GuardedProbe`:** `0x2ae49560779ba72e238f5d898e9cdce3a8cecb5f` ([`0x93cb268a...`](https://sepolia.basescan.org/tx/0x93cb268aa45b574f1d514fc4275322880ff8638857193c35e305dee9f4325176))
- **`T1–T7` Negative & Positive Proofs:** `P` self-approve rejected (`SignerNotAuthorized`), `B` self-approve rejected, `O` approve `record` rejected, fast-path `requestAndApproveExecution` rejected (`NoPermission`), unwhitelisted target rejected (`TargetNotWhitelisted`), inner `TxStatus.FAILED` (`IntentionalProbeRevert` [`0x0099aa82...`](https://sepolia.basescan.org/tx/0x0099aa82422a7514205a945f6f093f5a90864bb174c62e56a0d328fc40d92709)), mutated calldata rejected (`MetaTxRecordMismatchStoredTx`), replay rejected (`TransactionStatusMismatch`), mined invalid-sig revert ([`0xa696828b...`](https://sepolia.basescan.org/tx/0xa696828b65ec45709136b307123fb99df48152cbeb0a94fd984c3f27f510a848)), `OWNER_ROLE` `adminAction` ([`0xc91e2eff...`](https://sepolia.basescan.org/tx/0xc91e2effd8213a76d723c7224770a65bf670173bea1670b4b593f9e250b948ad)).

## 4. Disabled Feature Status
- `chain.governedCall` (`WorkflowCallGate.sol`): Verified in local Foundry tests (`4/4` passing), **not deployed** on Base Sepolia, and kept **disabled (`implemented: false`)**.
