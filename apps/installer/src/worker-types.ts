export interface DurableObjectStorageLike {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean>;
  setAlarm(scheduledTime: number | Date): Promise<void>;
  deleteAlarm(): Promise<void>;
  getAlarm(): Promise<number | null>;
}

export interface DurableObjectStateLike {
  storage: DurableObjectStorageLike;
  waitUntil(promise: Promise<unknown>): void;
}

export interface DurableObjectIdLike {
  toString(): string;
}

export interface DurableObjectNamespaceLike {
  idFromName(name: string): DurableObjectIdLike;
  get(id: DurableObjectIdLike): {
    fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>;
  };
}

export interface InstallerEnv {
  INSTALLER_TOKEN_KEY?: string;
  INSTALLER_SESSIONS?: DurableObjectNamespaceLike;
  ASSETS?: { fetch(input: Request | string): Promise<Response> | Response };
  CLOUDFLARE_OAUTH_CLIENT_ID?: string;
  CLOUDFLARE_OAUTH_CLIENT_SECRET?: string;
  CLOUDFLARE_OAUTH_TOKEN_AUTH_METHOD?: string;
  CLOUDFLARE_OAUTH_REDIRECT_URI?: string;
  CLOUDFLARE_OAUTH_SCOPES?: string;
  CLOUDFLARE_OAUTH_ISSUER?: string;
  CLOUDFLARE_OAUTH_AUTHORIZE_URL?: string;
  CLOUDFLARE_OAUTH_TOKEN_URL?: string;
  CLOUDFLARE_OAUTH_REVOKE_URL?: string;
  CLOUDFLARE_OAUTH_JWKS_URL?: string;
  CLOUDFLARE_API_BASE_URL?: string;
  INSTALLER_ARTIFACT_MANIFEST_URL?: string;
  INSTALLER_ARTIFACT_URL_ALLOWLIST?: string;
  INSTALLER_SESSION_TTL_SECONDS?: string;
  [key: string]: unknown;
}

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}
