# TESLİM — Live Block-Hash QR Proof-of-Delivery on Monad

Proof-of-Delivery protocol for cargo / cash-on-delivery on Monad Testnet (chain id `10143`).

The buyer's screen signs every new Monad block hash into a live QR code. The courier scans it and submits
`confirmDelivery` on-chain; the contract checks the block hash, the buyer's session signature and a short
block window, then releases payment. A stale screenshot (e.g. forwarded over WhatsApp) falls outside the
window and is rejected on-chain with `ExpiredProof`.

Built at Monad Blitz Kayseri v2 (Dec 19, 2026). Work in progress.
