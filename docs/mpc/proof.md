# Stage 3 MPC Verification & Base Sepolia Proof

## 1. Standalone Two-Process DKLs23 Tests (`pnpm --filter @writarc/mpc-participant test`)
- **M1/M3 (`PASS`):** Two independent Node.js child processes (`party-0`, `party-1`) ran 2-of-2 DKLs23 DKG, persisted distinct AES-256-GCM encrypted shares, derived identical threshold Ethereum address `M`, and jointly signed an EIP-712 `Intent` digest whose `recoverTypedDataAddress` matched `M`.
- **M2/M4 (`PASS`):**
  - Single-share / offline peer aborted without producing a signature.
  - Modified digest (`DIGEST_MISMATCH`) rejected.
  - Unauthorized HMAC (`401`) rejected.
  - Duplicate / replayed session start (`400`) rejected.

## 2. Base Sepolia Threshold-Signed Settlement (`pnpm stage3:e2e`)
- **Threshold Address (`M`):** `0xAF42bB03e92885D34C044C1864396998e5B7b4D3`
- **Native Requester (`P_native`):** `0xbFDd1e6923b58789003A01c458e9D3ce11Bf97c2`
- **BasicAccount:** `0x5680e7CbC907671d80461b6d804f0429EEA155fA`
- **MPC WorkflowVault (`signerScheme = 1`):** `0x42ee353a60a47559675458bcf5920df00c489f90` ([0x87beefa4...](https://sepolia.basescan.org/tx/0x87beefa4218269e995777ad4e3eba03748fce4c77c7ab1b60a023685a03b8dfe))
- **MPC-Signed Settlement Tx:** [0xfd17806b8483c2b54f2cf267f91be2804b3b03cedf8f80fef2063d50d6fc9770](https://sepolia.basescan.org/tx/0xfd17806b8483c2b54f2cf267f91be2804b3b03cedf8f80fef2063d50d6fc9770) (`10,000,000` TUSDC transferred to recipient `0x3333...3333`)
