/**
 * Checks a company AI key and the chosen models with the provider. Answers
 * with Shiba's own sentences only: provider text can hold parts of a key.
 */
import { ORG_MODEL_PROVIDER_LABELS, type OrgModelProvider } from "@shiba/shared";

/** Fixed hosts, so an environment variable can never send a company key elsewhere. */
export const ORG_PROVIDER_BASE_URLS: Readonly<Record<OrgModelProvider, string>> = {
  anthropic: "https://api.anthropic.com/v1",
  openai: "https://api.openai.com/v1",
  google: "https://generativelanguage.googleapis.com/v1beta",
  openrouter: "https://openrouter.ai/api/v1",
  xai: "https://api.x.ai/v1",
};

const PROBE_TIMEOUT_MS = 8_000;

function authHeaders(provider: OrgModelProvider, apiKey: string): Record<string, string> {
  if (provider === "anthropic") return { "x-api-key": apiKey, "anthropic-version": "2023-06-01" };
  if (provider === "google") return { "x-goog-api-key": apiKey };
  return { authorization: `Bearer ${apiKey}` };
}

export interface KeyProbeResult {
  ok: boolean;
  message: string;
}

export async function probeOrgModelKey(
  provider: OrgModelProvider,
  apiKey: string,
  models: readonly string[],
): Promise<KeyProbeResult> {
  const label = ORG_MODEL_PROVIDER_LABELS[provider];
  const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
  // A redirect could carry the key to another host, so it is never followed.
  const get = (path: string) =>
    fetch(`${ORG_PROVIDER_BASE_URLS[provider]}/${path}`, {
      headers: authHeaders(provider, apiKey),
      redirect: "manual",
      signal,
    });

  try {
    const key = await get(provider === "openrouter" ? "key" : "models");
    await key.body?.cancel();
    const refused = refusal(provider, label, key.status);
    if (refused) return { ok: false, message: refused };

    const missing: string[] = [];
    const wanted = [...new Set(models)];
    if (provider === "openrouter" && wanted.length > 0) {
      // Lists only what this account's own privacy and provider rules allow.
      const list = await get("models/user?limit=1000");
      if (!list.ok) return { ok: false, message: `${label} could not check the model. Try again in a minute.` };
      const ids = new Set(
        ((await list.json()) as { data: { id: string }[] }).data.map((model) => model.id),
      );
      // The list leaves out routing suffixes such as ":nitro".
      missing.push(...wanted.filter((id) => !ids.has(id) && !ids.has(id.split(":")[0] ?? id)));
    } else {
      for (const id of wanted) {
        const found = await get(`models/${provider === "google" ? id.replace(/^models\//, "") : id}`);
        await found.body?.cancel();
        if (found.status === 404) missing.push(id);
        else if (!found.ok) return { ok: false, message: `${label} could not check the model. Try again in a minute.` };
      }
    }
    if (missing.length > 0) {
      return { ok: false, message: `The key works, but ${label} does not offer ${missing.join(" or ")} for it. Choose another model.` };
    }
    return { ok: true, message: wanted.length > 0 ? `${label} accepted the key and the models.` : `${label} accepted the key.` };
  } catch {
    // The error can name the request and its headers, so it is not shown or logged.
    return { ok: false, message: `${label} did not answer. Try again in a minute.` };
  }
}

function refusal(provider: OrgModelProvider, label: string, status: number): string | null {
  if (status >= 200 && status < 300) return null;
  // Google and xAI answer 400, not 401, to a key they do not know.
  if (status === 401 || (status === 400 && (provider === "google" || provider === "xai"))) {
    return `${label} refused this key. Check that you copied all of it.`;
  }
  if (status === 403) return `${label} refused this key, or the key may not read the model list.`;
  if (status === 402) return `The ${label} account is out of credit.`;
  if (status === 429) return `${label} is busy, or the account reached its limit. Try again in a minute.`;
  return `${label} could not check the key. Try again in a minute.`;
}
