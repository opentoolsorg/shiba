import type { ImportantActionReason } from "./workspace-integrations.js";

const REASONS: Record<ImportantActionReason, string> = {
  money: "This can move money, change a price or change a campaign.",
  delete: "This can delete or cancel something, and you may not be able to undo it.",
  bulk: "This can change many items at once.",
  access: "This can change who or what has access.",
  free_form: "This runs a free-form command that can change data.",
  message: "This can send a message to a person.",
};

/** The name of each kind, the same in the settings and in Slack. */
export const IMPORTANT_ACTION_LABELS: Record<ImportantActionReason, string> = {
  money: "Money",
  delete: "Delete and cancel",
  bulk: "Many at once",
  access: "Access",
  free_form: "Free-form commands",
  message: "Messages to people",
};

/** Why this request waits for a person also when the employee is on Auto. */
export function importantActionCopy(reason: ImportantActionReason): string {
  return `${REASONS[reason]} A person must approve it.`;
}
