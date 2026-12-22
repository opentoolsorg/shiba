/**
 * The inbox of one AI employee for messages from outside its own chat.
 *
 * Slack and group chats use it today. Another place, such as Teams, needs only
 * its own `EmployeeSurface`. The inbox keeps each message once, answers in the
 * background after the sender has its ack, keeps one conversation in order, and
 * leaves no "Working on it…" behind when the object restarts.
 */
import type { CustomAgentRecord, EmployeeRuntimeProfile } from "@shiba/shared";
import type { SqlRow } from "./employee-runtime-store.js";
import type { Env } from "./env.js";
import { log } from "./obs/log.js";
import { redactSecrets } from "./security.js";

type Exec = (sql: string, ...params: Array<string | number | boolean | null>) => SqlRow[];

/** Slack stops its retries within an hour. A day keeps the list small and safe. */
const KEEP_EVENT_MS = 24 * 60 * 60 * 1000;
/** The same time as a thread stays open for follow-ups without a mention. */
const KEEP_CONVERSATION_MS = 30 * 24 * 60 * 60 * 1000;
/** Answers at the same time, and messages that may wait. More than this is a flood, not a team. */
const MAX_RUNNING = 5;
const MAX_WAITING = 100;

export const SURFACE_WORKING_TEXT = "Working on it…";
export const SURFACE_INTERRUPTED_TEXT = "I was interrupted before I finished. Please send your message again.";
export const SURFACE_FAILED_TEXT = "I could not finish this. Please try again in a minute.";
export type SurfaceProblem = "flood" | "unavailable" | { text: string };

/** One message, checked and ready to answer. */
export interface SurfaceTurn {
  profile: EmployeeRuntimeProfile;
  conversationId: string;
  message: string;
  surfaceNote: string;
  toolActorId?: string;
  /** Shows people that the employee works, and returns the ID of that sign. */
  begin(): Promise<string>;
  /** Shows the answer. `sign` is what `begin` returned, or null when it failed. */
  finish(sign: string | null, answer: string): Promise<void>;
  /** Turns the sign into a plain reason why no answer comes. */
  giveUp(sign: string, reason: string): Promise<void>;
}

export function surfaceProfile(orgId: string, agent: CustomAgentRecord): EmployeeRuntimeProfile {
  const { name, title, instructions, model, responseStyle } = agent.config;
  return {
    orgId,
    employeeId: agent.id,
    employeeVersion: agent.version,
    name,
    ...(title ? { role: title } : {}),
    instructions: instructions ?? "",
    ...(model ? { model } : {}),
    ...(responseStyle ? { responseStyle } : {}),
  };
}

/** A place where people write to the employee. */
export interface EmployeeSurface<Message> {
  parse(raw: unknown): Message;
  /** The connection or room that the message came through. */
  sourceId(message: Message): string;
  eventId(message: Message): string;
  conversationId(message: Message): string;
  /** `null` means that the message needs no answer. An error means that the place did not answer. */
  prepare(env: Env, message: Message, conversationIsNew: boolean): Promise<SurfaceTurn | { problem: string } | null>;
  /** After a restart, closes the sign of a message that got no answer. */
  interrupted(env: Env, message: Message, sign: string): Promise<void>;
  /** Records the result where the people who set it up can see it. `null` means that all is well. */
  note(env: Env, message: Message, problem: SurfaceProblem | null): Promise<void>;
}

export interface SurfaceInboxHost {
  exec: Exec;
  env: () => Env;
  /** Whether the employee already knows this conversation. */
  knowsConversation(conversationId: string): boolean;
  forgetConversation(conversationId: string): void;
  /** Runs one turn and returns the text to post. `started` is called when the employee begins. */
  answer(turn: SurfaceTurn, started: () => Promise<void>): Promise<string>;
  background(run: () => Promise<void>): void;
}

export class EmployeeSurfaceInbox {
  /** The last message of each conversation. The next one starts after it. */
  private readonly lines = new Map<string, Promise<void>>();
  private readonly slots: Array<() => void> = [];
  private running = 0;

  constructor(
    private readonly host: SurfaceInboxHost,
    private readonly surfaces: Record<string, EmployeeSurface<unknown>>,
  ) {}

  init(): void {
    this.host.exec(`CREATE TABLE IF NOT EXISTS employee_surface_messages(
      event_id TEXT PRIMARY KEY, surface TEXT NOT NULL, payload_json TEXT NOT NULL, sign TEXT,
      state TEXT NOT NULL CHECK(state IN ('open','done')), created_at INTEGER NOT NULL)`);
    this.host.exec(`CREATE TABLE IF NOT EXISTS employee_surface_conversations(
      conversation_id TEXT PRIMARY KEY, source_id TEXT NOT NULL, used_at INTEGER NOT NULL)`);
  }

  /** Accepts one message. A copy that arrives again is dropped. */
  receive(surfaceName: string, raw: unknown, now = Date.now()): { accepted: boolean } {
    const surface = this.surfaces[surfaceName];
    if (!surface) throw new Error("Unknown employee surface.");
    const message = surface.parse(raw);
    this.forgetOld(now);
    const key = `${surfaceName}:${surface.sourceId(message)}:${surface.eventId(message)}`;
    if (this.host.exec("SELECT event_id FROM employee_surface_messages WHERE event_id = ?", key).length > 0) return { accepted: false };
    const waiting = Number(this.host.exec("SELECT COUNT(*) AS n FROM employee_surface_messages WHERE state = 'open'")[0]?.n ?? 0);
    if (waiting >= MAX_WAITING) {
      this.host.background(() => surface.note(this.host.env(), message, "flood"));
      return { accepted: false };
    }
    // The words are erased as soon as the answer is out. The conversation keeps its own copy.
    this.host.exec(
      "INSERT INTO employee_surface_messages(event_id, surface, payload_json, state, created_at) VALUES(?, ?, ?, 'open', ?)",
      key, surfaceName, JSON.stringify(message), now,
    );
    this.host.background(() => this.inLine(surface.conversationId(message), () => this.handle(key, surface, message)));
    return { accepted: true };
  }

  /** Forgets every conversation of a connection that was removed. */
  forgetSource(sourceId: string): void {
    this.forget(this.host.exec("SELECT conversation_id FROM employee_surface_conversations WHERE source_id = ?", sourceId));
  }

  /** After a restart, tells people whose answer was on its way. */
  settleInterrupted(): void {
    for (const row of this.host.exec("SELECT event_id, surface, payload_json, sign FROM employee_surface_messages WHERE state = 'open'")) {
      this.finish(String(row.event_id));
      const surface = this.surfaces[String(row.surface)];
      const { sign } = row;
      // Without that first sign, nothing shows that this person may get an answer at all.
      if (!surface || typeof sign !== "string") continue;
      this.host.background(() => surface.interrupted(this.host.env(), surface.parse(JSON.parse(String(row.payload_json))), sign));
    }
  }

  private forgetOld(now: number): void {
    this.host.exec("DELETE FROM employee_surface_messages WHERE state = 'done' AND created_at < ?", now - KEEP_EVENT_MS);
    this.forget(this.host.exec(
      "SELECT conversation_id FROM employee_surface_conversations WHERE used_at < ? LIMIT 20", now - KEEP_CONVERSATION_MS,
    ));
  }

  private forget(rows: SqlRow[]): void {
    for (const row of rows) {
      const id = String(row.conversation_id);
      this.host.forgetConversation(id);
      this.host.exec("DELETE FROM employee_surface_conversations WHERE conversation_id = ?", id);
    }
  }

  private finish(key: string): void {
    this.host.exec("UPDATE employee_surface_messages SET state = 'done', payload_json = '{}' WHERE event_id = ?", key);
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

  private async handle(key: string, surface: EmployeeSurface<unknown>, message: unknown): Promise<void> {
    const env = this.host.env();
    const conversationId = surface.conversationId(message);
    let problem: SurfaceProblem | null = null;
    try {
      const turn = await surface.prepare(env, message, !this.host.knowsConversation(conversationId));
      if (turn === null) return;
      if ("problem" in turn) problem = { text: turn.problem };
      else {
        this.host.exec(
          `INSERT INTO employee_surface_conversations(conversation_id, source_id, used_at) VALUES(?, ?, ?)
           ON CONFLICT(conversation_id) DO UPDATE SET used_at = excluded.used_at`,
          conversationId, surface.sourceId(message), Date.now(),
        );
        await this.reply(key, turn);
      }
    } catch (error) {
      log.error("Employee surface reply failed", redactSecrets(String(error)));
      problem = "unavailable";
    } finally {
      this.finish(key);
    }
    await surface.note(env, message, problem).catch(() => undefined);
  }

  private async reply(key: string, turn: SurfaceTurn): Promise<void> {
    let sign: string | null = null;
    const started = async () => {
      try {
        sign = await turn.begin();
        this.host.exec("UPDATE employee_surface_messages SET sign = ? WHERE event_id = ?", sign, key);
      } catch (error) {
        // The answer is still tried below, and its failure is recorded.
        log.warn("Employee surface sign failed", { error: redactSecrets(String(error)) });
      }
    };
    const answer = await this.host.answer(turn, started).catch((error: unknown) => {
      log.error("Employee surface turn failed", redactSecrets(String(error)));
      return SURFACE_FAILED_TEXT;
    });
    try {
      await turn.finish(sign, answer);
    } catch (error) {
      if (sign !== null) await turn.giveUp(sign, SURFACE_FAILED_TEXT).catch(() => undefined);
      throw error;
    }
  }
}
