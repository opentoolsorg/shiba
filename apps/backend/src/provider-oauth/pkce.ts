/** PKCE helpers for provider OAuth (S256). */
import { bytesToBase64Url } from "../agent-host-crypto.js";

export function randomBase64Url(byteLength: number): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(byteLength)));
}

export async function pkceChallengeS256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return bytesToBase64Url(new Uint8Array(digest));
}

export async function generatePkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomBase64Url(32);
  const challenge = await pkceChallengeS256(verifier);
  return { verifier, challenge };
}
