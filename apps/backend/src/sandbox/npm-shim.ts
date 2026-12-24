/**
 * Vitest / Node resolution shim for imports that still target
 * `@cloudflare/sandbox` (mostly test mocks). Production code imports
 * `./ports/sandbox/client.js` directly.
 */
export { getSandbox } from "./client.js";
export { proxyToSandbox } from "./proxy.js";

/** Removed in SDK 1.0. The Worker entry (src/index.ts) still exports this empty class. */
export class ContainerProxy {}
