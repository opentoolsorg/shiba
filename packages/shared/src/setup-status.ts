/** Setup-status channel wire facts shared by the Worker and dashboard. */
export type ChannelLocalSetupState = "configured" | "partial" | "missing" | "unknown";

/**
 * Deployment-local channel setup facts. `live` is deliberately narrow: setup
 * status does not prove Slack API access or email delivery, so these lanes
 * report `unverified` rather than implying a live connection from local state.
 */
export interface ChannelSetupStatuses {
  slack: {
    localConfiguration: Exclude<ChannelLocalSetupState, "unknown">;
    liveConnection: "unverified";
    credentialValuesPresent: boolean;
    approversConfigured: boolean;
    missingPieces: string[];
    requirements: ["slack-app-credentials"];
  };
  email: {
    localConfiguration: ChannelLocalSetupState;
    liveDelivery: "unverified";
    registeredMailboxes: number | null;
    registeredTaskMailbox: boolean;
    intakeConfigured: boolean;
    outboundConfigured: boolean;
    missingPieces: string[];
    requirements: ["registered-mailbox", "cloudflare-email-routing"];
  };
}
