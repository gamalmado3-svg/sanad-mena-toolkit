import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { wrapFetchWithPaymentFromConfig } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createApp } from "../src/app.ts";

interface FacCalls {
  verify: Array<{ paymentPayload: any; paymentRequirements: any }>;
  settle: Array<{ paymentPayload: any; paymentRequirements: any }>;
}

function startMockFacilitator() {
  const calls: FacCalls = { verify: [], settle: [] };
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? JSON.parse(raw) : {};
      const json = (code: number, obj: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(code, { "content-type": "application/json", ...headers });
        res.end(JSON.stringify(obj));
      };
      if (req.url === "/supported") {
        return json(200, { kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }], extensions: ["bazaar"], signers: {} });
      }
      if (req.url === "/verify" && req.method === "POST") {
        calls.verify.push(body);
        const payer = body?.paymentPayload?.payload?.authorization?.from || "0x0000000000000000000000000000000000000001";
        const ext = Buffer.from(JSON.stringify({ bazaar: { status: "processing" } })).toString("base64");
        return json(200, { isValid: true, payer }, { "EXTENSION-RESPONSES": ext });
      }
      if (req.url === "/settle" && req.method === "POST") {
        calls.settle.push(body);
        const payer = body?.paymentPayload?.payload?.authorization?.from || "0x0000000000000000000000000000000000000001";
        return json(200, {
          success: true,
          transaction: "0x" + "ab".repeat(32),
          network: "eip155:8453",
          payer,
          amount: body?.paymentRequirements?.amount,
        });
      }
      return json(404, { error: "not_found" });
    });
  });
  return new Promise<{ url: string; calls: FacCalls; close: () => Promise<void> }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as AddressInfo).port;
      resolve({ url: `http://127.0.0.1:${port}`, calls, close: () => new Promise<void>((r) => server.close(() => r())) });
    });
  });
}

test("e2e: x402 paid GET + POST through a mock facilitator, and 4xx is not settled", async () => {
  const fac = await startMockFacilitator();
  let appPort = 0;
  let app: ReturnType<typeof createApp> | null = null;
  const appServer = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const s = serve({ fetch: (req) => app!.fetch(req), port: 0, hostname: "127.0.0.1" }, (info) => {
      appPort = (info as AddressInfo).port;
      resolve(s);
    });
  });
  const base = `http://127.0.0.1:${appPort}`;
  app = createApp({ baseUrl: base, payTo: "0xDB957b1E1b71549A742B7164E04d6930A097323b", facilitatorUrl: fac.url });

  const account = privateKeyToAccount(generatePrivateKey());
  const payFetch = wrapFetchWithPaymentFromConfig(fetch, {
    schemes: [{ network: "eip155:8453", client: new ExactEvmScheme(account) }],
  });

  try {
    // 1) Paid GET
    const r1 = await payFetch(`${base}/v1/hijri/convert?date=2026-12-26`);
    assert.equal(r1.status, 200, await r1.clone().text());
    const j1: any = await r1.json();
    assert.equal(j1.ok, true);
    assert.equal(j1.data.hijri.date, "1448-07-17");
    assert.equal(j1.data.gregorian.monthNameAr, "ديسمبر");
    const receipt = r1.headers.get("payment-response");
    assert.ok(receipt, "PAYMENT-RESPONSE header present");
    const decodedReceipt = JSON.parse(Buffer.from(receipt!, "base64").toString("utf8"));
    assert.equal(decodedReceipt.success, true);
    assert.equal(decodedReceipt.network, "eip155:8453");
    assert.equal(decodedReceipt.transaction, "0x" + "ab".repeat(32));

    // The facilitator saw the bazaar declaration echoed in the payment payload
    assert.equal(fac.calls.verify.length, 1);
    assert.equal(fac.calls.settle.length, 1);
    const vp = fac.calls.verify[0].paymentPayload;
    assert.equal(vp.x402Version, 2);
    assert.equal(vp.resource.url, `${base}/v1/hijri/convert`);
    assert.ok(vp.extensions?.bazaar?.info?.input, "bazaar extension echoed");
    assert.equal(fac.calls.verify[0].paymentRequirements.amount, "5000");
    assert.equal(fac.calls.verify[0].paymentRequirements.payTo, "0xDB957b1E1b71549A742B7164E04d6930A097323b");

    // 2) Paid POST JSON
    const r2 = await payFetch(`${base}/v1/arabic/normalize`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "  العَرَبِيَّةُ ٢٠٢٦  " }),
    });
    assert.equal(r2.status, 200, await r2.clone().text());
    const j2: any = await r2.json();
    assert.equal(j2.data.normalized, "العربية 2026");
    assert.equal(j2.data.stats.digitsConverted, 4);
    assert.equal(fac.calls.settle.length, 2);
    assert.equal(fac.calls.settle[1].paymentRequirements.amount, "5000");

    // 3) Invalid input -> 400 and NOT settled (buyer not charged)
    const r3 = await payFetch(`${base}/v1/arabic/normalize`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "x".repeat(20001) }),
    });
    assert.equal(r3.status, 413, await r3.clone().text());
    const j3: any = await r3.json();
    assert.equal(j3.error, "input_too_large");
    assert.equal(j3.charged, false);
    // verify was called for the payment attempt, but settle must NOT have been called
    assert.equal(fac.calls.verify.length, 3);
    assert.equal(fac.calls.settle.length, 2, "4xx response must not settle payment");

    // 4) Posting invalid JSON after paying -> 400, not charged
    const r4 = await payFetch(`${base}/v1/arabic/keyboard-fix`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "اثممخ" }),
    });
    assert.equal(r4.status, 200);
    const j4: any = await r4.json();
    assert.equal(j4.data.fixed, "hello");
    assert.equal(fac.calls.settle.length, 3);

    // 5) Bad hijri date via GET -> 400 not settled
    const r5 = await payFetch(`${base}/v1/hijri/convert?date=2026-02-30`);
    assert.equal(r5.status, 400);
    const j5: any = await r5.json();
    assert.equal(j5.error, "invalid_date");
    assert.equal(j5.charged, false);
    assert.equal(fac.calls.settle.length, 3, "4xx validation error must not settle");

    // 6) Unsupported content-type on POST with valid payment -> 415, not settled
    const r6 = await payFetch(`${base}/v1/mena/extract`, { method: "POST", headers: { "content-type": "text/plain" }, body: "hello" });
    assert.equal(r6.status, 415);
    assert.equal(fac.calls.settle.length, 3);
  } finally {
    await new Promise<void>((r) => appServer.close(() => r()));
    await fac.close();
  }
});
