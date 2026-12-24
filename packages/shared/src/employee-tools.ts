/** The native tools that a person can allow for an employee. The Worker registers each one, and the dashboard offers each one. */
export const EMPLOYEE_TOOL_NAMES = [
  "integrations.search_actions", "integrations.execute", "gmail_read", "run_status", "queue_run", "send_email",
  "knowledge_search", "knowledge_read", "notes_list", "notes_read", "notes_write",
  "tasks_list", "tasks_create", "tasks_update", "tasks_comment", "publish_page",
  "browser_open", "browser_read", "browser_snapshot", "browser_screenshot", "browser_click", "browser_type", "browser_run_steps", "browser_close",
] as const;
export type EmployeeToolName = (typeof EMPLOYEE_TOOL_NAMES)[number];
