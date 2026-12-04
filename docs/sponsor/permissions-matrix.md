# Stage 0 Native Permissions Matrix (`0xa27Ef255c5E9b50F8a9eE0b24580a8A90983AFCB`)

Verified on Base Sepolia (`84532`) at block `67366535`.

## Target: `GuardedProbe` (`0x2ae49560779ba72e238f5d898e9cdce3a8cecb5f`)

| Function | Selector | Operation Type | Schema Supported Actions | Bitmap | Whitelisted Target |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `record(bytes32)` | `0xb5c645bd` | `keccak256("PROBE_RECORD")` | `EXECUTE_TIME_DELAY_REQUEST` (0), `SIGN_META_APPROVE` (4), `EXECUTE_META_APPROVE` (7) | `145` | `0x2ae49560779ba72e238f5d898e9cdce3a8cecb5f` |
| `reject()` | `0x633d2919` | `keccak256("PROBE_REJECT")` | `EXECUTE_TIME_DELAY_REQUEST` (0), `SIGN_META_APPROVE` (4), `EXECUTE_META_APPROVE` (7) | `145` | `0x2ae49560779ba72e238f5d898e9cdce3a8cecb5f` |
| `adminAction()` | `0x16419c53` | `keccak256("PROBE_ADMIN")` | `SIGN_META_REQUEST_AND_APPROVE` (3), `EXECUTE_META_REQUEST_AND_APPROVE` (6) | `72` | `0x2ae49560779ba72e238f5d898e9cdce3a8cecb5f` |

## Actor Role Separation

| Actor | Address | Native Role(s) | Granted Selectors & Actions | Denied / Verified Rejected Paths |
| :--- | :--- | :--- | :--- | :--- |
| **O (Owner)** | `0xe84AC0843dE8799198dB599099688f2c6154c1D2` | `OWNER_ROLE` | Built-in owner config/admin + `adminAction()` (`SIGN_META_REQUEST_AND_APPROVE`) | Cannot sign `record(bytes32)` meta-approval (`SignerNotAuthorized`) |
| **P (Proposer)** | `0xbFDd1e6923b58789003A01c458e9D3ce11Bf97c2` | `PROPOSER_ROLE` | `record`, `reject`, `executeWithTimeLock` (`EXECUTE_TIME_DELAY_REQUEST`) | Cannot approve own request (`SignerNotAuthorized`), cannot fast-path (`NoPermission`), cannot broadcast (`NoPermission`), cannot call `adminAction` (`SignerNotAuthorized`) |
| **H (Approver)** | `0xB7B9df4c89357dA37f9E55f0AC819A733bfE2a1b` | `APPROVER_ROLE` | `record`, `reject`, `approveTimeLockExecutionWithMetaTx` (`SIGN_META_APPROVE`) | Cannot request or broadcast |
| **B (Broadcaster)** | `0x6E2eA6E341A0734B3547C909BBD840203e2B3DB1` | `BROADCASTER_ROLE` | Built-in broadcaster relay + `record`/`reject` (`EXECUTE_META_APPROVE`) + `adminAction` (`EXECUTE_META_REQUEST_AND_APPROVE`) | Cannot sign approval (`SignerNotAuthorized`) |
| **X (Recovery)** | `0x4b79Abd702f3e0940400E534C49f61Ef1449d986` | `RECOVERY_ROLE` | Protected recovery only | No operational permissions |
