# Stage 1 WorkflowVault Tests & Base Sepolia Proof

## Foundry Unit & Fuzz Suite (`pnpm test:contracts`)
- **Total:** 15 passed, 0 failed (`PolicyHashTest`: 1, `GuardedProbeTest`: 5, `SettlementTest`: 8, `InvariantTest`: 1 with 256 fuzz runs).

## Base Sepolia Live Execution (`pnpm stage1:e2e --execute`)
- **`BasicAccount`:** `0x5680e7CbC907671d80461b6d804f0429EEA155fA` ([0xad952451...](https://sepolia.basescan.org/tx/0xad952451ec584c54348f639db48addc0babba0521dc9c6559f3eb4b48ce77623))
- **`TestToken` (`TUSDC`, 6 decimals):** `0x693e2b15488998243ad64255cba0e1f58bd7786c` ([0x29bccbd4...](https://sepolia.basescan.org/tx/0x29bccbd4cde1d07e6cb5ca80cd394c94fedb0355ae248750a2961ba5151bd0b5))
- **Native Config:** `guardConfigBatch` ([0xfb050edb...](https://sepolia.basescan.org/tx/0xfb050edb1e5a3af5a3452b80c8f68acbc6c67022e62890a7f106a876c10c9753)), `roleConfigBatch` ([0xc6bcf810...](https://sepolia.basescan.org/tx/0xc6bcf8103da693a19893fa6237a54e27c6dd0f568d951acf697e59bc6f251f93))
- **Sequential Vault (`0x254efa1ad8ab91aced5e18320b7641f63a16f44f`):**
  - `B` before `A` (with valid `P/R/H` + native `H` approval): inner `FAILED` (`MissingDependency`) ([0x1da85edb...](https://sepolia.basescan.org/tx/0x1da85edbb07c53c4485996d9357ee625066774870b2abb381fa759519cae5673))
  - `A` settles (`20,000,000` TUSDC): `COMPLETED` ([0x53200671...](https://sepolia.basescan.org/tx/0x532006718e004fa5771b27c444ac6ef2d8a97402865813da25ca6f1e65031679))
  - `B` settles (`50,000,000` TUSDC): `COMPLETED` ([0x83f1836b...](https://sepolia.basescan.org/tx/0x83f1836b0766498e2341a3a93d097747ca74a55fcee934b82c990134fb86d347))
- **Independent Vault (`0xda1f6d801ebd51fe1a9b0c42282cb037cfdc6c8a`):**
  - `B` first (`50,000,000` TUSDC): `COMPLETED` ([0x9ccfadae...](https://sepolia.basescan.org/tx/0x9ccfadae74ce9500d8a7a529f6aa186ccc8962ac5913a135f6286ed89ff76987))
  - `O` governed `revoke()` ([0x91dace54...](https://sepolia.basescan.org/tx/0x91dace54b1075ae45fa77d76066b225e48331305beb011229fcc8abe861c0789)) + `refund()` ([0x18a5035f...](https://sepolia.basescan.org/tx/0x18a5035fa7182839138943ca5d358dba425f87cb13f69c24ac43763712ef8444)) returned `20,000,000` TUSDC to `BasicAccount`.
