import { Hono } from "hono";
import { paymentMiddleware, x402ResourceServer, type Network } from "@x402/hono";
import { HTTPFacilitatorClient, type FacilitatorClient, type RoutesConfig } from "@x402/core/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { declareDiscoveryExtension, bazaarResourceServerExtension } from "@x402/extensions/bazaar";
import { OPS, SERVICE, InputError, inputSchemaFor } from "./ops.ts";
import { buildOpenApi, NETWORK } from "./openapi.ts";
import { ICON_SVG, buildCatalog, buildLandingHtml, buildLlmsTxt, buildWellKnownX402 } from "./content.ts";

export const DEFAULT_PAY_TO = "0xDB957b1E1b71549A742B7164E04d6930A097323b";
export const DEFAULT_FACILITATOR = "https://facilitator.payai.network";

export interface AppOptions {
  baseUrl: string;
  payTo: string;
  facilitatorUrl: string;
  network?: string;
}

/**
 * Cache only RESOLVED getSupported() values (never pending promises) so that no promise is shared
 * across Workers request contexts. Pending promises created in one request cannot settle in another.
 */
const supportedCache = new Map<string, Awaited<ReturnType<HTTPFacilitatorClient["getSupported"]>>>();

class CachedSupportedFacilitator implements FacilitatorClient {
  private inner: HTTPFacilitatorClient;
  private url: string;
  constructor(url: string) {
    this.url = url;
    this.inner = new HTTPFacilitatorClient({ url });
  }
  async getSupported() {
    const hit = supportedCache.get(this.url);
    if (hit) return hit;
    const value = await this.inner.getSupported();
    if (supportedCache.size > 4) supportedCache.clear();
    supportedCache.set(this.url, value);
    return value;
  }
  verify(...args: Parameters<FacilitatorClient["verify"]>) {
    return this.inner.verify(...args);
  }
  settle(...args: Parameters<FacilitatorClient["settle"]>) {
    return this.inner.settle(...args);
  }
}

export function createApp(opts: AppOptions) {
  const network = (opts.network || NETWORK) as Network;
  const baseUrl = opts.baseUrl.replace(/\/+$/, "");
  const app = new Hono();

  /* ---------------------------- x402 paywall setup --------------------------- */
  const facilitatorClient = new CachedSupportedFacilitator(opts.facilitatorUrl);
  const resourceServer = new x402ResourceServer(facilitatorClient)
    .register(network, new ExactEvmScheme())
    .registerExtension(bazaarResourceServerExtension);

  const routes: Record<string, Record<string, unknown>> = {};
  for (const op of OPS) {
    for (const method of op.methods) {
      const discovery = declareDiscoveryExtension(
        method === "GET"
          ? { input: op.exampleInput, inputSchema: inputSchemaFor(op), output: { example: op.exampleOutput, schema: op.outputSchema } }
          : { bodyType: "json", input: op.exampleInput, inputSchema: inputSchemaFor(op), output: { example: op.exampleOutput, schema: op.outputSchema } },
      );
      routes[`${method} ${op.path}`] = {
        accepts: [{ scheme: "exact", price: op.price, network, payTo: opts.payTo }],
        resource: `${baseUrl}${op.path}`,
        description: op.description,
        mimeType: "application/json",
        serviceName: SERVICE.name,
        tags: SERVICE.tags,
        iconUrl: `${baseUrl}/icon.svg`,
        extensions: discovery,
      };
    }
  }
  // NOTE: registered before all handlers so unpaid/invalid requests always hit the 402 challenge first.
  app.use("*", async (c, next) => {
    await next();
    c.header("Access-Control-Allow-Origin", "*");
    c.header("Access-Control-Expose-Headers", "PAYMENT-REQUIRED, PAYMENT-RESPONSE, EXTENSION-RESPONSES");
    c.header("X-Content-Type-Options", "nosniff");
  });
  app.options("*", (c) => {
    c.header("Access-Control-Allow-Methods", "GET, POST, HEAD, OPTIONS");
    c.header("Access-Control-Allow-Headers", "content-type, payment-signature, x-payment");
    c.header("Access-Control-Max-Age", "86400");
    return c.body(null, 204);
  });
  app.use(paymentMiddleware(routes as unknown as RoutesConfig, resourceServer));

  /* ------------------------------- free routes ------------------------------- */
  app.get("/", (c) => c.json(buildCatalog(baseUrl, opts.payTo, opts.facilitatorUrl, network)));
  app.get("/health", (c) => c.json({ status: "ok", service: SERVICE.name, version: SERVICE.version, time: new Date().toISOString() }));
  app.get("/docs", (c) => c.html(buildLandingHtml(baseUrl, opts.payTo, opts.facilitatorUrl, network)));
  app.get("/openapi.json", (c) => c.json(buildOpenApi(baseUrl)));
  app.get("/.well-known/x402", (c) => c.json(buildWellKnownX402(baseUrl, opts.payTo, network)));
  app.get("/llms.txt", (c) => {
    c.header("Content-Type", "text/plain; charset=utf-8");
    return c.body(buildLlmsTxt(baseUrl, opts.payTo, opts.facilitatorUrl, network));
  });
  app.get("/icon.svg", (c) => {
    c.header("Content-Type", "image/svg+xml; charset=utf-8");
    c.header("Cache-Control", "public, max-age=86400");
    return c.body(ICON_SVG);
  });
  app.get("/favicon.ico", (c) => c.redirect("/icon.svg", 302));
  // 402 Index domain-ownership proof (public hash from https://402index.io/api/v1/claim)
  app.get("/.well-known/402index-verify.txt", (c) => {
    c.header("Content-Type", "text/plain; charset=utf-8");
    return c.body("77c4394e45738c37a289e362487c65ccf5ff714cdb1d7282d27f5e0da75f30ad\n");
  });
  app.get("/robots.txt", (c) => {
    c.header("Content-Type", "text/plain; charset=utf-8");
    return c.body("User-agent: *\nAllow: /\n");
  });

  /* ------------------------------ paid handlers ------------------------------ */
  for (const op of OPS) {
    for (const method of op.methods) {
      app.on(method, op.path, async (c) => {
        let input: Record<string, unknown> = {};
        if (method === "GET") {
          for (const [k, v] of Object.entries(c.req.query())) input[k] = v;
        } else {
          const ct = (c.req.header("content-type") || "").toLowerCase();
          if (!ct.includes("application/json")) {
            return c.json({ error: "unsupported_media_type", message: "POST requests must use content-type: application/json (query parameters are not read on POST)." }, 415);
          }
          const raw = await c.req.text();
          if (raw.length > 60000) return c.json({ error: "input_too_large", message: "Request body exceeds 60000 characters." }, 413);
          let parsed: unknown;
          try {
            parsed = JSON.parse(raw);
          } catch {
            return c.json({ error: "invalid_json", message: "Request body must be valid JSON." }, 400);
          }
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return c.json({ error: "invalid_json", message: "Request body must be a JSON object." }, 400);
          }
          input = parsed as Record<string, unknown>;
        }
        try {
          const out = await op.run(input);
          c.header("Cache-Control", "no-store");
          return c.json({ ok: true, data: out, meta: { service: SERVICE.name, version: SERVICE.version, endpoint: op.slug } });
        } catch (e) {
          if (e instanceof InputError) {
            return c.json({ error: e.code, message: e.message, charged: false }, e.status as 400 | 413);
          }
          throw e;
        }
      });
    }
  }

  app.onError((err, c) => {
    console.error("[sanad-mena] unhandled error:", err instanceof Error ? err.message : String(err));
    return c.json({ error: "internal_error", message: "Unexpected server error. Failed requests are not settled." }, 500);
  });
  app.notFound((c) => c.json({ error: "not_found", message: "Unknown endpoint. See GET / for the catalog.", catalog: `${baseUrl}/` }, 404));

  return app;
}
