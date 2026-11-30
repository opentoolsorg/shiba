import { Shiba } from "@shiba/sdk";

/** Same-origin dashboard client. No API key: the Worker's session cookie is the credential. */
export const shiba = new Shiba({
  baseUrl: "",
  fetch: (input, init) => globalThis.fetch(input, init),
});
