import { serve } from "@hono/node-server";
import { missingKeys } from "./config.js";
import { createApp } from "./http/app.js";
import { createRuntime } from "./runtime.js";

const rt = createRuntime();
const app = createApp(rt);

serve({ fetch: app.fetch, port: rt.cfg.port }, (info) => {
  console.log(`Mnemorgue is running at http://localhost:${info.port}`);
  const missing = missingKeys(rt.cfg);
  if (missing.length) console.log(`Missing ${missing.join(", ")}. Copy .env.example to .env and fill them in.`);
});
