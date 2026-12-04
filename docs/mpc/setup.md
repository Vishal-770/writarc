# Stage 3 MPC Local Setup

## Running Two Independent Participant Processes
Build the participant package:
```bash
pnpm --filter @gwc/mpc-participant build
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

## Running Tests & Base Sepolia Proof
```bash
# Standalone two-process DKG, signing & adversarial Vitest suite
pnpm --filter @gwc/mpc-participant test

# Full Stage 3 MPC workflow on Base Sepolia
pnpm stage3:e2e
```
