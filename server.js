// Claim Rescue x402 seller — POST /rescue/scan, $0.005 USDC/scan.
// TESTNET ONLY: Arc testnet (eip155:5042002) via Circle Gateway testnet API.
// Config verified 2026-12-14 from @circle-fin/x402-batching v4.0.0 types
// (dist/server/index.d.ts GatewayMiddlewareConfig) + Circle seller quickstart
// (developers.circle.com/gateway-nanopayments/quickstarts/seller).
import express from "express";
import { createGatewayMiddleware } from "@circle-fin/x402-batching/server";
import { validateBody, scanAddresses } from "./scan.js";

const PORT = process.env.PORT || 4021;
const SELLER = process.env.SELLER_WALLET_ADDRESS || "0x64359a9dE7d4836BBAD0FB9EB0A21231d70DD741";
if (!/^0x[0-9a-fA-F]{40}$/.test(SELLER)) { console.error("SELLER_WALLET_ADDRESS invalid"); process.exit(1); }

const gateway = createGatewayMiddleware({
  sellerAddress: SELLER,
  networks: ["eip155:5042002"], // Arc Testnet only
  facilitatorUrl: "https://gateway-api-testnet.circle.com",
  description: "Claim Rescue scan: unclaimed Merkl rewards + redeemable Polymarket winnings for EVM addresses. Read-only, official claim links only.",
});

// Payment lifecycle logging for reconciliation/debugging. Never log signatures.
const logCtx = (event, ctx) => console.log(event, JSON.stringify({
  requirements: ctx.requirements ?? null,
  result: ctx.result ?? null,
  error: ctx.error ? String(ctx.error.message ?? ctx.error) : null,
  errorCause: ctx.error?.cause ? String(ctx.error.cause.code ?? ctx.error.cause.message ?? ctx.error.cause) : null,
  payer: ctx.paymentPayload?.payload?.authorization?.from ?? null,
  nonce: ctx.paymentPayload?.payload?.authorization?.nonce ?? null,
}));
gateway
  .onAfterVerify(ctx => logCtx("payment verified", ctx))
  .onVerifyFailure(ctx => logCtx("payment verify FAILED", ctx))
  .onAfterSettle(ctx => logCtx("payment settled", ctx))
  .onSettleFailure(ctx => logCtx("payment settle FAILED", ctx));

const app = express();
app.use(express.json({ limit: "16kb" }));

app.get("/health", (_req, res) => res.json({ ok: true, service: "claim-rescue-x402", network: "eip155:5042002", price: "$0.005" }));

app.get("/rescue/scan/schema", (_req, res) => res.json({
  method: "POST", path: "/rescue/scan", price: "$0.005 USDC", network: "Arc Testnet (eip155:5042002)",
  payment: "x402 via Circle Gateway Nanopayments; unpaid request returns 402 with PAYMENT-REQUIRED header",
  request: { addresses: ["0x... (1-10 EVM addresses; Solana-format reported unscanned; zero address rejected)"] },
  response: { finds: "array of finds (source, chain, amount, usd|null, counted, verdict now|wait, official claimUrl)", totalCountedUsd: "sum of counted finds only (verified priced > $0.01)", errors: "named partial source failures", solana: [], invalid: [], evmCount: 1, scannedAt: "ISO timestamp" },
}));

// Pre-payment validation: malformed bodies get 400 before any payment settles.
function validate(req, res, next) {
  const v = validateBody(req.body);
  if (v.error) return res.status(400).json({ error: v.error });
  req.scanAddresses = v.addresses;
  next();
}

app.post("/rescue/scan", validate, gateway.require("$0.005"), async (req, res) => {
  try {
    const result = await scanAddresses(req.scanAddresses);
    if (req.payment) console.log("paid scan", JSON.stringify({ payer: req.payment.payer ?? null, network: req.payment.network ?? null, amount: req.payment.amount ?? null }));
    res.json(result);
  } catch (e) {
    console.error("scan failed", e);
    res.status(500).json({ error: "Scan failed unexpectedly. Payment accepted by Gateway; retry may be charged again — contact seller with payment nonce." });
  }
});

app.use((err, _req, res, _next) => {
  if (err?.type === "entity.parse.failed") return res.status(400).json({ error: "Malformed JSON body." });
  res.status(500).json({ error: "Internal error." });
});

if (!process.env.VERCEL) app.listen(PORT, () => console.log(`claim-rescue x402 seller on :${PORT} seller=${SELLER} network=eip155:5042002 price=$0.005`));

export default app;
