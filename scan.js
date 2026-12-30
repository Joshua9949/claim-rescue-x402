// Rescue Scan logic ported from Relay Bridge actions.ts (see ../../scan/PORTING.md).
// Additions for the paid endpoint: zero-address rejection, honest counted
// total (only verified priced finds > $0.01; fake symbol-squatting tokens
// excluded), concurrency cap, per-request timeout.

export const ZERO = "0x0000000000000000000000000000000000000000";
const SCAN_CHAINS = [
  { id: 1, name: "Ethereum" }, { id: 8453, name: "Base" }, { id: 42161, name: "Arbitrum" },
  { id: 10, name: "Optimism" }, { id: 137, name: "Polygon" }, { id: 56, name: "BNB Chain" },
  { id: 43114, name: "Avalanche" }, { id: 59144, name: "Linea" },
  { id: 534352, name: "Scroll" },
];
const CHAIN_NAME = Object.fromEntries(SCAN_CHAINS.map((c) => [c.id, c.name]));
const shortAddr = (a) => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

function fmtUsdNum(v) {
  if (v >= 1000) return `$${v.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`;
  if (v >= 0.01) return `$${v.toFixed(2)}`;
  if (v > 0) return `$${v.toFixed(4)}`;
  return "$0.00";
}
function fmtAmt(x) {
  if (!Number.isFinite(x)) return "—";
  if (x === 0) return "0";
  if (x >= 1000) return x.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (x >= 1) return x.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  return x.toPrecision(4);
}
function fromBaseUnits(raw, decimals) {
  if (!/^\d+$/.test(raw)) return raw;
  const padded = raw.padStart(decimals + 1, "0");
  const whole = padded.slice(0, padded.length - decimals) || "0";
  const frac = decimals > 0 ? padded.slice(padded.length - decimals).replace(/0+$/, "") : "";
  return frac ? `${whole}.${frac}` : whole;
}

// Fake tokens squat major symbols and inherit real prices (Studio lesson:
// 25,000 "WBTC" on Polygon inflated a total to $5,018). Implausible amounts
// of major symbols are treated as unverified: listed, never counted.
const MAJOR_CAPS = { WBTC: 10, BTC: 10, ETH: 1000, WETH: 1000, USDC: 1e6, USDT: 1e6, DAI: 1e6, WLFI: 1e6 };
function suspiciousMajor(symbol, human) {
  if (!symbol) return false;
  const cap = MAJOR_CAPS[symbol.toUpperCase()];
  return cap !== undefined && human > cap;
}

function collectRewards(node, out) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) { for (const n of node) collectRewards(n, out); return; }
  if (node.token && (node.amount !== undefined || node.unclaimed !== undefined)) out.push(node);
  for (const k of Object.keys(node)) { if (k !== "token") collectRewards(node[k], out); }
}
function rawDiff(amount, claimed) {
  try {
    const a = BigInt(String(amount)); const c = BigInt(String(claimed ?? "0"));
    return a > c ? a - c : 0n;
  } catch {
    const an = parseFloat(String(amount)); const cn = parseFloat(String(claimed ?? 0));
    return Number.isFinite(an) && an > cn ? an - cn : 0;
  }
}

function parseMerkl(data, chainId, address) {
  const raw = []; collectRewards(data, raw);
  const finds = []; const seen = new Set();
  for (const r of raw) {
    const token = r.token ?? {};
    const diff = rawDiff(r.amount, r.claimed);
    if (diff === 0 || diff === 0n) continue;
    // Absurd decimals (malformed/fake upstream token) must not reach
        // fromBaseUnits/Number: decimals=5e6 made a multi-MB string whose
        // Number() parse hung >20s in local audit 2026-12-30.
        const decimalsOk = Number.isInteger(token.decimals) && token.decimals >= 0 && token.decimals <= 36;
        const decimals = decimalsOk ? token.decimals : 18;
    let human, amountPlain;
    if (typeof diff === "bigint") { amountPlain = fromBaseUnits(diff.toString(), decimals); human = Number(amountPlain); }
    else { human = diff / Math.pow(10, decimals); amountPlain = String(human); }
    if (!(human > 0)) continue;
    const symbol = token.symbol ? String(token.symbol) : null;
    // Non-finite human (e.g. 10^400 base units) is unverified, never priced:
        // Infinity usd previously made totalCountedUsd Infinity -> JSON null.
        const suspicious = suspiciousMajor(symbol, human) || !decimalsOk || !Number.isFinite(human);
    const price = typeof token.price === "number" && token.price > 0 ? token.price : null;
    const usdRaw = !suspicious && price != null ? human * price : null;
        const usd = usdRaw != null && Number.isFinite(usdRaw) ? usdRaw : null;
    const key = `${String(token.address ?? token.symbol ?? "?")}|${human}`;
    if (seen.has(key)) continue; seen.add(key);
    finds.push({
      source: "Merkl", kind: "Protocol reward",
      title: symbol ? `${symbol} reward` : "Protocol reward", outcome: null,
      chainId, chainName: CHAIN_NAME[chainId] ?? `Chain ${chainId}`,
      amountText: fmtAmt(human) + (symbol ? ` ${symbol}` : ""), amountPlain,
      usd, verdict: "wait", why: suspicious ? "Unverified token — symbol/amount look like a fake squatting a real token, so no dollar value is counted. Check the official app before claiming." : "",
      counted: usd != null && usd > 0.01 && !!token.address,
      tokenAddress: token.address ? String(token.address) : null, tokenSymbol: symbol,
      wallet: address, claimUrl: "https://app.merkl.xyz/", claimLabel: "Claim on Merkl (official app)",
    });
  }
  return finds;
}

function parsePolymarket(data, address) {
  let rows = [];
  if (Array.isArray(data)) rows = data;
  else if (Array.isArray(data?.data)) rows = data.data;
  else if (Array.isArray(data?.positions)) rows = data.positions;
  const finds = [];
  for (const p of rows) {
    if (!p || !(p.redeemable === true || p.status === "REDEEMABLE")) continue;
    let val = p.current_value ?? p.currentValue ?? p.curVal;
    val = typeof val === "number" ? val : parseFloat(String(val));
    const usd = Number.isFinite(val) ? val : null;
    const slug = p.event_slug ?? p.eventSlug ?? p.slug ?? null;
    finds.push({
      source: "Polymarket", kind: "Prediction winnings",
      title: String(p.title ?? p.eventTitle ?? p.question ?? "Prediction market position"),
      outcome: p.outcome ?? p.outcomeLabel ? String(p.outcome ?? p.outcomeLabel) : null,
      chainId: 137, chainName: "Polygon",
      amountText: usd != null ? `${fmtUsdNum(usd)} in winnings` : "Winnings ready to redeem",
      amountPlain: usd != null && usd > 0 ? String(usd) : null,
      usd, verdict: "wait", why: "", counted: usd != null && usd > 0.01,
      tokenAddress: null, tokenSymbol: "USDC", wallet: address,
      claimUrl: slug ? `https://polymarket.com/event/${encodeURIComponent(String(slug))}` : "https://polymarket.com/portfolio",
      claimLabel: "Redeem on Polymarket (official site)",
    });
  }
  return finds;
}

const verdictFor = (f) => f.source === "Polymarket" ? (f.usd != null && f.usd > 0 ? "now" : "wait") : (f.usd != null && f.usd >= 1 ? "now" : "wait");
function whyFor(f, v) {
  if (f.why) return f.why;
  if (v === "now") return f.source === "Polymarket"
    ? "This market has finished and your winnings are ready to redeem on Polymarket. Redeeming is worthwhile — the value is real money, not dust."
    : `Worth ${fmtUsdNum(f.usd ?? 0)} at the price in the source data — comfortably above what claiming usually costs in gas. Claim it on the official app.`;
  if (f.usd == null) return "The source data has no real price for this token, so we can't put an honest dollar value on it — and claiming costs gas. Don't claim yet.";
  return `Worth about ${fmtUsdNum(f.usd)} — under $1. Claiming usually costs more than that in gas, so don't claim yet.`;
}

async function scanFetch(url, attempts = 2) {
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10000), headers: { "user-agent": "claim-rescue-x402/0.1" } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) { lastErr = e instanceof Error ? e : new Error("No response"); }
  }
  throw lastErr ?? new Error("No response");
}

// Validate request body BEFORE payment. Returns {error} or {addresses}.
export function validateBody(body) {
  if (!body || typeof body !== "object" || !Array.isArray(body.addresses))
    return { error: "Body must be JSON: {\"addresses\": [\"0x...\"]} with 1-10 addresses." };
  const a = body.addresses;
  if (a.length < 1 || a.length > 10) return { error: "addresses must contain 1-10 entries." };
  for (const x of a) {
    if (typeof x !== "string" || x.trim().length < 1 || x.trim().length > 64)
      return { error: "Each address must be a string of 1-64 characters." };
    if (x.trim().toLowerCase() === ZERO)
      return { error: "That is the zero address — it holds no funds to claim. Paste the wallet address you actually used." };
  }
  return { addresses: a };
}

export async function scanAddresses(addresses) {
  const evm = [], solana = [], invalid = [], seenEvm = new Set();
  for (const a of addresses) {
    const t = a.trim(); if (!t) continue;
    // Dedupe (case-insensitive): 10 copies of one address previously ran
    // 10x the upstream fetches for one $0.005 payment (audit 2026-12-30).
    if (/^0x[0-9a-fA-F]{40}$/.test(t) && t.toLowerCase() !== ZERO) {
      const k = t.toLowerCase();
      if (!seenEvm.has(k)) { seenEvm.add(k); evm.push(t); }
    }
    else if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(t) && !t.startsWith("0x")) solana.push(t);
    else invalid.push(t);
  }
  const finds = [], errors = [], jobs = [];
  for (const addr of evm) {
    for (const c of SCAN_CHAINS) jobs.push(async () => {
      try { finds.push(...parseMerkl(await scanFetch(`https://api.merkl.xyz/v4/users/${addr}/rewards?chainId=${c.id}`), c.id, addr)); }
      catch (e) { errors.push(`Merkl didn't respond for ${c.name} (${shortAddr(addr)}) — ${e.message}.`); }
    });
    jobs.push(async () => {
      try { finds.push(...parsePolymarket(await scanFetch(`https://data-api.polymarket.com/v2/positions?user=${addr}`, 3), addr)); }
      catch (e) { errors.push(`Polymarket didn't respond for ${shortAddr(addr)} — ${e.message}. Results may be incomplete.`); }
    });
  }
  // Concurrency cap (hardening from PORTING.md)
  const POOL = 12; let i = 0;
  await Promise.all(Array.from({ length: Math.min(POOL, jobs.length) }, async () => {
    while (i < jobs.length) await jobs[i++]();
  }));
  for (const f of finds) { f.verdict = verdictFor(f); f.why = whyFor(f, f.verdict); }
  finds.sort((x, y) => (x.verdict === y.verdict ? (y.usd ?? -1) - (x.usd ?? -1) : x.verdict === "now" ? -1 : 1));
  const totalCountedUsd = Math.round(finds.filter((f) => f.counted).reduce((s, f) => s + (f.usd ?? 0), 0) * 100) / 100;
  return {
    finds, errors: [...new Set(errors)], solana, invalid, evmCount: evm.length,
    totalCountedUsd, scannedAt: new Date().toISOString(),
  };
}
