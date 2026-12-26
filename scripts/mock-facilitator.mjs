#!/usr/bin/env node
/**
 * Minimal local x402 facilitator for development (verify + settle always succeed).
 * Usage: node scripts/mock-facilitator.mjs [port]
 * Then: npx wrangler dev --port 18794 --local --var X402_FACILITATOR_URL:http://127.0.0.1:18899
 */
import http from "node:http";

const port = Number(process.argv[2] || 18899);
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    let body = {};
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { /* ignore */ }
    const json = (code, obj, headers = {}) => {
      res.writeHead(code, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(obj));
    };
    const payer = body?.paymentPayload?.payload?.authorization?.from || "0x0000000000000000000000000000000000000001";
    if (req.url === "/supported") {
      return json(200, { kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }], extensions: ["bazaar"], signers: {} });
    }
    if (req.url === "/verify" && req.method === "POST") {
      console.log("[mock-facilitator] verify", body?.paymentRequirements?.amount, body?.paymentPayload?.resource?.url);
      const ext = Buffer.from(JSON.stringify({ bazaar: { status: "processing" } })).toString("base64");
      return json(200, { isValid: true, payer }, { "EXTENSION-RESPONSES": ext });
    }
    if (req.url === "/settle" && req.method === "POST") {
      console.log("[mock-facilitator] settle", body?.paymentRequirements?.amount);
      return json(200, {
        success: true,
        transaction: "0x" + "cd".repeat(32),
        network: "eip155:8453",
        payer,
        amount: body?.paymentRequirements?.amount,
      });
    }
    return json(404, { error: "not_found" });
  });
});
server.listen(port, "127.0.0.1", () => console.log(`[mock-facilitator] listening on http://127.0.0.1:${port}`));
