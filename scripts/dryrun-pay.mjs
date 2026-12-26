import { wrapFetchWithPaymentFromConfig } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const base = process.argv[2] || "http://127.0.0.1:18793";
const account = privateKeyToAccount(generatePrivateKey()); // throwaway unfunded key: cannot settle, safe dry-run
console.log("test wallet", account.address);
const payFetch = wrapFetchWithPaymentFromConfig(fetch, {
  schemes: [{ network: "eip155:8453", client: new ExactEvmScheme(account) }],
});
try {
  const res = await payFetch(`${base}/v1/hijri/convert?date=2026-12-26`, { method: "GET" });
  console.log("status", res.status);
  console.log("payment-required?", !!res.headers.get("payment-required"), "extension-responses:", res.headers.get("extension-responses"));
  const txt = await res.text();
  console.log("body", txt.slice(0, 500));
  const pr = res.headers.get("payment-required");
  if (pr) {
    const d = JSON.parse(Buffer.from(pr, "base64").toString("utf8"));
    console.log("decoded error:", d.error, "accepts:", JSON.stringify(d.accepts));
  }
} catch (e) {
  console.log("THREW", String(e).slice(0, 600));
}
