#!/usr/bin/env node
/**
 * Register the deployed Sanad MENA Toolkit origin/endpoints in free x402 directories.
 * Usage: node scripts/register-listings.mjs https://<worker-host>
 * Idempotent-ish: re-running updates records where the directory supports it, but avoid spamming.
 */
import { OPS, SERVICE } from "../src/ops.ts";

const base = (process.argv[2] || "").replace(/\/+$/, "");
const PAY_TO = "0xDB957b1E1b71549A742B7164E04d6930A097323b";
const EMAIL = "gamalmado3@gmail.com";
if (!base || !/^https:\/\//.test(base)) {
  console.error("Usage: node scripts/register-listings.mjs https://<host>");
  process.exit(2);
}

const results = [];
async function call(name, method, url, body, headers = {}) {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method,
      headers: body && !(body instanceof URLSearchParams) ? { "content-type": "application/json", ...headers } : headers,
      body: body ? (body instanceof URLSearchParams ? body.toString() : JSON.stringify(body)) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    const text = await res.text();
    let parsed;
    try { parsed = JSON.parse(text); } catch { parsed = text.slice(0, 800); }
    const entry = { name, method, url, status: res.status, ms: Date.now() - started, response: parsed };
    results.push(entry);
    console.log(`[${res.status}] ${name} (${entry.ms}ms) ${typeof parsed === "string" ? parsed.slice(0, 160) : JSON.stringify(parsed).slice(0, 260)}`);
    return { ok: res.ok, status: res.status, body: parsed };
  } catch (e) {
    const entry = { name, method, url, error: String(e).slice(0, 300), ms: Date.now() - started };
    results.push(entry);
    console.log(`[ERR] ${name}: ${entry.error}`);
    return { ok: false, error: String(e) };
  }
}

/* ------------------------------- preflight -------------------------------- */
const health = await call("preflight:health", "GET", `${base}/health`);
const spec = await call("preflight:openapi", "GET", `${base}/openapi.json`);
if (!health.ok) { console.error("Health check failed; aborting registrations"); process.exit(1); }
let specOk = false;
for (const op of OPS) for (const m of op.methods) if (spec.body?.paths?.[op.path]?.[m.toLowerCase()]?.["x-payment-info"]) specOk = true;
console.log("openapi x-payment-info present:", specOk);

/* ------------------------------ x402scan ---------------------------------- */
// Reads /openapi.json and registers every paid operation from the origin.
await call("x402scan:registerFromOrigin", "POST", "https://www.x402scan.com/api/trpc/public.resources.registerFromOrigin", { json: { origin: base } });

/* ------------------------------ 402 Index --------------------------------- */
for (const op of OPS) {
  await call(`402index:${op.slug}`, "POST", "https://402index.io/api/v1/register", {
    url: `${base}${op.path}`,
    name: `Sanad MENA Toolkit: ${op.title}`,
    protocol: "x402",
    http_method: "GET",
    description: op.description.slice(0, 400),
    price_usd: Number(op.priceAmount),
    payment_asset: "USDC",
    payment_network: "Base",
    category: "data",
    provider: SERVICE.name,
  });
}

/* ------------------------------- Agent402 --------------------------------- */
await call("agent402:register", "POST", "https://agent402.tools/api/index/register", { origin: base });
await call("agent402:register2", "POST", "https://agent402.tools/api/index/register", { url: base });

/* ------------------------------- x402dash --------------------------------- */
for (const op of OPS) {
  await call(`x402dash:${op.slug}`, "POST", "https://api.x402dash.com/v1/register", { url: `${base}${op.path}` });
}

/* ----------------------------- PayAPI Market ------------------------------ */
// Use concrete GET URLs (with example query params) so a tester's paid call returns real data.
const qsFor = (op) => new URLSearchParams(Object.entries(op.exampleInput).map(([k, v]) => [k, String(v)])).toString();
const payapiUrls = OPS.map((op) => `${base}${op.path}?${qsFor(op)}`);
const payapi = await call("payapi:submit-listing-batch", "POST", "https://payapi.market/api/agent/submit-listing", { urls: payapiUrls, contact_email: EMAIL });
if (!payapi.ok) {
  for (const op of OPS) {
    const u = `${base}${op.path}?${qsFor(op)}`;
    await call(`payapi:submit-listing:${op.slug}`, "POST", "https://payapi.market/api/agent/submit-listing", { url: u, contact_email: EMAIL });
  }
}

/* ----------------------------- YourAITools -------------------------------- */
await call("youraitools:submit", "POST", "https://api.youraitools.co/listing/v1/submit", {
  name: SERVICE.name,
  url: base,
  payTo: PAY_TO,
  category: "data",
  description: SERVICE.description + " Endpoints: Arabic text normalization/transliteration/keyboard-fix, Hijri date conversion, MENA IBAN validation, phone parsing, MENA entity extraction.",
  manifest: { type: "x402", resources: OPS.map((op) => ({ path: op.path, method: "GET", price: op.price })) },
});

/* ----------------------------- x402-trust --------------------------------- */
const trustForm = new URLSearchParams({
  resource: `${base}/v1/mena/iban-validate`,
  serviceName: SERVICE.name,
  description: SERVICE.description,
  facilitatorUrl: "https://facilitator.payai.network",
});
await call("x402-trust:submit", "POST", "https://x402-trust.com/submit", trustForm, { "content-type": "application/x-www-form-urlencoded" });

/* ----------------------- PayAI Bazaar listing-status ---------------------- */
for (const op of OPS.slice(0, 7)) {
  await call(`payai-bazaar:status:${op.slug}`, "GET", `https://facilitator.payai.network/discovery/listing-status?resource=${encodeURIComponent(base + op.path)}`);
}

console.log("\n=== SUMMARY ===");
for (const r of results) console.log(`${r.status ?? "ERR"}\t${r.name}`);
