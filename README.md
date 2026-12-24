# TESLİM — Live Block-Hash QR Proof-of-Delivery on Monad

Proof-of-Delivery protocol for cargo / cash-on-delivery on **Monad Testnet (chain id 10143)**.

The buyer's screen signs every new Monad block hash with an ephemeral browser session key and shows it as a live
QR code. The courier scans it and submits `confirmDelivery` on-chain; the contract checks that the signed block is
real (`blockhash(B) == h`), recent (`block.number - B <= maxBlockWindow`, default 12 blocks ≈ 3.7 s) and signed by
the registered session key, then pays the courier in the same transaction. A screenshot forwarded over WhatsApp is
too old by the time it is used and is **rejected on-chain** with `ExpiredProof(blockDelta, maxWindow)`.

Built at Monad Blitz Kayseri v2 (Dec 19, 2026).

**Live demo: https://teslim-monad.vercel.app** — open it on two phones: one as **Alıcı · Canlı QR Ekranı** (buyer), one as **Kurye · Kamera QR Okuyucu** (courier). The interface is in Turkish.

## Deployed contract
- `TeslimProof`: [`0x6a8085e32bec718c0bc0639120d4a18aeb5addbc`](https://testnet.monadscan.com/address/0x6a8085e32bec718c0bc0639120d4a18aeb5addbc)
- Verified (Sourcify exact match): [MonadVision](https://testnet.monadvision.com/address/0x6a8085e32bec718c0bc0639120d4a18aeb5addbc)
- Source: [`contracts/src/TeslimProof.sol`](contracts/src/TeslimProof.sol)

## Measured on Monad Testnet ([spike](spike/SPIKE_RESULTS.md), [on-chain test](contracts/deployments/onchain-test.json))
- Block time ~305 ms · `eth_sendRawTransactionSync` send→receipt median ~386 ms
- Live scan: confirmed in ~290–400 ms with block delta 2 · 5 s-old screenshot: `ExpiredProof(19–54, 12)`
- `blockhash()` matches RPC hashes for the last 256 blocks; 13/13 real-tx checks passed

## Repo layout
| Path | What |
|---|---|
| `contracts/` | `TeslimProof.sol`, deploy / on-chain test / Sourcify + Etherscan verify scripts (viem + solc, no Foundry) |
| `web/` | Next.js 16 app: 2-phone live camera mode (buyer QR screen + courier scanner), API routes |
| `spike/` | Latency + blockhash-consistency spike and raw results |

## Run locally
```bash
cp .env.example .env          # set PRIVATE_KEY (funded Monad Testnet burner)
cd contracts && npm i
node --env-file=../.env scripts/deploy.mjs        # writes deployments/ + web/src/lib/teslim-deployment.json
node --env-file=../.env scripts/test-onchain.mjs  # expired proof reverts, live proof pays
node scripts/verify.mjs                           # Sourcify (MonadVision)
cd ../web && npm i && cp ../.env .env.local && npm run build && npm run start
```
Camera scanning needs HTTPS on phones (deploy, or `next dev --experimental-https`).

## Web architecture
- The buyer session key is generated and kept **only in the browser**; it signs each block (<2 ms, zero gas).
- The buyer screen polls the delivery status every ~1.2 s (`GET /api/delivery?id=`, cached per delivery on the
  server) and flips to a green confirmation with the payout summary as soon as the courier's scan lands on-chain.
- `GET /api/block`: latest block cached server-side for ~250 ms and never moving backwards, so a room full of
  voters makes one RPC call per block (the public RPC returns HTTP 429 at ~10 req/s).
- `POST /api/delivery`: real `createDelivery` (0.01 MON) via `eth_sendRawTransactionSync`.
- `POST /api/confirm`: real `confirmDelivery` with an explicit gas limit (Monad charges the full limit). Expired
  proofs are **not** filtered off-chain: they are sent and revert on-chain, and the decoded error + tx link are shown.

## Scope and limits
- To remove wallet friction, a server-side test wallet pays the deposit and relays the courier transaction, and is
  also registered as the courier (so the payout returns to it). The proof signature comes only from the
  browser-generated session key; the server never sees it.
- Limit: TESLİM stops forwarded screenshots / recordings. A live video-call relay of the QR that stays inside the
  block window is not stopped by this mechanism alone (it would need a proximity signal).

## License

[MIT](LICENSE)
