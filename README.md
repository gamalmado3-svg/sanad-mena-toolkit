# Sanad MENA Toolkit — x402 pay-per-call API

Deterministic **Arabic text, Hijri date, and MENA data utilities for AI agents**, sold per request in **USDC on Base** via **x402 v2**. No accounts, no API keys, no LLM calls, no paid dependencies.

- Human docs (served by the Worker): `GET /docs`
- Agent guide: `GET /llms.txt`
- OpenAPI 3.1 (x402scan compatible, `x-payment-info` on every paid op): `GET /openapi.json`
- Discovery document: `GET /.well-known/x402` and Bazaar `extensions.bazaar` in every 402 challenge
- Catalog: `GET /`

## Paid endpoints (USDC on Base, `eip155:8453`)

| Endpoint | Methods | Price / call | What it does |
|---|---|---|---|
| `/v1/arabic/normalize` | GET, POST | $0.005 | Strip tashkeel/tatweel, unify alef/yaa (optionally ta marbuta/hamza), convert Arabic-Indic digits, collapse whitespace; returns normalized text, aggressive search key, SHA-256, stats |
| `/v1/arabic/transliterate` | GET, POST | $0.005 | Arabic → Latin transliteration + URL-safe slug (separator, maxLength, keepLatin options) |
| `/v1/arabic/keyboard-fix` | GET, POST | $0.005 | Fix Arabic/English keyboard layout mix-ups (`اثممخ` → `hello`; `direction=en2ar` for the reverse) |
| `/v1/hijri/convert` | GET, POST | $0.005 | Umm al-Qura Hijri ↔ Gregorian (`direction=g2h` default, `h2g`), English + Arabic month/weekday names |
| `/v1/mena/iban-validate` | GET, POST | $0.005 | IBAN validation for 19 MENA countries: registry length, mod-97, formatting, bank code |
| `/v1/mena/phone-parse` | GET, POST | $0.005 | libphonenumber validation: E.164, international/national formats, country, line type |
| `/v1/mena/extract` | GET, POST | $0.02 | Extract emails, IBANs, phones, Gregorian dates, Hijri dates (converted), currency amounts from free text |

All paid endpoints accept **GET** (query parameters) and **POST** (`application/json` body). Validation errors return **4xx** and are **not settled** (buyers are not charged); only a 2xx handler response triggers settlement.

Free endpoints: `/`, `/docs`, `/openapi.json`, `/.well-known/x402`, `/llms.txt`, `/health`, `/icon.svg`, `/robots.txt`.

## Payment flow (x402 v2)

1. Call a paid endpoint without payment → `402` with a base64 JSON challenge in the **`PAYMENT-REQUIRED`** header (price, network `eip155:8453`, asset USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, `payTo`, and Bazaar discovery metadata).
2. Client signs an EIP-3009 USDC authorization for the exact amount and retries with **`PAYMENT-SIGNATURE`**.
3. Server verifies and settles through the facilitator (`https://facilitator.payai.network` by default — keyless), then returns JSON plus **`PAYMENT-RESPONSE`** (settlement receipt) and `EXTENSION-RESPONSES` (Bazaar catalog status).

```ts
import { wrapFetchWithPaymentFromConfig } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm";
import { privateKeyToAccount } from "viem/accounts";

const account = privateKeyToAccount(process.env.PRIVATE_KEY!);
const payFetch = wrapFetchWithPaymentFromConfig(fetch, {
  schemes: [{ network: "eip155:8453", client: new ExactEvmScheme(account) }],
});
const res = await payFetch("https://<worker-host>/v1/hijri/convert?date=2026-12-26");
console.log(await res.json());
```

Merchant address (`payTo`): `0xDB957b1E1b71549A742B7164E04d6930A097323b` (Tamim's Base wallet). USDC lands directly in that wallet; the facilitator sponsors settlement gas.

## Architecture

- **Runtime**: Cloudflare Workers (free plan) + Hono 4 + `@x402/hono`, `@x402/evm`, `@x402/extensions` (Bazaar), `@x402/core` v2.35.
- **Determinism**: pure functions, no external APIs, no LLM. Hijri calendar via ICU `islamic-umalqura` (`Intl.DateTimeFormat`), phones via `libphonenumber-js/max`, IBAN via mod-97 + registry table.
- **Workers-safe x402 init**: `createApp()` runs per request and only *resolved* facilitator capabilities are cached, so no promise is shared across request contexts (avoids Workers' `handle_cross_request_promise_resolution` crash).
- **Bundle**: ~1.8 MB raw / ~330 KB gzip (free plan limit is 3 MB compressed).
- **Files**:
  - `src/index.ts` — Worker entry (`fetch` only; no extra named exports).
  - `src/app.ts` — Hono app, x402 middleware/routes, free + paid handlers, error handling.
  - `src/ops.ts` — operation registry: schemas, prices, examples, deterministic handlers, input validation.
  - `src/openapi.ts` — OpenAPI 3.1 with `x-payment-info`, `securitySchemes.x402`, `info.x-guidance`.
  - `src/content.ts` — landing page, `llms.txt`, catalog, `/.well-known/x402`, icon.
  - `src/lib/arabic.ts`, `src/lib/hijri.ts`, `src/lib/mena.ts` — pure libraries.
  - `test/units.test.ts` — library + app + OpenAPI tests (19 total incl. e2e).
  - `test/e2e.test.ts` — full x402 paid flow against a local mock facilitator using the real `@x402/fetch` client (GET, POST, 4xx-not-settled).
  - `scripts/dryrun-pay.mjs` — pays with a throwaway unfunded wallet against any deployment to verify the real facilitator wire (expects `insufficient_balance`, spends $0).

## Develop & test

```bash
cd income_ops/ventures/v10-agent-api-products/app
npm install
npm test                      # node --test test/*.test.ts  (19 tests)
npm run typecheck             # tsc --noEmit
npx wrangler dev --port 18793 --local   # local workerd
npx wrangler deploy --dry-run           # bundle check
```

## Deploy (Cloudflare Workers, free plan)

```bash
npx wrangler login            # or: export CLOUDFLARE_API_TOKEN=... (Workers Scripts: Edit)
npx wrangler deploy           # creates https://sanad-mena-toolkit.<subdomain>.workers.dev
```

`wrangler.jsonc` sets `X402_PAY_TO`, `X402_FACILITATOR_URL=https://facilitator.payai.network`, `X402_NETWORK=eip155:8453` as vars (all public values). Optional secret overrides: `wrangler secret put X402_PAY_TO`.

After deploy:
1. `curl -s https://<host>/health`
2. `curl -si "https://<host>/v1/hijri/convert?date=2026-12-26" | grep -i payment-required` → 402 + header
3. `node scripts/dryrun-pay.mjs https://<host>` → `invalid_exact_evm_insufficient_balance` (proves real facilitator + client compatibility, $0 spent)
4. Register origin in x402 directories (see `../LISTING.md`).

## Ideas / next steps

- Add MCP wrapper (`/mcp` streamable HTTP) exposing the same 7 tools so MCP-native agents can pay per tool call and the server can be submitted to the Official MCP Registry + MCP directories.
- More endpoints: Arabic numeral/date parsing, GCC VAT/CR validation, Hijri holiday calendar, Arabic name/address normalization.
- Only listed routes that get real traffic should be kept; prune the rest.

MIT — built for Tamim's agent-income portfolio (venture `v10-agent-api-products`).
