const MESSAGES: Record<string, string> = {
  destination_not_trusted: "This server's host is not on the operator's trusted list. Ask the deployment operator to add its exact hostname.",
  invalid_endpoint: "Enter a public HTTPS endpoint on the default port, without credentials or a query string.",
  schema_invalid: "A tool schema from this server is outside what Shiba can review safely: an unsupported keyword such as anyOf or pattern, an unrecognised $schema dialect, or an oversized schema. Nothing was enabled.",
  redirect_rejected: "The server redirected the request. Shiba never follows redirects; register the final endpoint instead.",
  auth_reference_missing: "The named Worker credential reference has no value on this deployment. The operator must provision it.",
  invalid_credential_reference: "Credential references look like MCP_CREDENTIAL_NAME and name a Worker secret.",
  oauth_client_not_configured: "OAuth sign-in for this server needs a client registration from the deployment operator.",
  oauth_discovery_failed: "The server's OAuth discovery did not respond with usable metadata.",
  oauth_token_exchange_failed: "The provider rejected the sign-in exchange. Start the sign-in again.",
  server_not_found: "This server is no longer connected. Register it again to reconnect.",
  server_limit: "The server limit for this account is reached. Disconnect one first.",
  external_mcp_unavailable: "The server could not be reached or did not complete the MCP handshake. Check the endpoint and try again.",
};

export function externalMcpErrorMessage(code: string | undefined, fallback: string): string {
  return (code && MESSAGES[code]) || code || fallback;
}
