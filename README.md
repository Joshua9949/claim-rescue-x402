# Claim Rescue x402 seller (Arc testnet)

Paid scan endpoint: `POST /rescue/scan` — $0.005 test USDC per scan via
Circle Gateway Nanopayments (x402) on Arc testnet (chain 5042002).
Read-only scan for unclaimed Merkl rewards + Polymarket redeemable
positions. Never asks users to connect a wallet or sign anything to claim;
claim links are official sites only.

- `GET /health` — free
- `GET /rescue/scan/schema` — free, request/response contract
- `POST /rescue/scan` — paid, body `{"addresses": ["0x..."]}` (1-10)

Unpaid requests return 402 with PAYMENT-REQUIRED terms. Malformed bodies
are rejected 400 before payment.

Run locally: `npm install && npm start` (PORT env, default 4021).
Env: `SELLER_WALLET_ADDRESS` (payout address).
