import { OPS, SERVICE, type OpSpec } from "./ops.ts";
import { USDC_BASE, NETWORK } from "./openapi.ts";

export const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0052FF"/><stop offset="1" stop-color="#0A1F44"/></linearGradient></defs><rect width="128" height="128" rx="28" fill="url(#g)"/><circle cx="64" cy="64" r="44" fill="none" stroke="#7DD3FC" stroke-width="3" stroke-dasharray="6 6" opacity="0.7"/><text x="64" y="86" font-size="64" font-family="Arial, Helvetica, sans-serif" font-weight="700" text-anchor="middle" fill="#FFFFFF">س</text></svg>`;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function atomicAmount(priceAmount: string): string {
  const [whole, frac = ""] = priceAmount.split(".");
  const frac6 = (frac + "000000").slice(0, 6);
  return (BigInt(whole) * 1000000n + BigInt(frac6)).toString();
}

export function acceptsFor(op: OpSpec, payTo: string, network = NETWORK) {
  return {
    scheme: "exact",
    network,
    asset: USDC_BASE,
    amount: atomicAmount(op.priceAmount),
    payTo,
    maxTimeoutSeconds: 300,
    extra: { name: "USD Coin", version: "2" },
  };
}

/** Legacy / convenience discovery document at /.well-known/x402 (helper for indexers and agents). */
export function buildWellKnownX402(baseUrl: string, payTo: string, network = NETWORK) {
  return {
    x402Version: 2,
    service: {
      name: SERVICE.name,
      description: SERVICE.description,
      docs: `${baseUrl}/docs`,
      openapi: `${baseUrl}/openapi.json`,
      contact: SERVICE.contactEmail,
    },
    payment: { protocol: "x402", version: 2, network, networkName: "Base", asset: USDC_BASE, symbol: "USDC", decimals: 6, payTo, facilitator: "https://facilitator.payai.network" },
    resources: OPS.map((op) => ({
      resource: `${baseUrl}${op.path}`,
      type: "http",
      method: op.methods.includes("GET") ? "GET" : "POST",
      x402Version: 2,
      serviceName: SERVICE.name,
      tags: SERVICE.tags,
      iconUrl: `${baseUrl}/icon.svg`,
      description: op.description,
      mimeType: "application/json",
      accepts: [acceptsFor(op, payTo, network)],
      example: { method: op.methods.includes("GET") ? "GET" : "POST", url: `${baseUrl}${op.path}${op.methods.includes("GET") ? "?" + new URLSearchParams(Object.entries(op.exampleInput).map(([k, v]) => [k, String(v)])).toString() : ""}`, ...(op.methods.includes("POST") ? { body: op.exampleInput } : {}) },
      output: { example: op.exampleOutput },
    })),
  };
}

export function buildCatalog(baseUrl: string, payTo: string, facilitatorUrl: string, network = NETWORK) {
  return {
    name: SERVICE.name,
    description: SERVICE.description,
    version: SERVICE.version,
    contact: SERVICE.contactEmail,
    links: { docs: `${baseUrl}/docs`, openapi: `${baseUrl}/openapi.json`, discovery: `${baseUrl}/.well-known/x402`, llms: `${baseUrl}/llms.txt`, health: `${baseUrl}/health` },
    payment: {
      protocol: "x402",
      version: 2,
      network,
      networkName: "Base",
      asset: USDC_BASE,
      symbol: "USDC",
      decimals: 6,
      payTo,
      facilitator: facilitatorUrl,
      howToPay: "Send the request without payment. Read the base64 JSON challenge from the PAYMENT-REQUIRED response header. Retry the same request with a PAYMENT-SIGNATURE header carrying a signed USDC authorization for the exact amount. Any x402 v2 client (e.g. @x402/fetch wrapFetchWithPaymentFromConfig) handles this automatically.",
      errorsNotCharged: "4xx responses (validation errors) are not settled, so buyers are not charged for invalid input.",
    },
    endpoints: OPS.flatMap((op) =>
      op.methods.map((method) => ({
        method,
        path: op.path,
        url: `${baseUrl}${op.path}`,
        price: op.price,
        priceAtomic: atomicAmount(op.priceAmount),
        currency: "USDC",
        description: op.description,
        input: method === "GET" ? { query: op.exampleInput, required: op.required } : { body: op.exampleInput, required: op.required },
        outputExample: op.exampleOutput,
      })),
    ),
    free: [
      { method: "GET", path: "/", description: "This catalog" },
      { method: "GET", path: "/docs", description: "Human-readable docs and landing page" },
      { method: "GET", path: "/openapi.json", description: "OpenAPI 3.1 contract with x-payment-info" },
      { method: "GET", path: "/.well-known/x402", description: "x402 discovery document" },
      { method: "GET", path: "/llms.txt", description: "Agent usage guide" },
      { method: "GET", path: "/health", description: "Health check" },
    ],
  };
}

export function buildLlmsTxt(baseUrl: string, payTo: string, facilitatorUrl: string, network = NETWORK): string {
  const lines: string[] = [];
  lines.push(`# ${SERVICE.name}`);
  lines.push("");
  lines.push(`> ${SERVICE.description}`);
  lines.push("");
  lines.push(`Base URL: ${baseUrl}`);
  lines.push(`OpenAPI: ${baseUrl}/openapi.json`);
  lines.push(`Discovery: ${baseUrl}/.well-known/x402`);
  lines.push(`Contact: ${SERVICE.contactEmail}`);
  lines.push("");
  lines.push("## Paying (x402 v2)");
  lines.push(`- Network: Base mainnet (${network}); asset: USDC (${USDC_BASE}), 6 decimals.`);
  lines.push(`- Pay to: ${payTo}. Facilitator: ${facilitatorUrl}.`);
  lines.push("- Unpaid request -> HTTP 402 with a base64-encoded JSON challenge in the PAYMENT-REQUIRED response header.");
  lines.push("- Retry the same request with header PAYMENT-SIGNATURE: <signed x402 v2 payment payload>. The response carries PAYMENT-RESPONSE with the settlement receipt.");
  lines.push("- Client example (Node):");
  lines.push("  import { wrapFetchWithPaymentFromConfig } from '@x402/fetch';");
  lines.push("  import { ExactEvmScheme } from '@x402/evm';");
  lines.push("  import { privateKeyToAccount } from 'viem/accounts';");
  lines.push("  const account = privateKeyToAccount(process.env.PRIVATE_KEY);");
  lines.push(`  const payFetch = wrapFetchWithPaymentFromConfig(fetch, { schemes: [{ network: '${network}', client: new ExactEvmScheme(account) }] });`);
  lines.push("  const res = await payFetch('" + baseUrl + OPS[0].path + "?text=" + encodeURIComponent(String(OPS[0].exampleInput.text).trim()) + "');");
  lines.push("  console.log(await res.json());");
  lines.push("- Validation errors return 4xx and are NOT settled (you are not charged).");
  lines.push("");
  lines.push("## Paid endpoints");
  for (const op of OPS) {
    lines.push("");
    lines.push(`### ${op.title} — ${op.price} USDC — ${op.path}`);
    lines.push(op.description);
    lines.push(`Methods: ${op.methods.join(", ")}. Required: ${op.required.join(", ")}.`);
    const qs = new URLSearchParams(Object.entries(op.exampleInput).map(([k, v]) => [k, String(v)])).toString();
    lines.push(`Example GET: curl '${baseUrl}${op.path}?${qs}'`);
    lines.push(`Example POST: curl -X POST '${baseUrl}${op.path}' -H 'content-type: application/json' -d '${JSON.stringify(op.exampleInput)}'`);
    lines.push(`Output example: ${JSON.stringify(op.exampleOutput)}`);
    lines.push(`Input schema: ${JSON.stringify({ type: "object", properties: Object.fromEntries(Object.entries(op.params).map(([k, v]) => [k, { type: v.type, description: v.description, ...(v.enum ? { enum: v.enum } : {}) }])), required: op.required })}`);
  }
  lines.push("");
  lines.push("## Free endpoints");
  lines.push("- GET / (catalog JSON), GET /docs (HTML), GET /openapi.json, GET /.well-known/x402, GET /health, GET /llms.txt (this file)");
  lines.push("");
  return lines.join("\n");
}

export function buildLandingHtml(baseUrl: string, payTo: string, facilitatorUrl: string, network = NETWORK): string {
  const rows = OPS.map((op) => {
    const qs = new URLSearchParams(Object.entries(op.exampleInput).map(([k, v]) => [k, String(v)])).toString();
    const getCmd = `curl '${baseUrl}${op.path}?${qs}'`;
    const postCmd = `curl -X POST '${baseUrl}${op.path}' -H 'content-type: application/json' -d '${JSON.stringify(op.exampleInput)}'`;
    return `<tr>
      <td><span class="pill">${op.methods.join(" / ")}</span></td>
      <td><code class="path">${esc(op.path)}</code><div class="desc">${esc(op.description)}</div>
        <details><summary>Try it (returns 402)</summary><pre>${esc(getCmd)}</pre><pre>${esc(postCmd)}</pre></details></td>
      <td class="price">${esc(op.price)}<div class="unit">USDC</div></td>
    </tr>`;
  }).join("\n");

  return `<!doctype html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(SERVICE.name)} — x402 API for Arabic &amp; MENA data</title>
<meta name="description" content="${esc(SERVICE.description)}" />
<link rel="icon" href="/icon.svg" type="image/svg+xml" />
<style>
  :root { --bg:#0b1220; --panel:#111a2e; --line:#22304f; --text:#e8eefc; --muted:#9fb0d0; --accent:#4f8cff; --accent2:#7dd3fc; --green:#34d399; }
  * { box-sizing: border-box; }
  body { margin:0; background: radial-gradient(1200px 600px at 15% -10%, #17306b 0%, transparent 60%), var(--bg); color:var(--text); font:16px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans Arabic", sans-serif; }
  .wrap { max-width: 1000px; margin: 0 auto; padding: 28px 20px 64px; }
  header { display:flex; gap:16px; align-items:center; margin: 10px 0 28px; }
  header img { width:64px; height:64px; border-radius:16px; }
  h1 { margin:0; font-size: 30px; letter-spacing:-.5px; }
  .tag { color: var(--muted); margin:2px 0 0; }
  .badges { display:flex; gap:8px; flex-wrap:wrap; margin: 16px 0 26px; }
  .badge { border:1px solid var(--line); background:rgba(79,140,255,.08); color:var(--accent2); padding:5px 11px; border-radius:999px; font-size:13px; font-weight:600; }
  .grid { display:grid; grid-template-columns: 1.25fr .75fr; gap:18px; }
  @media (max-width: 820px) { .grid { grid-template-columns: 1fr; } }
  .card { background: linear-gradient(180deg, rgba(255,255,255,.03), transparent), var(--panel); border:1px solid var(--line); border-radius:16px; padding:20px; }
  h2 { margin:0 0 10px; font-size:19px; }
  h3 { margin:18px 0 6px; font-size:15px; color:var(--accent2); }
  p { margin: 8px 0; }
  a { color: var(--accent2); }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; }
  pre { background:#08101f; border:1px solid var(--line); border-radius:10px; padding:12px 14px; overflow-x:auto; margin:8px 0; color:#cfe1ff; }
  table { width:100%; border-collapse: collapse; margin-top: 8px; }
  th, td { text-align:left; vertical-align: top; padding: 12px 10px; border-bottom:1px solid var(--line); }
  th { color:var(--muted); font-size:12px; text-transform: uppercase; letter-spacing:.06em; }
  .path { color:#fff; font-weight:600; }
  .desc { color:var(--muted); font-size:14px; margin-top:4px; }
  .price { white-space:nowrap; color:var(--green); font-weight:700; font-size:17px; }
  .unit { color:var(--muted); font-size:11px; font-weight:600; }
  .pill { display:inline-block; background:rgba(79,140,255,.15); color:var(--accent2); border:1px solid var(--line); border-radius:6px; padding:2px 7px; font-size:12px; font-weight:700; }
  details summary { cursor:pointer; color:var(--accent); font-size:13px; margin-top:6px; }
  ol { margin: 8px 0 0 18px; padding:0; }
  li { margin: 4px 0; }
  .muted { color: var(--muted); font-size: 14px; }
  footer { margin-top: 26px; color: var(--muted); font-size: 13px; display:flex; gap:14px; flex-wrap:wrap; }
  .kv { width:100%; border-collapse:collapse; }
  .kv td { border-bottom:1px dashed var(--line); padding:6px 0; font-size:13px; }
  .kv td:first-child { color:var(--muted); width:38%; }
  .kv td:last-child { word-break: break-all; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <img src="/icon.svg" alt="Sanad MENA Toolkit icon" />
    <div>
      <h1>${esc(SERVICE.name)} <span style="color:var(--accent2);font-size:18px">· سند</span></h1>
      <p class="tag">Arabic, Hijri date &amp; MENA data utilities for AI agents — paid per call in USDC on Base via x402.</p>
    </div>
  </header>

  <div class="badges">
    <span class="badge">x402 v2</span>
    <span class="badge">USDC on Base (${esc(network)})</span>
    <span class="badge">No API keys · No signup</span>
    <span class="badge">Deterministic · No LLM</span>
    <span class="badge">4xx errors are never charged</span>
  </div>

  <div class="grid">
    <div class="card">
      <h2>Why agents use it</h2>
      <p>LLM agents handle Arabic text, Hijri dates, Gulf IBANs and regional phone numbers unreliably. This API gives them exact, deterministic tools over plain HTTP — discovered automatically through x402, paid per call, no accounts.</p>
      <h3>What you can call</h3>
      <ul>
        <li><b>Arabic normalization</b> — tashkeel removal, alef/yaa unification, Arabic-Indic digits, search key, SHA-256.</li>
        <li><b>Transliteration &amp; slugs</b> — Arabic to Latin and URL-safe slugs.</li>
        <li><b>Keyboard-layout fix</b> — “اثممخ” → “hello”, and back.</li>
        <li><b>Hijri dates</b> — Umm al-Qura Gregorian ↔ Hijri with Arabic month and weekday names.</li>
        <li><b>IBAN validation</b> — mod-97 + registry lengths for 19 MENA countries, bank code extraction.</li>
        <li><b>Phone parsing</b> — libphonenumber validation, E.164, international/national formats, line type.</li>
        <li><b>MENA entity extraction</b> — emails, IBANs, phones, Gregorian &amp; Hijri dates, currency amounts in one call.</li>
      </ul>
    </div>
    <div class="card">
      <h2>How to pay</h2>
      <ol>
        <li>Call any paid URL without payment → <code>402</code> with a <code>PAYMENT-REQUIRED</code> header.</li>
        <li>Sign a USDC authorization for the exact price (an x402 v2 client does it for you).</li>
        <li>Retry the same request with <code>PAYMENT-SIGNATURE</code>. On success you get JSON and a <code>PAYMENT-RESPONSE</code> settlement receipt.</li>
      </ol>
      <h3>Client (15 lines)</h3>
<pre>import { wrapFetchWithPaymentFromConfig } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm";
import { privateKeyToAccount } from "viem/accounts";

const account = privateKeyToAccount(process.env.PRIVATE_KEY);
const payFetch = wrapFetchWithPaymentFromConfig(fetch, {
  schemes: [{ network: "${esc(network)}", client: new ExactEvmScheme(account) }]
});
const res = await payFetch("${esc(baseUrl)}/v1/hijri/convert?date=2026-12-26");
console.log(await res.json());</pre>
      <h3>Payment details</h3>
      <table class="kv">
        <tr><td>Network</td><td>Base mainnet · <code>${esc(network)}</code></td></tr>
        <tr><td>Asset</td><td>USDC <code>${USDC_BASE}</code></td></tr>
        <tr><td>Pay to</td><td><code>${esc(payTo)}</code></td></tr>
        <tr><td>Facilitator</td><td>${esc(facilitatorUrl)}</td></tr>
      </table>
    </div>
  </div>

  <div class="card" style="margin-top:18px">
    <h2>Endpoints &amp; pricing</h2>
    <table>
      <thead><tr><th>Method</th><th>Endpoint &amp; description</th><th>Price / call</th></tr></thead>
      <tbody>
${rows}
      </tbody>
    </table>
    <p class="muted" style="margin-top:12px">All paid endpoints accept both GET (query parameters) and POST (JSON body). Submit invalid input and you get a 400 without any settlement.</p>
  </div>

  <div class="card" style="margin-top:18px">
    <h2>Machine-readable &amp; free endpoints</h2>
    <p><a href="/openapi.json">/openapi.json</a> · <a href="/.well-known/x402">/.well-known/x402</a> · <a href="/llms.txt">/llms.txt</a> · <a href="/">/</a> (catalog) · <a href="/health">/health</a> · <a href="/icon.svg">/icon.svg</a></p>
    <p class="muted">Contact: <a href="mailto:${esc(SERVICE.contactEmail)}">${esc(SERVICE.contactEmail)}</a></p>
  </div>

  <footer>
    <span>${esc(SERVICE.name)} v${esc(SERVICE.version)}</span><span>·</span><span>x402 v2 · USDC on Base</span><span>·</span><span>Built for agents, readable by humans.</span>
  </footer>
</div>
</body>
</html>`;
}
