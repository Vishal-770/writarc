# Stage 3 MPC Architecture (2-of-2 Threshold ECDSA via DKLs23)

- **Library:** `@silencelaboratories/dkls-wasm-ll-node@1.2.0` (license: `SLL`, Silence Laboratories DKLs23 WASM bindings for Node.js)
- **Threshold Model:** Genuine 2-of-2 DKLs23 (`KeygenSession(2, 2, partyId)` and `SignSession`). The complete private key is never constructed or held in one place.
- **Role Separation:**
  - `M` (`intentAddress`): 2-of-2 threshold-controlled Ethereum address derived from the uncompressed secp256k1 joint public key. Signs EIP-712 `Intent` messages for `WorkflowVault`.
  - `P_native` (`nativeAddress`): Separate standard EOA that authenticates with the API and submits `executeWithTimeLock` on Bloxchain `BasicAccount`. `P_native` cannot sign `Intent` on behalf of `M`.
  - `R` (`Risk Reviewer`) and `H` (`Human Approver`): Unchanged independent signers.
- **Share Storage & Transport:**
  - Each participant (`party-0`, `party-1`) runs in its own OS process with its own encrypted keyshare store (`AES-256-GCM` + `scryptSync` per-party passphrase and AAD `${partyId}:${keyId}`).
  - No key shares or round secrets are stored in PostgreSQL or the NestJS coordinator.
  - Round messages are authenticated with per-participant HMAC-SHA256 (`x-mpc-hmac`).
- **Trust Assumption (Local Development):** Running both participants as separate local processes on one PC demonstrates threshold protocol functionality and process isolation, **not** protection against full-host root compromise (use two separate machines for independent compromise resistance).
