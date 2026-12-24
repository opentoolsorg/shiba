/** The longest text each field of the "Ask for access" form takes. */
export const ACCESS_REQUEST_LIMITS = { email: 254, name: 100, company: 100, note: 500 } as const;

/** Answers to "How did you hear about Shiba?". The answer goes into the note, so the owner reads it with the request. */
export const HEARD_FROM = ["GitHub", "Product Hunt", "Hacker News", "A search", "An AI assistant", "Social media", "A friend or colleague", "Something else"] as const;

/** One person who asked for access. Only the first account of the deployment can read it. */
export interface AccessRequest {
  id: string;
  email: string;
  name: string | null;
  company: string;
  note: string | null;
  createdAt: number;
  /** Null while the request waits for an answer. */
  invitedAt: number | null;
}

export interface AccessRequestList {
  /** Oldest first, and without people who joined. */
  requests: AccessRequest[];
  /** True when more requests wait than the list holds. */
  more: boolean;
}

/** The reply to an invitation. */
export interface AccessRequestInvited {
  request: AccessRequest;
  workspaceName: string;
  /** Goes into the URL fragment of the invitation link. Returned once. */
  token: string;
  /** False when no mail went out, so the inviter has to share the link. */
  emailed: boolean;
}
