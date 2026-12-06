// Pre-deploy guard: Alchemy replaces the Worker's whole secret set, so a CI
// deploy whose environment lacks a secret that is live today would delete it.
// Lists the live secret names (never values) and fails when any is unset here.
import { pathToFileURL } from "node:url";

export function missingLiveSecrets(liveNames, env) {
  return liveNames.filter((name) => !env[name]);
}

async function liveSecretNames({ accountId, token, worker }) {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts/${worker}/secrets`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json();
  if (!res.ok || !body.success) throw new Error(`Could not list secrets for ${worker}: HTTP ${res.status} ${JSON.stringify(body.errors ?? [])}`);
  return body.result.map((secret) => secret.name);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: token, ALCHEMY_STAGE: stage } = process.env;
  if (!accountId || !token) throw new Error("CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required");
  const worker = stage === "dogfood" ? "shiba-ai-coworker-dogfood" : "shiba-ai-coworker";
  const missing = missingLiveSecrets(await liveSecretNames({ accountId, token, worker }), process.env);
  if (missing.length) {
    console.error(`Refusing to deploy ${worker}: these live secrets are not set in this job and would be deleted: ${missing.join(", ")}`);
    console.error("Add them as GitHub secrets and map them in .github/workflows/deploy-worker.yml.");
    process.exit(1);
  }
  console.log(`All live secrets of ${worker} are present.`);
}
