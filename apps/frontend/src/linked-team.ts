/**
 * The ready team that a person chose on the website: /app/?access=request&team=agencies.
 * This browser keeps the choice through the sign-in or the invitation, until the setup card on Home gets an answer.
 */
import { type BusinessType, OFFERED_BUSINESS_TYPES } from "@shiba/shared";

const KEY = "shiba:linked-team";
/** An answer to a request for access can take some days. After this, the choice is too old to open by itself. */
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
/** The choice of this visit when the browser refuses to store it, so an older stored one does not take its place. */
let unstored: BusinessType | undefined;
const offered = (value: unknown) => OFFERED_BUSINESS_TYPES.find((type) => type === value);

/** Reads the team in the address, and keeps it for after the sign-in. */
export function keepLinkedTeam(): BusinessType | undefined {
  if (typeof window === "undefined") return undefined;
  const type = offered(new URLSearchParams(window.location.search).get("team"));
  if (!type) return undefined;
  try {
    localStorage.setItem(KEY, JSON.stringify({ type, at: Date.now() }));
    unstored = undefined;
  } catch {
    unstored = type;
  }
  return type;
}

export function linkedTeam(): BusinessType | undefined {
  if (unstored) return unstored;
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? "null") as { type?: unknown; at?: unknown } | null;
    return typeof kept?.at === "number" && Date.now() - kept.at < MAX_AGE_MS ? offered(kept.type) : undefined;
  } catch {
    return undefined;
  }
}

export function forgetLinkedTeam(): void {
  unstored = undefined;
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}
