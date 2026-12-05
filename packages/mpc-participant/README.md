# @writarc/mpc-participant

Independent 2-of-2 DKLs23 threshold ECDSA participant server and coordinator CLI (`writarc-mpc`) for Writarc.

> [!IMPORTANT]
> This package depends on `@silencelaboratories/dkls-wasm-ll-node@1.2.0`, which is licensed under the **Silence Laboratories Non-Commercial Use License Agreement (`SLL`)**. Commercial deployments require a Commercial Use License from Silence Laboratories (`info@silencelaboratories.com`). See `NOTICE` for details.

## Usage

```bash
# Start Party 0 and Party 1 independently
MPC_SHARE_SECRET="<secret-0>" MPC_HMAC_SECRET="<hmac-0>" writarc-mpc serve --party 0 --port 4210
MPC_SHARE_SECRET="<secret-1>" MPC_HMAC_SECRET="<hmac-1>" writarc-mpc serve --party 1 --port 4211

# Run DKG and sign ceremony challenge
writarc-mpc keygen --ceremony <ceremonyId> --peer0 http://127.0.0.1:4210 --peer1 http://127.0.0.1:4211
writarc-mpc sign-challenge --ceremony <ceremonyId> --profile <profileId> --address <0x...>
```
