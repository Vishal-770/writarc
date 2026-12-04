# Bloxchain Protocol PoC Report (Base Sepolia, Chain 84532)

- **Packages:** `@bloxchain/sdk@2.0.2`, `@bloxchain/contracts@2.0.0` (CreateX catalog `createx-v1.1.0`)
- **Official Factory (`BasicFactory`):** `0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8`
- **Official Implementation (`BasicAccount`):** `0xcD82b509a099B69e612eBC8c20bBe9f900b17402`
- **Deployed `BasicAccount` Clone:** `0x3C2154ceeBf1A7Ef26CD8984CcEE4ff5D5883d8B`
- **Deployed `TestVault`:** `0x9343711345e9bf811ee54383790159c8e305b7f5`

## Test Results

| Test | Status | Summary | Transactions |
| :--- | :--- | :--- | :--- |
| **T1** | **PASS** | Created `BasicAccount` via `BasicFactory.cloneBlox` (`timeLockPeriodSec = 86400`, `basicFactorySendGasLimit = 16777216`, `gasUsed = 16152485`). Read back `owner`, `broadcasters`, `recovery`, `timeLockPeriodSec` (`86400`), `initialized` (`true`), `protocolVersion` (`1.1.0`). | [cloneBlox](https://sepolia.basescan.org/tx/0x0d48d9dde60e7505059ed328a02aacbb6996d5281977c03ea35ef08ac8cfbd1e) |
| **T2** | **PASS** | Deployed `TestVault` (`perPaymentCap = 0.0001 ETH`, `totalRoutineCap = 0.0003 ETH`, funded with `0.001 ETH`), `onlyAccount` restricted to `0x3C2154ceeBf1A7Ef26CD8984CcEE4ff5D5883d8B`. | [deploy TestVault](https://sepolia.basescan.org/tx/0x4b441d9112cdab6a54affcb21582d0fa165939bf65210262085ef5b6af3d94d3) |
| **T3** | **PASS** | Registered `payRoutine(address,uint256)` (`0x47fc047f`, bitmap `72`) and `payReviewed(address,uint256)` (`0x84c171b8`, bitmap `439`), whitelisted `TestVault` for both, created separate `PROPOSER_ROLE` and `APPROVER_ROLE` + updated `BROADCASTER_ROLE`, and read schemas, whitelists, wallet roles, and active permissions back from chain. | [guardConfigBatch](https://sepolia.basescan.org/tx/0x312aef5973a668cf30dbaa502d265c7df6389271c6d0ccd36c95d2eef792bade), [roleConfigBatch](https://sepolia.basescan.org/tx/0xfa640bf52609e713a9feac5233f9a002ebbb34aeabfd7b0990056e7016073c59) |
| **T4** | **PASS** | Routine payment: `proposer` signed `payRoutine` (`0.00005 ETH` to `recovery`), `broadcaster` submitted `requestAndApproveExecution`. Inner status `COMPLETED` (`txId = 3`), `recovery` balance increased by `0.00005 ETH`. | [requestAndApproveExecution](https://sepolia.basescan.org/tx/0x72f9251f7f2b5b98519a1e28dd20941377d6426ecfb4b1aa714b86f7ee3064a2) |
| **T5** | **PASS** | Reviewed payment: `proposer` requested `payReviewed` (`0.0002 ETH` to `recovery`, `txId = 4`), verified `PENDING`; `approver` signed `approveTimeLockExecutionWithMetaTx`; `broadcaster` submitted. Inner status `COMPLETED`, `recovery` balance increased by `0.0002 ETH`. | [executeWithTimeLock](https://sepolia.basescan.org/tx/0xcca576c513c4739e61d2fa9fb3d242c73029f27f1751b6a50011783c1603a345), [approveTimeLockExecutionWithMetaTx](https://sepolia.basescan.org/tx/0x827e9ee1f7f707a55d8cbcaacd7bd32cb9338eb225afe46a70fcbbe827ca5e02) |
| **T6** | **PASS** | All 7 attack vectors failed as required, including a mined reverted transaction (`0x122db4a0...`) and an inner `FAILED` execution (`0x793a0181...`). See exact error details below. | [T6 request](https://sepolia.basescan.org/tx/0x410224d7c8dfead80b5faba76def432dbd91c4dbdfdfbfedcf156484400637ad), [T6 over-cap inner fail](https://sepolia.basescan.org/tx/0x793a01812f4886285c530fdb0e3c3bf0a9f1d317b66e1ac69c7eef119b4f2577), [T6 mined revert](https://sepolia.basescan.org/tx/0x122db4a01790e4a405901edd316af67b2910280f15ee516da921e8deabecdc66) |
| **T7** | **PASS** | Created extra delayed request `txId = 7` (`releaseTime = 1796476512`, kept `PENDING` for 24h check); verified early `approveTimeLockExecution(7)` failed with `BeforeReleaseTime(1796476512, 1796390113)`; created `txId = 8` and cancelled via `cancelTimeLockExecutionWithMetaTx` (inner `CANCELLED`, status `CANCELLED`). | [request txId=7](https://sepolia.basescan.org/tx/0x7989e3c6477a9db015b30c05b1319770f4f04737457e1ae555dee8b7e7c99520), [request txId=8](https://sepolia.basescan.org/tx/0xc6b4a8ba89694362ce50a5acae4c3e78a9df2d619dc6da9da9df166cc0bc8ae2), [cancel txId=8](https://sepolia.basescan.org/tx/0xb871045b8c74dccaa4877e583bb94c6ba79a8d4fd98811da6cff6f6f667202e9) |

## T6 Attack Details & Exact Error Text

1. **Proposer approves alone:** Failed with `SignerNotAuthorized: SignerNotAuthorized(0xbFDd1e6923b58789003A01c458e9D3ce11Bf97c2)`
2. **Proposer uses routine path for `payReviewed`:** Failed with `NoPermission: NoPermission(0x6E2eA6E341A0734B3547C909BBD840203e2B3DB1)`
3. **Routine payment over cap (`0.00015 ETH` > `0.0001 ETH`):** Outer tx [0x793a0181...](https://sepolia.basescan.org/tx/0x793a01812f4886285c530fdb0e3c3bf0a9f1d317b66e1ac69c7eef119b4f2577) mined; inner outcome `FAILED` with `ExceedsPerPaymentCap`; `recovery` balance unchanged.
4. **Broadcaster submits without a valid signature (MINED reverted tx):** Broadcast with invalid signature `0x11...11` (`gas: 400000`); tx [0x122db4a0...](https://sepolia.basescan.org/tx/0x122db4a01790e4a405901edd316af67b2910280f15ee516da921e8deabecdc66) mined with `receipt.status === 'reverted'` (on-chain `InvalidVValue(17)` / `0x8da8a15b`).
5. **Direct call to the vault:** Failed with `The contract function "payRoutine" reverted.` (`OnlyAccount`).
6. **Changed amount after signing:** Failed with `InvalidSignature: InvalidSignature(0xa80832bd77f201f8e16d8cad4c37d2fcbfaab241b71c688bfb768d15516879bc7654b59fee4aae1b5d604c9983ac02eff0f8b420c83993c7ef40739bac9fa2a51b)`
7. **Replay of T4 signed meta-tx:** Failed with `InvalidNonce: InvalidNonce(0, 2)`

GO — All tests T1–T6 (plus T7) passed on Base Sepolia with verified on-chain receipts, inner execution statuses, and balance deltas.
