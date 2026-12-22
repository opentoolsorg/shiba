import type { EmployeeAccessLevel } from "./governance.js";

/**
 * Where AI employees work outside their own chat. A surface is one such place.
 * Slack is the only one today. Another place adds its name to this list.
 */
export const EMPLOYEE_SURFACES = ["slack"] as const;
export type EmployeeSurfaceName = (typeof EMPLOYEE_SURFACES)[number];

/** One place where people reach the employee. */
export interface EmployeeSurfacePlace {
  surface: EmployeeSurfaceName;
  /** `app` is the employee's own app. `channel` is one channel of the shared app. */
  kind: "app" | "channel";
  /** The company's own name for its workspace there. */
  workspaceName: string | null;
  /** The name of a public channel. A private or unchecked channel has no name here. */
  channelName: string | null;
  /** Why the last message got no answer. Only people who manage the employee get it. */
  problem: string | null;
}

export interface EmployeeSurfaceSummary {
  employeeId: string;
  /** What the reader may do with this employee. */
  access: EmployeeAccessLevel;
  places: EmployeeSurfacePlace[];
  lastAnswerAt: number | null;
  /** Threads with a message in the last days, without direct messages. Only a manager's number has private channels. */
  recentThreads: number;
}

/** GET /api/custom-agents/surfaces */
export interface EmployeeSurfacesOverview {
  /** The number of days that `recentThreads` covers. */
  days: number;
  employees: EmployeeSurfaceSummary[];
  /** True when some employees could not be checked. They are missing from the list. */
  incomplete: boolean;
}

export interface EmployeeSurfaceConversation {
  id: string;
  surface: EmployeeSurfaceName;
  /** The public channel, such as `#support`. */
  placeName: string;
  startedBy: string | null;
  /** The start of the first message. */
  opening: string;
  messageCount: number;
  lastAt: number;
}

/** GET /api/custom-agents/:id/surfaces/:surface/conversations */
export interface EmployeeSurfaceConversations {
  /** Public channels only, newest first. */
  conversations: EmployeeSurfaceConversation[];
  /** Conversations in channels that are private or not checked: a number and a time, and nothing else. */
  hidden: { count: number; lastAt: number | null };
}

export interface EmployeeSurfaceMessage {
  id: string;
  from: "person" | "employee";
  /** The person's name. The employee has none here, because the reader knows it. */
  name: string | null;
  text: string;
  at: number;
}

/** GET /api/custom-agents/:id/surfaces/:surface/conversations/:conversationId */
export interface EmployeeSurfaceTranscript {
  id: string;
  surface: EmployeeSurfaceName;
  placeName: string;
  messages: EmployeeSurfaceMessage[];
  /** True when older messages are left out. */
  truncated: boolean;
}
