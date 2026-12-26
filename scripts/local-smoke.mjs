#!/usr/bin/env node
/**
 * Local paid-flow smoke test using a throwaway wallet (works only with a mock facilitator).
 * Usage: node scripts/local-smoke.mjs http://127.0.0.1:18794
 */
import { wrapFetchWithPaymentFromConfig } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const base = (process.argv[2] || "http://127.0.0.1:18794").replace(/\/+$/, "");
const account = privateKeyToAccount(generatePrivateKey());
const payFetch = wrapFetchWithPaymentFromConfig(fetch, {
  schemes: [{ network: "eip155:8453", client: new ExactEvmScheme(account) }],
});

const cases = [
  ["GET", "/v1/arabic/normalize?text=" + encodeURIComponent("  العَرَبِيَّةُ ٢٠٢٦  ")],
  ["GET", "/v1/arabic/transliterate?text=" + encodeURIComponent("الرياض 2026")],
  ["GET", "/v1/arabic/keyboard-fix?text=" + encodeURIComponent("اثممخ")],
  ["GET", "/v1/hijri/convert?date=2026-12-26"],
  ["GET", "/v1/hijri/convert?date=1448-07-17&direction=h2g"],
  ["GET", "/v1/mena/iban-validate?iban=SA0380000000608010167519"],
  ["GET", "/v1/mena/phone-parse?phone=0501234567&region=SA"],
  ["GET", "/v1/mena/extract?text=" + encodeURIComponent("للتواصل: +966 50 123 4567 أو sales@example.com. حوّل 1,250.50 ريال إلى IBAN SA0380000000608010167519 قبل 2026-12-26 (17 رجب 1448هـ).")],
  ["POST", "/v1/arabic/normalize", { text: "مُؤَسَّسَة ١٢٣" }],
  ["POST", "/v1/hijri/convert", { date: "2026-12-26", direction: "g2h" }],
  ["GET", "/v1/hijri/convert?date=2026-02-30"],
];

let failures = 0;
for (const [method, path, body] of cases) {
  try {
    const res = await payFetch(base + path, {
      method,
      ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
    const receipt = res.headers.get("payment-response");
    const json = await res.json();
    const okExpected = path.includes("2026-02-30") ? res.status === 400 : res.status === 200 && receipt;
    if (!okExpected) failures++;
    console.log(`${okExpected ? "OK " : "BAD"} ${method} ${path.slice(0, 48)} -> ${res.status} settled=${!!receipt} ${JSON.stringify(json).slice(0, 190)}`);
  } catch (e) {
    failures++;
    console.log(`ERR ${method} ${path.slice(0, 48)}: ${String(e).slice(0, 300)}`);
  }
}
console.log(failures === 0 ? "ALL LOCAL SMOKE CASES PASSED" : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
