export function validateSandboxImage(image: string | undefined, account: string | undefined) {
  if (image && (!account || !/^[a-f0-9]{32}$/.test(account) || !image.startsWith(`registry.cloudflare.com/${account}/`))) {
    throw new Error("SANDBOX_IMAGE must belong to CLOUDFLARE_ACCOUNT_ID in registry.cloudflare.com");
  }
  if (image && !/@sha256:[a-f0-9]{64}$/.test(image)) {
    throw new Error("SANDBOX_IMAGE must end with its digest, @sha256:<64 hex characters>; Wrangler refuses a tag");
  }
}

/** Pure preflight: run before the first Cloudflare change. */
export function deploymentConfig(
  env: Record<string, string | undefined>,
  { isLiveStage, workerName, liveHost, keptSecrets = [] }: {
    isLiveStage: boolean; workerName: string; liveHost: string;
    /** Secrets that the Worker already has. A deploy keeps them, so `.env` can leave them out. */
    keptSecrets?: readonly string[];
  },
) {
  const hasSecret = (name: string) => Boolean(env[name]?.trim()) || keptSecrets.includes(name);
  if (env.SHIBA_DEPLOY_STAGE !== undefined && !/^[a-z][a-z0-9-]*$/.test(env.SHIBA_DEPLOY_STAGE)) {
    throw new Error("SHIBA_DEPLOY_STAGE must contain lowercase letters, digits and hyphens, starting with a letter");
  }
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  if (!account || !/^[a-f0-9]{32}$/.test(account)) {
    throw new Error("Set an explicit CLOUDFLARE_ACCOUNT_ID (32 lowercase hex characters)");
  }
  validateSandboxImage(env.SANDBOX_IMAGE, account);
  const subdomain = env.WORKERS_SUBDOMAIN?.trim();
  if (subdomain && !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain)) {
    throw new Error("WORKERS_SUBDOMAIN must be one lowercase DNS label");
  }
  if (!isLiveStage && !subdomain) throw new Error("Preview stages require WORKERS_SUBDOMAIN");
  const deployPhase = env.SHIBA_DEPLOY_PHASE ?? "open";
  if (!["locked", "access", "open"].includes(deployPhase)) {
    throw new Error("SHIBA_DEPLOY_PHASE must be one of locked, access, open");
  }
  const selfHost = env.SHIBA_SELF_HOST === "1";
  const workersDevHost = subdomain ? `${workerName}.${subdomain}.workers.dev` : "";
  const workerHost = isLiveStage ? (selfHost ? env.WORKER_HOSTNAME?.trim() ?? "" : liveHost) : workersDevHost;
  if (!isLiveStage && env.WORKER_HOSTNAME && env.WORKER_HOSTNAME !== workerHost) {
    throw new Error("WORKER_HOSTNAME must match the selected stage's public hostname");
  }
  if (isLiveStage && !selfHost && env.WORKER_HOSTNAME !== liveHost) {
    throw new Error("Live deployment requires explicit WORKER_HOSTNAME matching the checked-in custom domain");
  }
  if (isLiveStage && selfHost) {
    if (!workerHost) throw new Error("Self-hosted live deployment requires explicit WORKER_HOSTNAME");
    if (!/^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/.test(workerHost) || workerHost.includes("..")) {
      throw new Error("WORKER_HOSTNAME must be a lowercase DNS hostname");
    }
    if (workerHost.endsWith(".workers.dev") && workerHost !== workersDevHost) {
      throw new Error("A workers.dev WORKER_HOSTNAME must match <worker>.<WORKERS_SUBDOMAIN>.workers.dev");
    }
  }
  if (env.BETTER_AUTH_URL && env.BETTER_AUTH_URL !== `https://${workerHost}`) {
    throw new Error("BETTER_AUTH_URL must match the selected stage's HTTPS origin");
  }
  const accessEmails = (env.ACCESS_EMAILS ?? "").split(",").map((email) => email.trim()).filter(Boolean);
  if (accessEmails.some((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    throw new Error("ACCESS_EMAILS must contain email addresses");
  }
  const accessEnabled = accessEmails.length > 0;
  // Access bindings must come only from the application created for this stage.
  if (env.ACCESS_AUD || (env.REQUIRE_ACCESS && (!accessEnabled || env.REQUIRE_ACCESS !== "1"))) {
    throw new Error("Do not override ACCESS_AUD or REQUIRE_ACCESS; configure managed Access with ACCESS_EMAILS");
  }
  if (env.BETTER_AUTH_SECRET && env.BETTER_AUTH_SECRET.length < 32) {
    throw new Error("BETTER_AUTH_SECRET must contain at least 32 characters");
  }
  const betterAuthEnabled = hasSecret("BETTER_AUTH_SECRET") && (hasSecret("BETTER_AUTH_BOOTSTRAP_TOKEN") || hasSecret("BETTER_AUTH_OWNER_EMAIL"));
  if (isLiveStage && !accessEnabled && !betterAuthEnabled) {
    throw new Error("Public stages require managed Access or BETTER_AUTH_SECRET with a bootstrap token or owner email");
  }
  if (env.BETTER_AUTH_OWNER_EMAIL && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(env.BETTER_AUTH_OWNER_EMAIL)) {
    throw new Error("BETTER_AUTH_OWNER_EMAIL must be an email address");
  }
  // M06 release-N deploy check: without INTERNAL_SIGNING_KEY the child
  // dispatch seal still falls back to MODEL_CREDENTIAL_KEY (dual-verify
  // window). Warn, don't fail — the dedicated key turns mandatory next
  // release, when the legacy verify path is removed.
  if (!hasSecret("INTERNAL_SIGNING_KEY")) {
    console.warn(
      "deploy: INTERNAL_SIGNING_KEY is unset — child dispatch signing falls " +
        "back to MODEL_CREDENTIAL_KEY and legacy seals stay accepted. Set " +
        "the secret to finish the signing-key split.",
    );
  }
  return {
    workerHost,
    accessEnabled,
    accessEmails,
    openDashboard: !isLiveStage && !accessEnabled && !betterAuthEnabled,
    usesWorkersDev: isLiveStage ? selfHost && workerHost === workersDevHost : true,
    deployPhase,
  };
}
