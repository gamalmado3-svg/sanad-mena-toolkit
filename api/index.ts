// Vercel (Node runtime) entry — fallback host if Cloudflare is unavailable.
// Deploy: connect this `app/` folder to a Vercel Hobby project, set env vars
// PUBLIC_BASE_URL=https://<project>.vercel.app, X402_PAY_TO, X402_FACILITATOR_URL, X402_NETWORK.
import { handle } from "hono/vercel";
import { createApp, DEFAULT_FACILITATOR, DEFAULT_PAY_TO } from "../src/app.ts";
import { NETWORK } from "../src/openapi.ts";

export const config = { runtime: "nodejs" };

const baseUrl = (process.env.PUBLIC_BASE_URL || "https://sanad-mena-toolkit.vercel.app").replace(/\/+$/, "");
const app = createApp({
  baseUrl,
  payTo: process.env.X402_PAY_TO || DEFAULT_PAY_TO,
  facilitatorUrl: process.env.X402_FACILITATOR_URL || DEFAULT_FACILITATOR,
  network: process.env.X402_NETWORK || NETWORK,
});

export default handle(app);
