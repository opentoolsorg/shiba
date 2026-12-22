/**
 * The Slack inbox inside one employee's Durable Object.
 *
 * It keeps each event once, answers in the background after Slack has its ack,
 * keeps the messages of one conversation in order, and leaves no "Working on
 * it…" behind when the object restarts.
 */
import type { SqlRow } from "./employee-runtime-store.js";
import type { Env } from "./env.js";
import { log } from "./obs/log.js";
import { redactSecrets } from "./security.js";
import {
  type PreparedSlackTurn,
  prepareSlackTurn,
  SLACK_INTERRUPTED_TEXT,
  SLACK_WORKING_TEXT,
  slackChunks,
  slackConversationId,
  type SlackEmployeeMessage,
  slackEmployeeMessageSchema,
  slackReplyTarget,
  slackText,
} from "./slack-employee-reply.js";
import { noteSlackMessage } from "./slack-employee-store.js";

type Exec = (sql: string, ...params: Array<string | number | boolean | null>) => SqlRow[];

/** Slack stops its retries within an hour. A day keeps the list small and safe. */
const KEEP_EVENT_MS = 24 * 60 * 60 * 1000;
/** The same time as a thread stays open for follow-ups without a mention. */
const KEEP_CONVERSATION_MS = 30 * 24 * 60 * 60 * 1000;
/** Answers at the same time, and messages that may wait. More than this is a flood, not a team. */
const MAX_RUNNING = 5;
const MAX_WAITING = 100;

const FAILED_TEXT = "I could not finish this. Please try again in a minute.";
const PROBLEM = {
  flood: "Too many messages came at once, so some got no answer.",
  slack: "Slack did not answer, or the app lost its permissions. The last message got no answer.",
} as const;

export interface SlackInboxHost {
  exec: Exec;
  env: () => Env;
  /** Whether the employee already knows this conversation. */
  knowsConversation(conversationId: string): boolean;
  forgetConversation(conversationId: string): void;
  /** Runs one turn and returns the text to post. `started` is called when the employee begins. */
  answer(turn: PreparedSlackTurn, started: () => Promise<void>): Promise<string>;
  background(run: () => Promise<void>): void;
}

export class SlackEmployeeInbox {
  /** The last message of each conversation. The next one starts after it. */
  private readonly lines = new Map<string, Promise<void>>();
  private readonly slots: Array<() => void> = [];
  private running = 0;

  constructor(private readonly host: SlackInboxHost) {}

  init(): void {
    this.host.exec(`CREATE TABLE IF NOT EXISTS employee_slack_messages(
      event_id TEXT PRIMARY KEY, payload_json TEXT NOT NULL, posted_ts TEXT,
      state TEXT NOT NULL CHECK(state IN ('open','done')), created_at INTEGER NOT NULL)`);
    this.host.exec(`CREATE TABLE IF NOT EXISTS employee_slack_conversations(
      conversation_id TEXT PRIMARY KEY, connection_id TEXT NOT NULL, used_at INTEGER NOT NULL)`);
  }

  /** Accepts one event. A copy that Slack sends again is dropped. */
  receive(raw: unknown, now = Date.now()): { accepted: boolean } {
    const message = slackEmployeeMessageSchema.parse(raw);
    this.forgetOld(now);
    const key = `${message.connectionId}:${message.eventId}`;
    if (this.host.exec("SELECT event_id FROM employee_slack_messages WHERE event_id = ?", key).length > 0) return { accepted: false };
    const waiting = Number(this.host.exec("SELECT COUNT(*) AS n FROM employee_slack_messages WHERE state = 'open'")[0]?.n ?? 0);
    if (waiting >= MAX_WAITING) {
      this.host.background(() => noteSlackMessage(this.host.env(), message.connectionId, PROBLEM.flood));
      return { accepted: false };
    }
    // The words are erased as soon as the answer is out. The conversation keeps its own copy.
    this.host.exec(
      "INSERT INTO employee_slack_messages(event_id, payload_json, state, created_at) VALUES(?, ?, 'open', ?)",
      key, JSON.stringify(message), now,
    );
    this.host.background(() => this.inLine(slackConversationId(message), () => this.handle(key, message)));
    return { accepted: true };
  }

  /** Forgets every conversation of a connection that was removed. */
  forgetConnection(connectionId: string): void {
    this.forget(this.host.exec("SELECT conversation_id FROM employee_slack_conversations WHERE connection_id = ?", connectionId));
  }

  /** After a restart, tells people whose answer was on its way. */
  settleInterrupted(): void {
    for (const row of this.host.exec("SELECT event_id, payload_json, posted_ts FROM employee_slack_messages WHERE state = 'open'")) {
      this.finish(String(row.event_id));
      const message = slackEmployeeMessageSchema.safeParse(JSON.parse(String(row.payload_json)));
      const ts = row.posted_ts;
      // Without that first post, nothing shows that this person may get an answer at all.
      if (!message.success || typeof ts !== "string") continue;
      this.host.background(async () => {
        const target = await slackReplyTarget(this.host.env(), message.data);
        if (target && target.problem === undefined) await target.edit(ts, SLACK_INTERRUPTED_TEXT);
      });
    }
  }

  private forgetOld(now: number): void {
    this.host.exec("DELETE FROM employee_slack_messages WHERE state = 'done' AND created_at < ?", now - KEEP_EVENT_MS);
    this.forget(this.host.exec(
      "SELECT conversation_id FROM employee_slack_conversations WHERE used_at < ? LIMIT 20", now - KEEP_CONVERSATION_MS,
    ));
  }

  private forget(rows: SqlRow[]): void {
    for (const row of rows) {
      const id = String(row.conversation_id);
      this.host.forgetConversation(id);
      this.host.exec("DELETE FROM employee_slack_conversations WHERE conversation_id = ?", id);
    }
  }

  private finish(key: string): void {
    this.host.exec("UPDATE employee_slack_messages SET state = 'done', payload_json = '{}' WHERE event_id = ?", key);
  }

  /** One conversation is answered in order, and only a few of them at the same time. */
  private async inLine(conversationId: string, run: () => Promise<void>): Promise<void> {
    const mine = (this.lines.get(conversationId) ?? Promise.resolve()).then(async () => {
      if (this.running >= MAX_RUNNING) await new Promise<void>((resolve) => this.slots.push(resolve));
      else this.running += 1;
      try {
        await run();
      } finally {
        // A waiting conversation takes over this place, so the count stays right.
        const next = this.slots.shift();
        if (next) next();
        else this.running -= 1;
      }
    });
    const settled = mine.catch(() => undefined);
    this.lines.set(conversationId, settled);
    await mine.finally(() => {
      if (this.lines.get(conversationId) === settled) this.lines.delete(conversationId);
    });
  }

  private async handle(key: string, message: SlackEmployeeMessage): Promise<void> {
    const env = this.host.env();
    const conversationId = slackConversationId(message);
    let problem: string | null = null;
    try {
      const turn = await prepareSlackTurn(env, message, !this.host.knowsConversation(conversationId));
      if (turn === null) return;
      if ("problem" in turn) problem = turn.problem;
      else {
        this.host.exec(
          `INSERT INTO employee_slack_conversations(conversation_id, connection_id, used_at) VALUES(?, ?, ?)
           ON CONFLICT(conversation_id) DO UPDATE SET used_at = excluded.used_at`,
          conversationId, message.connectionId, Date.now(),
        );
        await this.reply(key, turn);
      }
    } catch (error) {
      log.error("Slack employee reply failed", redactSecrets(String(error)));
      problem = PROBLEM.slack;
    } finally {
      this.finish(key);
    }
    await noteSlackMessage(env, message.connectionId, problem).catch(() => undefined);
  }

  /**
   * The answer is a new message and not an edit of "Working on it…". Only a new
   * message notifies people, and only a post can keep link previews off.
   */
  private async reply(key: string, turn: PreparedSlackTurn): Promise<void> {
    let working: string | null = null;
    const started = async () => {
      try {
        working = await turn.post(SLACK_WORKING_TEXT);
        this.host.exec("UPDATE employee_slack_messages SET posted_ts = ? WHERE event_id = ?", working, key);
      } catch (error) {
        // The answer is still tried below, and its failure is recorded.
        log.warn("Slack employee interim post failed", { error: redactSecrets(String(error)) });
      }
    };
    const answer = await this.host.answer(turn, started).catch((error: unknown) => {
      log.error("Slack employee turn failed", redactSecrets(String(error)));
      return FAILED_TEXT;
    });
    try {
      for (const chunk of slackChunks(slackText(answer))) await turn.post(chunk);
    } catch (error) {
      if (working !== null) await turn.edit(working, FAILED_TEXT).catch(() => undefined);
      throw error;
    }
    if (working !== null) await turn.remove(working).catch(() => undefined);
  }
}
