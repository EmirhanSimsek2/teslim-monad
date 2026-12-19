# TESLİM spike results — Monad Testnet (10143), 2026-12-19

Script: `spike.mjs` (viem 2.58 + solc 0.8.39). Raw data: `results.json`.
Spike contract: `0x7dc9c22f7f11da834099b3e510e6422a63d8c21c` (not verified; throwaway).

## Network
| Metric | Value |
|---|---|
| Block time (200 block headers / 5 s live sampling) | 305 ms / 315 ms |
| `latest` vs `safe` vs `finalized` | finalized trails latest by 2 blocks |
| RPC round trip (`eth_blockNumber`, from Kayseri) | ~96–120 ms median |
| Base fee | 100 gwei |
| Public RPC rate limit | HTTP 429 at ~10 req/s bursts (17 retries over the run) |

## Latency: send → receipt (5 real `check()` txs each)
| Method | min | median | max |
|---|---|---|---|
| `eth_sendRawTransactionSync` | 238 ms | 386 ms | 788 ms |
| `eth_sendRawTransaction` + 60 ms receipt polling | 370 ms | 419 ms | 463 ms |

End to end (fetch block → session-key sign → send → receipt): sync median 490 ms, polling median 530 ms.
Session-key signing: 1–3.5 ms. `eth_sendRawTransactionSync` is supported and needs one request instead of a polling loop.

## blockhash consistency (inside real transactions)
- 13 / 13 real txs passed `require(blockhash(b) == h)` + `ecrecover == sessionSigner`, with `h` from RPC `latest`
  or `finalized`. No mismatches.
- `eth_call` probes: `blockhash(latest-k)` equals the RPC hash for k = 1…256; it is zero for k = 0 (current block)
  and for k ≥ 257 (standard EVM 256-block limit ≈ 78 s).

## Block delta (exec block − signed block)
| Signed tag | min | median | max |
|---|---|---|---|
| `latest` (sync) | 1 | 1 | 3 |
| `latest` (polling) | 1 | 2 | 2 |
| `finalized` (sync) | 4 | 4 | 5 |

## Recommendation
- **`maxBlockWindow = 12`** (≈ 3.7 s). Budget: machine delta ≤ 3 + QR refresh lag 1–2 + camera decode and hand
  movement 1.5–2 s (5–7 blocks). A forwarded screenshot (≥ 5 s ≈ 16+ blocks) falls outside it.
  Keep it a per-delivery (or constructor) parameter so it can be retuned after the two-phone camera test.
- Buyer QR signs `latest` (2 blocks fresher than `finalized`; never mismatched). A mismatch would only revert
  the scan; the next block's QR works.
- Courier submits with `eth_sendRawTransactionSync`, falling back to 60 ms polling.
- Frontend must respect the RPC rate limit: one block request per ~300–400 ms per client (or a WebSocket
  `newHeads` subscription), no tight polling loops.
- Monad charges the gas **limit** (receipt `gasUsed` = limit = 90 000 here). Size the `confirmDelivery`
  gas limit from `estimateGas` + a small margin.
