# Stage 0 Sponsor Proof Evidence (Base Sepolia `84532`)

- **Command:** `pnpm sponsor:probe --execute`
- **Account (`BasicAccount`):** `0xa27Ef255c5E9b50F8a9eE0b24580a8A90983AFCB`
- **Probe (`GuardedProbe`):** `0x2ae49560779ba72e238f5d898e9cdce3a8cecb5f`

## Test Results

| Test | Status | Evidence & Explorer Links |
| :--- | :--- | :--- |
| **T1** | **PASS** | `cloneBlox` ([0x8b30efc8...](https://sepolia.basescan.org/tx/0x8b30efc8b36347c8513d331c0f44d8e86e068d78c553b8706d4cb68da8e67ad5)), `gasUsed = 16152485`, block `67366491`. Read back `owner`, `broadcasters`, `recovery`, `timeLockPeriodSec = 86400`, `protocolVersion = 1.1.0`. |
| **T2** | **PASS** | Deployed `GuardedProbe` ([0x93cb268a...](https://sepolia.basescan.org/tx/0x93cb268aa45b574f1d514fc4275322880ff8638857193c35e305dee9f4325176)); guard batch ([0x2338641a...](https://sepolia.basescan.org/tx/0x2338641a8461082532bafab06ac6c0da2cef30aadb1a70f879bbc86425a3ed32)); role batch ([0x0d81bcb1...](https://sepolia.basescan.org/tx/0x0d81bcb1c173c564b9e79777b8eb5235c0134c4d2396806e525ddbc9a5dca53e)); verified at block `67366535`; `P` request `txId=3` ([0xcf3b44f7...](https://sepolia.basescan.org/tx/0xcf3b44f7e5fa27554691c7b6c3f1acd30cbd17dc2d47b7e5736ba85b800f1790)); `H` sign + `B` submit ([0x859d88fb...](https://sepolia.basescan.org/tx/0x859d88fb7616879141a61185b5c15e39a3d8d4f303adb7cfa04577ceb73fb459)) -> `COMPLETED`, `lastValue` updated. |
| **T3** | **PASS** | `P` request `txId=4` ([0x06c9f749...](https://sepolia.basescan.org/tx/0x06c9f74918a6ab155a9371c021416c14254931df341a0d9759d707cc0f6d13e7)). `P` self-approve rejected: `SignerNotAuthorized(0xbFDd1e6923b58789003A01c458e9D3ce11Bf97c2)`; `B` self-approve rejected: `SignerNotAuthorized(0x6E2eA6E341A0734B3547C909BBD840203e2B3DB1)`; `O` approve `record` rejected: `SignerNotAuthorized(0xe84AC0843dE8799198dB599099688f2c6154c1D2)`. |
| **T4** | **PASS** | Fast-path `requestAndApproveExecution` rejected: `NoPermission(0x6E2eA6E341A0734B3547C909BBD840203e2B3DB1)`; unwhitelisted target rejected: `TargetNotWhitelisted(0xe84AC0843dE8799198dB599099688f2c6154c1D2, 0xb5c645bd)`; invalid broadcaster (`P`) rejected: `NoPermission(0xbFDd1e6923b58789003A01c458e9D3ce11Bf97c2)`. |
| **T5** | **PASS** | `P` request `reject()` `txId=5` ([0x9e2c2b3b...](https://sepolia.basescan.org/tx/0x9e2c2b3b264ccfadec497ca63aa831040700eebed333a887f3bfedf79a36d278)); `H` valid approval + `B` submit ([0x0099aa82...](https://sepolia.basescan.org/tx/0x0099aa82422a7514205a945f6f093f5a90864bb174c62e56a0d328fc40d92709)) -> outer `status: success`, inner `TxStatus.FAILED` (`IntentionalProbeRevert`), `H` nonce incremented `1 -> 2`. |
| **T6** | **PASS** | Mutated calldata rejected: `MetaTxRecordMismatchStoredTx(4)`; replay of `T2` approval rejected: `TransactionStatusMismatch(1, 5)`; mined invalid-signature tx ([0xa696828b...](https://sepolia.basescan.org/tx/0xa696828b65ec45709136b307123fb99df48152cbeb0a94fd984c3f27f510a848)) reverted on-chain (`receipt.status === 'reverted'`). |
| **T7** | **PASS** | `P` unauthorized `adminAction()` rejected: `SignerNotAuthorized(0xbFDd1e6923b58789003A01c458e9D3ce11Bf97c2)`; `O` signed + `B` submitted `adminAction()` ([0xc91e2eff...](https://sepolia.basescan.org/tx/0xc91e2effd8213a76d723c7224770a65bf670173bea1670b4b593f9e250b948ad)) -> `adminFlag == true`. |

## Preserved Application & MPC Proofs (Base Sepolia `84532`)

- **Stage 1 (`WorkflowVault` + `BasicAccount` `0x5680e7Cb...55fA`):** [docs/security/vault-tests.md](../security/vault-tests.md) — `MissingDependency` rejection ([`0x1da85edb...`](https://sepolia.basescan.org/tx/0x1da85edbb07c53c4485996d9357ee625066774870b2abb381fa759519cae5673)), ordered settlement `A` & `B`, governed `revoke()` + `refund()` returning `20,000,000` TUSDC to `BasicAccount`.
- **Stage 2 (API + PostgreSQL + Worker + `WorkflowVault` `0x1adf1fb0...918c3`):** Settled `A` ([`0x5b937ef6...`](https://sepolia.basescan.org/tx/0x5b937ef69fbd44cc51b8b50074d27cddb7985184da658218eaf6125c55f5ec70)) & `B` ([`0x0dfbb9a4...`](https://sepolia.basescan.org/tx/0x0dfbb9a44b7e5509ea32c56bd4371783d337e8fac606d6ee30912a95b9ff9790)).
- **Stage 3 (2-of-2 DKLs23 MPC `H` + `WorkflowVault` `0x42ee353a...9f90`):** Settled `10,000,000` TUSDC via MPC-signed `approveTimeLockExecutionWithMetaTx` ([`0xfd17806b...`](https://sepolia.basescan.org/tx/0xfd17806b8483c2b54f2cf267f91be2804b3b03cedf8f80fef2063d50d6fc9770)).
- **Adapter Sponsor Suite (`S01–S06`):** `pnpm --filter @gwc/bloxchain-adapter test` (6/6 passing against live Base Sepolia `createx-v1.1.0` catalog & `0xa27Ef255...AFCB`).
- **Status Note:** `WorkflowCallGate` (`chain.governedCall`) is verified locally in Foundry only and remains disabled (`implemented: false`) until deployed on Base Sepolia.
