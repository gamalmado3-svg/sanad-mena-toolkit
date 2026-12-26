import { createApp, DEFAULT_FACILITATOR, DEFAULT_PAY_TO } from "./app.ts";
import { NETWORK } from "./openapi.ts";

export interface Env {
  X402_PAY_TO?: string;
  X402_FACILITATOR_URL?: string;
  X402_NETWORK?: string;
  PUBLIC_BASE_URL?: string;
}

/**
 * A fresh app (and therefore fresh payment middleware state) is created per request so that no
 * pending init promise is shared across Workers request contexts ("promise created by a request
 * that has since ended"). Resolved facilitator capabilities are cached in app.ts.
 */
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const baseUrl = (env.PUBLIC_BASE_URL || new URL(request.url).origin).replace(/\/+$/, "");
    const payTo = env.X402_PAY_TO || DEFAULT_PAY_TO;
    const facilitatorUrl = env.X402_FACILITATOR_URL || DEFAULT_FACILITATOR;
    const network = env.X402_NETWORK || NETWORK;
    const app = createApp({ baseUrl, payTo, facilitatorUrl, network });
    return app.fetch(request, env, ctx);
  },
};
