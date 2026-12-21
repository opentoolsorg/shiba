export type ConnectorErrorCode = "not_configured" | "auth_expired" | "forbidden" | "rate_limited" | "unavailable" | "cancelled" | "revocation_pending";

export class ConnectorProviderError extends Error {
  constructor(message: string, readonly code: ConnectorErrorCode = "unavailable", readonly status = 503, readonly revocationJobId?: string,
    /** HTTP status of the provider's own answer. Absent when no answer arrived. */
    readonly upstreamStatus?: number) {
    super(message);
    this.name = "ConnectorProviderError";
  }
}

/** True when the provider answered with a refusal. 408 and 409 can describe a request that still runs. */
export function isProviderRefusal(error: unknown): boolean {
  const status = error instanceof ConnectorProviderError ? error.upstreamStatus : undefined;
  return status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 409;
}
