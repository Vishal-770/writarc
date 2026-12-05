# Bloxchain Official & Application Deployments (Base Sepolia `84532`)

## 1. Official Bloxchain Protocol Catalog (`createx-v1.1.0`)

Resolved dynamically via `@bloxchain/contracts/official-deployed-addresses.json` and verified via `publicClient.getCode` in `packages/bloxchain-adapter/src/catalog.ts`:

| Contract | Base Sepolia Address | Verification |
| :--- | :--- | :--- |
| `BasicFactory` | `0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8` | Verified via `resolveDeployment` (`S01`) |
| `BasicAccount` (Template) | `0xcD82b509a099B69e612eBC8c20bBe9f900b17402` | `protocolVersion() = "1.1.0"` |
| `GuardControllerDefinitions` | `0xC3978841885f8C6f7B408B7264C63842d66D0b2C` | Verified via `resolveDeployment` (`S01`) |
| `RuntimeRBACDefinitions` | `0xeBF95EA80E5A5576f49b1458bAbbe5694E01C895` | Verified via `resolveDeployment` (`S01`) |
| `SecureOwnableDefinitions` | `0x45Daf8A1ad56F9D6095Df38E562DDDcDBc2652e7` | Verified via `resolveDeployment` (`S01`) |

## 2. Verified Writarc Proof Deployments on Base Sepolia (`84532`)

| Stage | Artifact | Address | Proof Tx |
| :--- | :--- | :--- | :--- |
| **Stage 0 (Probe)** | `BasicAccount` | `0xa27Ef255c5E9b50F8a9eE0b24580a8A90983AFCB` | [`0x8b30efc8...`](https://sepolia.basescan.org/tx/0x8b30efc8b36347c8513d331c0f44d8e86e068d78c553b8706d4cb68da8e67ad5) |
| **Stage 0 (Probe)** | `GuardedProbe` | `0x2ae49560779ba72e238f5d898e9cdce3a8cecb5f` | [`0x93cb268a...`](https://sepolia.basescan.org/tx/0x93cb268aa45b574f1d514fc4275322880ff8638857193c35e305dee9f4325176) |
| **Stage 1 (Vault)** | `BasicAccount` | `0x5680e7CbC907671d80461b6d804f0429EEA155fA` | [`0xad952451...`](https://sepolia.basescan.org/tx/0xad952451ec584c54348f639db48addc0babba0521dc9c6559f3eb4b48ce77623) |
| **Stage 1 (Vault)** | `TestToken` (`TUSDC`) | `0x693e2b15488998243ad64255cba0e1f58bd7786c` | [`0x29bccbd4...`](https://sepolia.basescan.org/tx/0x29bccbd4cde1d07e6cb5ca80cd394c94fedb0355ae248750a2961ba5151bd0b5) |
| **Stage 2 (App)** | `WorkflowVault` (EOA `H`) | `0x1adf1fb094b85f686a71b1c15f9d12902e9918c3` | [`0x854c8e5d...`](https://sepolia.basescan.org/tx/0x854c8e5d763370b5fe210ebaa9351c6e429c6ff2d4796bc8adcfbde3abdf5955) |
| **Stage 3 (MPC)** | `WorkflowVault` (`signerScheme = 1`) | `0x42ee353a60a47559675458bcf5920df00c489f90` | [`0x87beefa4...`](https://sepolia.basescan.org/tx/0x87beefa4218269e995777ad4e3eba03748fce4c77c7ab1b60a023685a03b8dfe) |
| **Not Deployed** | `WorkflowCallGate` | Local Foundry only (`chain.governedCall` disabled) | N/A |
