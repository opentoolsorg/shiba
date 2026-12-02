import { Shiba, ShibaApiError, type FetchLike } from "@shiba/sdk";
import {
  credentialsNeedRefresh,
  normalizeBaseUrl,
  pairingCodeFromInput,
  parsePairingResponse,
  parseRefreshResponse,
  storedCredentialsFromTokenResponse,
  type StoredDeviceCredentials,
} from "./credentials";
import type { DeviceCredentialStore } from "./store";

export class DeviceSessionRevokedError extends Error {
  constructor() {
    super("This device is no longer authorized. Pair it again from the dashboard.");
    this.name = "DeviceSessionRevokedError";
  }
}

function isRevocation(error: unknown): boolean {
  return error instanceof ShibaApiError && (error.status === 401 || error.status === 403);
}

function responseParseError(): Error {
  return new Error("The deployment returned a device credential response this app could not verify.");
}

export async function redeemPairingCode(input: {
  baseUrl: string;
  pairingInput: string;
  deviceName: string;
  platform: "ios" | "android" | "web" | "desktop" | "unknown";
  fetch?: FetchLike;
}): Promise<StoredDeviceCredentials> {
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  const deviceName = input.deviceName.trim();
  if (!deviceName) throw new Error("Name this device so you can revoke it later.");
  const code = pairingCodeFromInput(input.pairingInput);
  const client = new Shiba({ baseUrl, fetch: input.fetch });
  let parsed: ReturnType<typeof parsePairingResponse>;
  try {
    parsed = parsePairingResponse(
      await client.devices.pair({
        code,
        deviceName,
        platform: input.platform,
      }),
    );
  } catch (error) {
    if (error instanceof ShibaApiError) throw error;
    throw responseParseError();
  }
  return storedCredentialsFromTokenResponse(baseUrl, parsed);
}

/** Owns rotation before authenticated calls. Concurrent callers share one refresh so a predecessor token is never replayed. */
export class MobileDeviceSession {
  #credentials: StoredDeviceCredentials;
  #refreshing: Promise<StoredDeviceCredentials> | null = null;
  readonly client: Shiba;
  readonly store: DeviceCredentialStore;
  readonly fetchImpl?: FetchLike;
  readonly onRevoked?: () => void;

  constructor(input: {
    credentials: StoredDeviceCredentials;
    store: DeviceCredentialStore;
    fetch?: FetchLike;
    onRevoked?: () => void;
  }) {
    this.#credentials = input.credentials;
    this.store = input.store;
    this.fetchImpl = input.fetch;
    this.onRevoked = input.onRevoked;
    this.client = new Shiba({
      baseUrl: input.credentials.baseUrl,
      fetch: this.authenticatedFetch,
    });
  }

  get credentials(): StoredDeviceCredentials {
    return this.#credentials;
  }

  async ensureFresh(now = Date.now()): Promise<StoredDeviceCredentials> {
    if (!credentialsNeedRefresh(this.#credentials, now)) return this.#credentials;
    this.#refreshing ??= this.refreshOnce();
    return this.#refreshing;
  }

  async refreshOnce(): Promise<StoredDeviceCredentials> {
    try {
      const refreshClient = new Shiba({
        baseUrl: this.#credentials.baseUrl,
        fetch: this.fetchImpl,
      });
      let parsed: ReturnType<typeof parseRefreshResponse>;
      try {
        parsed = parseRefreshResponse(await refreshClient.devices.refresh(this.#credentials.refreshToken));
      } catch (error) {
        if (error instanceof ShibaApiError) throw error;
        throw responseParseError();
      }
      const rotated = storedCredentialsFromTokenResponse(this.#credentials.baseUrl, parsed);
      await this.store.write(rotated);
      this.#credentials = rotated;
      return rotated;
    } catch (error) {
      if (isRevocation(error)) {
        await this.store.clear();
        this.onRevoked?.();
        throw new DeviceSessionRevokedError();
      }
      throw error;
    } finally {
      this.#refreshing = null;
    }
  }

  readonly authenticatedFetch: FetchLike = async (input, init) => {
    const credentials = await this.ensureFresh();
    const headers = new Headers(init?.headers);
    headers.set("authorization", `Bearer ${credentials.accessToken}`);
    return (this.fetchImpl ?? globalThis.fetch.bind(globalThis))(input, { ...init, headers });
  };

  /** Revocation is authoritative before local cleanup; 401/404 mean the server-side credential is already gone. */
  async revokeAndForget(): Promise<void> {
    try {
      await this.client.devices.revoke(this.#credentials.device.deviceId);
    } catch (error) {
      const alreadyGone =
        error instanceof DeviceSessionRevokedError ||
        (error instanceof ShibaApiError && (error.status === 401 || error.status === 404));
      if (!alreadyGone) throw error;
    }
    await this.store.clear();
  }
}
