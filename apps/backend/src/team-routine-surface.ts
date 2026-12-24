/**
 * One run of a team routine, from the employee's side.
 *
 * It checks the routine, the employee and the responsible person again just
 * before the work, and saves the answer as the result of the run. The run has no
 * tool actor, so the employee gets no apps. Only the AI provider that the
 * company chose reads its words.
 */
import { z } from "zod";
import { getCustomAgentById } from "./custom-agents-store.js";
import { type EmployeeSurface, SURFACE_FAILED_TEXT, surfaceProfile } from "./employee-surface-inbox.js";
import { teamWorkspaceFromOrgId } from "./billing-subject.js";
import { redactSecrets } from "./security.js";
import { deleteRoutinesOfEmployee, finishRun, markRunStarted, pauseTeamRoutine, readQueuedRun } from "./team-routines-store.js";
import { getTeamWorkspaceMembership } from "./team-workspaces-store.js";

const routineMessageSchema = z.object({ routineId: z.string().min(1).max(64), runId: z.string().min(1).max(64), attempt: z.number().int() }).strict();
export type TeamRoutineMessage = z.infer<typeof routineMessageSchema>;

const INTERRUPTED = "Shiba restarted before this run finished. Press Run now to start it again.";
const FLOOD = "Too much work came at once, so this run did not start. Press Run now to start it again.";
const NOTE = [
  "This is a scheduled routine of your team. Nobody reads along now, so do not ask a question and wait for an answer.",
  "Give the complete result in one answer. People read it later in Shiba.",
  "You have no connected apps, no web access and no files in a routine. If the work needs one of them, say so in one sentence and do the rest.",
].join(" ");

export const routineSurface: EmployeeSurface<TeamRoutineMessage> = {
  parse: (raw) => routineMessageSchema.parse(raw),
  sourceId: (message) => message.routineId,
  // A copy of one attempt is dropped. A later attempt passes, for a run that a storage fault kept waiting.
  eventId: (message) => `${message.runId}:${message.attempt}`,
  conversationId: (message) => `routine:${message.runId}`,
  // One at a time, so the routines of 9:00 leave the employee free for Slack and group chats.
  lineId: () => "routine",
  // The run keeps the result. A second copy in the employee's own storage would outlive the routine.
  forgetAfterAnswer: true,

  async prepare(env, message) {
    const { runId } = message;
    const found = await readQueuedRun(env, runId);
    const workspaceId = found ? teamWorkspaceFromOrgId(found.routine.org_id) : null;
    if (!found || !workspaceId) return null;
    const { run, routine } = found;
    const [agent, owner] = await Promise.all([
      getCustomAgentById(env, routine.org_id, routine.employee_id, { includeArchived: true }),
      getTeamWorkspaceMembership(env, workspaceId, routine.owner_id),
    ]);
    if (!agent) {
      await deleteRoutinesOfEmployee(env, routine.org_id, routine.employee_id);
      return null;
    }
    const stop = agent.archivedAt ? "This AI employee was archived." : !owner || owner.role === "member" ? "The person who saved this routine is no longer an owner or admin." : null;
    if (stop) {
      await pauseTeamRoutine(env, routine, stop);
      return { problem: `${stop} The routine is off now.` };
    }
    const today = new Intl.DateTimeFormat("en-GB", { timeZone: routine.timezone, dateStyle: "full" }).format(run.scheduled_for);
    return {
      profile: surfaceProfile(routine.org_id, agent),
      conversationId: this.conversationId(message),
      history: [],
      message: `Scheduled routine "${routine.name}". Today is ${today} (${routine.timezone}).\n\n${routine.prompt}`,
      surfaceNote: NOTE,
      begin: async () => await markRunStarted(env, runId) ? runId : null,
      finish: (_sign, answer, { ok, cut }) => finishRun(env, runId, ok ? { result: `${redactSecrets(answer)}${cut ? "\n\n(The answer was too long, so it stops here.)" : ""}` } : { error: redactSecrets(answer) }),
      giveUp: (_sign, reason) => finishRun(env, runId, { error: reason }),
    };
  },

  interrupted: (env, { runId }) => finishRun(env, runId, { error: INTERRUPTED }),

  async note(env, { runId }, problem) {
    if (problem !== null) await finishRun(env, runId, { error: problem === "flood" ? FLOOD : problem === "unavailable" ? SURFACE_FAILED_TEXT : problem.text });
  },
};
