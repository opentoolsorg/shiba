export type ConnectorErrorCode = "not_configured" | "auth_expired" | "forbidden" | "rate_limited" | "unavailable" | "cancelled" | "revocation_pending";

export class ConnectorProviderError extends Error {
  constructor(message: string, readonly code: ConnectorErrorCode = "unavailable", readonly status = 503, readonly revocationJobId?: string) {
    super(message);
    this.name = "ConnectorProviderError";
  }
}
