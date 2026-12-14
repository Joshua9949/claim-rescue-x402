# Claim Rescue — x402 Rescue Scan

Find money people forgot to claim. AI agents pay **$0.005 USDC per scan** via x402 / Circle Gateway Nanopayments on Arc.

**Live (Arc testnet):** https://claim-rescue-x402-production.up.railway.app

## What it does
`POST /rescue/scan` with `{"addresses": ["0x..."]}` (1–10 EVM addresses) scans public sources for unclaimed funds and returns finds with official claim links only: Merkl protocol rewards + Polymarket redeemable positions.

Read-only by design: no wallet connection, no signing, no custody. Headline total counts only verified, priced finds above $0.01 — dust, unpriced and unverified tokens (including fake tokens squatting real symbols) are listed separately as not counted.

## Try it
```bash
curl https://claim-rescue-x402-production.up.railway.app/health
curl https://claim-rescue-x402-production.up.railway.app/rescue/scan/schema
curl -i -X POST https://claim-rescue-x402-production.up.railway.app/rescue/scan -H 'content-type: application/json' -d '{"addresses":["0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045"]}'
# → 402 Payment Required; pay $0.005 USDC via Gateway → 200
```
Malformed/zero addresses rejected `400` before payment.

## Arc
- Human app built in Arc Studio (testnet); RescueReceipt registry [`0x17dd422e2d9119490d51080377dfbe064c2b5bfa`](https://explorer.testnet.arc.io/address/0x17dd422e2d9119490d51080377dfbe064c2b5bfa) (source verified exact match) records hash + count + timestamp per scan, non-custodial.
- Seller: Arc Testnet `eip155:5042002`, facilitator `gateway-api-testnet.circle.com`. Mainnet next.

## Run locally
```bash
npm install
SELLER_WALLET_ADDRESS=0xYourPayoutAddress npm start
```

## Security / limits
No keys handled, no user funds held. 1–10 addresses/call, 10s timeouts, concurrency cap, partial failures return 200 with named errors. EVM only; Merkl + Polymarket coverage. Not audited.

Built by Joshua with Muse.
