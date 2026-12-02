/**
 * Single-process mode: API server + both workers in ONE Node process.
 *
 * Used for small deployments (Render free tier: one web service, no background workers, no shared disk).
 * Because the API and the index worker are the same process, uploads/ is shared automatically.
 * To scale out later, run `npm run server` and `npm run worker` as separate services instead.
 */
import "./worker.js";
import "./server.js";
