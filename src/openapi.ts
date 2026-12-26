import { OPS, SERVICE, inputSchemaFor, type OpSpec } from "./ops.ts";

export const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const NETWORK = "eip155:8453";

const ERROR_SCHEMA = {
  type: "object",
  properties: { error: { type: "string" }, message: { type: "string" } },
  required: ["error", "message"],
};

const PAYMENT_REQUIRED_SCHEMA = {
  type: "object",
  description: "x402 v2 challenge. The base64-encoded JSON payment requirements are in the PAYMENT-REQUIRED response header; the body is empty or an error object.",
};

function stripDescription(schema: Record<string, unknown>): Record<string, unknown> {
  const { description: _d, ...rest } = schema;
  return rest;
}

export function paymentInfo(op: OpSpec) {
  return {
    price: { mode: "fixed", currency: "USD", amount: op.priceAmount },
    protocols: [{ x402: {} }],
  };
}

function responsesFor(op: OpSpec) {
  return {
    "200": {
      description: "Successful JSON result (settled via x402 after a 2xx response)",
      content: { "application/json": { schema: op.outputSchema, example: op.exampleOutput } },
    },
    "400": {
      description: "Invalid input. Validation runs after payment middleware; a 4xx response is not settled, so the buyer is not charged.",
      content: { "application/json": { schema: ERROR_SCHEMA } },
    },
    "402": {
      description: "Payment Required. Returns a PAYMENT-REQUIRED header containing base64-encoded x402 v2 payment requirements (USDC on Base, eip155:8453).",
      headers: { "PAYMENT-REQUIRED": { description: "Base64-encoded x402 v2 PaymentRequired JSON", schema: { type: "string" } }, "EXTENSION-RESPONSES": { description: "Optional facilitator extension results (bazaar cataloging)", schema: { type: "string" } } },
      content: { "application/json": { schema: PAYMENT_REQUIRED_SCHEMA } },
    },
  };
}

export function buildOpenApi(baseUrl: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of OPS) {
    const item = (paths[op.path] ??= {});
    if (op.methods.includes("GET")) {
      item.get = {
        operationId: op.slug,
        summary: op.title,
        description: op.description,
        tags: [op.tag],
        security: [{ x402: [] }],
        "x-payment-info": paymentInfo(op),
        parameters: Object.entries(op.params).map(([name, schema]) => ({
          name,
          in: "query",
          required: op.required.includes(name),
          description: schema.description,
          schema: stripDescription(schema),
          ...(op.exampleInput[name] !== undefined ? { example: op.exampleInput[name] } : {}),
        })),
        responses: responsesFor(op),
      };
    }
    if (op.methods.includes("POST")) {
      item.post = {
        operationId: `${op.slug}_post`,
        summary: `${op.title} (JSON body)`,
        description: op.description,
        tags: [op.tag],
        security: [{ x402: [] }],
        "x-payment-info": paymentInfo(op),
        requestBody: {
          required: true,
          content: { "application/json": { schema: inputSchemaFor(op), example: op.exampleInput } },
        },
        responses: responsesFor(op),
      };
    }
  }

  paths["/health"] = {
    get: {
      operationId: "health",
      summary: "Health check (free)",
      security: [],
      responses: { "200": { description: "Service is healthy", content: { "application/json": { schema: { type: "object", properties: { status: { type: "string" }, service: { type: "string" }, version: { type: "string" }, time: { type: "string" } }, required: ["status"] } } } } },
    },
  };
  paths["/"] = {
    get: {
      operationId: "catalog",
      summary: "Machine-readable catalog of paid and free endpoints (free)",
      security: [],
      responses: { "200": { description: "Catalog JSON", content: { "application/json": { schema: { type: "object" } } } } },
    },
  };
  paths["/llms.txt"] = {
    get: {
      operationId: "llms_txt",
      summary: "Plain-text usage guide for AI agents (free)",
      security: [],
      responses: { "200": { description: "Markdown/text guide", content: { "text/plain": { schema: { type: "string" } } } } },
    },
  };

  return {
    openapi: "3.1.0",
    info: {
      title: SERVICE.name,
      version: SERVICE.version,
      description: SERVICE.description,
      "x-guidance":
        "Paid endpoints use x402 v2 on Base mainnet (eip155:8453) with USDC. Call an endpoint without payment: the 402 response carries a base64 JSON challenge in the PAYMENT-REQUIRED header. Retry the same request with a PAYMENT-SIGNATURE header holding a signed USDC authorization for the exact amount (any x402 v2 client such as @x402/fetch does this automatically). Prefer POST with a JSON body for long text; GET accepts the same fields as query parameters. Validation errors return 4xx and are never settled, so you are not charged for bad input. Start with GET / for the catalog or GET /llms.txt for examples.",
      contact: { email: SERVICE.contactEmail, name: "Sanad" },
    },
    servers: [{ url: baseUrl, description: "Production (Cloudflare Workers)" }],
    components: {
      securitySchemes: {
        x402: {
          type: "apiKey",
          in: "header",
          name: "PAYMENT-SIGNATURE",
          description: "x402 v2 payment payload (base64 JSON). Unpaid requests receive HTTP 402 with a PAYMENT-REQUIRED header.",
        },
      },
      schemas: { Error: ERROR_SCHEMA, PaymentRequired: PAYMENT_REQUIRED_SCHEMA },
    },
    paths,
  };
}
