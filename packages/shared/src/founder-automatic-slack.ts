/** Limits and consent text that the Stripe and reconciliation Slack reports share. */
export const AUTOMATIC_SLACK_MAX_TTL_MS = 28 * 86_400_000;
export const AUTOMATIC_SLACK_AUDIENCE_CONSENT =
  "all-current-and-future-people-with-access-to-selected-slack-channel-thread" as const;
