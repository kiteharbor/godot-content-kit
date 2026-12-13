// Cloudflare Worker entry. The page (the built Angular app) is served as Workers static assets
// with the headers in public/_headers; wrangler.toml runs this Worker first only for /api/*, so
// everything else normally never reaches it. Should it, the request goes to the assets as well.

import { createApp } from "./app.ts";
import type { Env } from "./auth.ts";

/** The Worker's bindings: its settings and the static page. */
export type WorkerEnv = Env & { ASSETS: Fetcher };

const app = createApp();

export default {
  fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/api/")) return app.fetch(request, env, ctx);
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<WorkerEnv>;
