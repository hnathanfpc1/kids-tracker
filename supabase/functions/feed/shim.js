// The shared schedule code (core.js, acts.js) is written for the browser and hangs itself on `window`.
// This runs first so the same files load unchanged in the Edge Function (Deno) and in the tests (Node).
globalThis.window = globalThis;
if (!globalThis.navigator) globalThis.navigator = { userAgent: "" };
