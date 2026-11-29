import { randomUUID } from "node:crypto";
import { createRuntime } from "../src/runtime.js";
import { seedDemo } from "../src/demo.js";
import { validTz } from "../src/lib/time.js";

const userId = process.argv[2] ?? "demo";
const tz = validTz(process.argv[3] ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
const rt = createRuntime();
const added = seedDemo(rt.store, userId, new Date(), tz, randomUUID);
console.log(`Seeded ${added} demo exchanges for user "${userId}". Open http://localhost:${rt.cfg.port}/?user=${userId}`);
