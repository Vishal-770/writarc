# Stage 3 MPC Local Setup

## Running Two Independent Participant Processes
Build the participant package:
```bash
pnpm --filter @writarc/mpc-participant build
```

Start Participant 0 (agent operator share) and Participant 1 (independent co-signer share) in separate terminals:
```bash
# Terminal 1 (Party 0)
MPC_SHARE_SECRET=<party0-passphrase> MPC_HMAC_SECRET=<hmac0> \
  node packages/mpc-participant/dist/cli.js serve --party 0 --port 4100 --storage ~/.config/governed-workflows/mpc/party-0

# Terminal 2 (Party 1)
MPC_SHARE_SECRET=<party1-passphrase> MPC_HMAC_SECRET=<hmac1> \
  node packages/mpc-participant/dist/cli.js serve --party 1 --port 4101 --storage ~/.config/governed-workflows/mpc/party-1
```

Create a key ceremony from the agent's threshold signer tab and copy the ceremony ID. Set `MPC_HMAC_SECRET_0` and `MPC_HMAC_SECRET_1` in the coordinator terminal to match the two participant services. Run key generation using their actual listen ports.

```bash
node packages/mpc-participant/dist/cli.js keygen \
  --ceremony '<CEREMONY_ID>' \
  --peer0 http://127.0.0.1:4100 --peer1 http://127.0.0.1:4101
```

Record the public threshold address and public key fingerprint in the agent's signer tab, then confirm the address for that agent.

## Running Tests & Base Sepolia Proof
```bash
# Standalone two-process DKG, signing & adversarial Vitest suite
pnpm --filter @writarc/mpc-participant test

# Full Stage 3 MPC workflow on Base Sepolia
pnpm stage3:e2e
```
