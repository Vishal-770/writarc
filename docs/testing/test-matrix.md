# Writarc V3 Testing Matrix

## 1. Consistent Root-Level Commands

- `PATH="$HOME/.foundry/bin:$PATH" pnpm test:contracts` — Foundry Solidity unit, fuzz & invariant tests
- `pnpm test:compiler` — Vitest V1 + V3 deterministic compiler tests
- `pnpm test:runtime` — Vitest V3 node handler tests
- `pnpm test:mpc` — Vitest 2-of-2 DKLs23 multi-process MPC tests (dynamic ports)
- `pnpm test:api:security` — NestJS + PostgreSQL `governance_test` security & isolation tests
- `pnpm test:api:v3` — NestJS + PostgreSQL `governance_test` V3 unified runtime, protected bridge, error-port, and wallet tests
- `pnpm typecheck` — Full TypeScript check across `@writarc/policy-ir`, `@writarc/compiler`, `@writarc/runtime`, `@writarc/agent-connector`, `@writarc/api`, `@writarc/web`
- `pnpm --filter @writarc/web build` — Next.js production build (19 routes)

## 2. Executed Test Evidence

| Suite | File / Scope | Result | Evidence |
|---|---|---|---|
| **Contracts** | `contracts/test/PolicyHash.t.sol` (1), `Settlement.t.sol` (8), `GuardedProbe.t.sol` (5), `WorkflowCallGate.t.sol` (4), `Invariant.t.sol` (1, 256 fuzz runs) | **19/19 PASS** | `forge test --root contracts` |
| **Compiler** | `packages/compiler/test/compiler.test.ts` (7), `v3-compiler.test.ts` (6 — incl. dynamic Switch ports, error-port, transitive `AMBIGUOUS_MERGE_WAIT_ALL`, `FINANCIAL_V1` lowering parity) | **13/13 PASS** | `pnpm test:compiler` |
| **Runtime Handlers** | `packages/runtime/test/v3-handlers.test.ts` (3) | **3/3 PASS** | `pnpm test:runtime` |
| **MPC Participant** | `packages/mpc-participant/test/standalone-mpc.test.ts` (4 — 2-process DKG, EIP-712 signing, single-share/digest/replay/expiry rejection) | **4/4 PASS** | `pnpm test:mpc` |
| **API Security (Phase 1)** | `apps/api/test/phase1-security.test.ts` (EIP-712 pairing prove, wrong signer, replay, concurrent redeem, deployment invoke proof, cross-workspace `/signers/:id` & `/agents/:id`, connector `EVALUATE_RISK` auto-approve block) | **PASS** | `PHASE_1_SECURITY_TESTS_PASS` |
| **V3 Unified Integration** | `apps/api/test/v3-unified-integration.test.ts` (WalletLink challenge/verify/disable/cross-workspace, `/signers`, workflow export/clone/archive, `test-node` preview, live V3 run `COMPLETED`, run cancel) | **PASS** | `V3_UNIFIED_INTEGRATION_TESTS_PASS` |
| **V3 Protected Bridge & Error Port** | `apps/api/test/v3-protected-bridge.test.ts` (`trigger.manual -> agent.propose -> chain.protectedPayment -> data.output` in `TEST` mode, `http.read` `onError: 'error-port'` routing) | **PASS** | `V3_PROTECTED_BRIDGE_AND_ERROR_PORT_PASS` |
| **Web Build** | `apps/web` (`tsc --noEmit` + `next build`, 19 routes incl. `/wallets`, `/runs`, `/deployments`, `/connections`, `/studio/[id]`) | **PASS** | Exit code 0 |
