import { HttpClient, type FetchLike } from "./http.js";
import { streamSse } from "./sse.js";
import type {
  CreateThreadInput,
  CreateThreadResponse,
  PublicStreamEvent,
  SendMessageInput,
  SendMessageResponse,
  ActiveRunResponse,
  ApprovalListResponse,
  ArtifactBytes,
  ArtifactListResponse,
  ComputerListResponse,
  EventHeadResponse,
  EventListResponse,
  RunActivityResponse,
  RunControlResponse,
  RunFailureResponse,
  RunListResponse,
  RunStateResponse,
  Subagent,
  SubagentListResponse,
  SubagentMessagesResponse,
  Thread,
  ThreadGetResponse,
  ThreadListResponse,
} from "./types.js";

export interface OpenAIChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}
export interface OpenAIChatRequest {
  model: string;
  messages: OpenAIChatMessage[];
  user?: string;
  conversationId?: string;
}
export interface OpenAIChatChunk {
  id: string;
  object: "chat.completion.chunk";
  created: number;
  model: string;
  choices: Array<{
    index: number;
    delta: { role?: string; content?: string };
    finish_reason: string | null;
  }>;
}

export interface ShibaOptions {
  /** Worker origin, e.g. `https://shiba.example.com` (no trailing `/api/v1`). */
  baseUrl: string;
  /** Org-scoped public API key (`shk_…`). Omit for same-origin cookie/session use. */
  apiKey?: string;
  /** Injectable fetch (Workers, Node 18+, Bun, Deno). */
  fetch?: FetchLike;
  maxRetries?: number;
}

function newRequestId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export class Shiba {
  readonly #http: HttpClient;

  constructor(options: ShibaOptions) {
    this.#http = new HttpClient({
      baseUrl: options.baseUrl,
      apiKey: options.apiKey,
      fetch: options.fetch,
      maxRetries: options.maxRetries,
    });
  }

  readonly threads = {
    create: async (input: CreateThreadInput): Promise<CreateThreadResponse> => {
      const requestId = input.requestId?.trim() || newRequestId();
      return this.#http.request<CreateThreadResponse>("/threads", {
        method: "POST",
        body: { ...input, requestId },
        idempotent: true,
      });
    },

    list: async (): Promise<Thread[]> => {
      const body = await this.#http.request<ThreadListResponse>("/threads");
      return body.threads ?? [];
    },

    get: async (threadId: string): Promise<Thread> => {
      const body = await this.#http.request<ThreadGetResponse>(
        `/threads/${encodeURIComponent(threadId)}`,
      );
      if (!body.thread) throw new Error("Thread missing from response.");
      return body.thread;
    },

    send: async (threadId: string, input: SendMessageInput): Promise<SendMessageResponse> => {
      const delivery = input.delivery ?? "interrupt";
      const idempotent = Boolean(input.clientKey?.trim());
      return this.#http.request<SendMessageResponse>(
        `/threads/${encodeURIComponent(threadId)}/message`,
        {
          method: "POST",
          body: { ...input, delivery },
          idempotent,
        },
      );
    },

    interrupt: async (threadId: string): Promise<{ thread: Thread }> => {
      return this.#http.request<{ thread: Thread }>(
        `/threads/${encodeURIComponent(threadId)}/interrupt`,
        { method: "POST", idempotent: false },
      );
    },

    stream: (
      threadId: string,
      options?: { signal?: AbortSignal; reconnect?: boolean },
    ): AsyncGenerator<PublicStreamEvent> => {
      const url = this.#http.url(`/threads/${encodeURIComponent(threadId)}/stream`);
      return streamSse<PublicStreamEvent>({
        url,
        fetch: this.#http.fetchImpl,
        headers: this.#http.authHeaders({ accept: "text/event-stream" }),
        signal: options?.signal,
        reconnect: options?.reconnect,
      });
    },

    streamTicket: async (
      threadId: string,
    ): Promise<{ ok: true; ticket: string; streamUrl: string; expiresAt: number }> =>
      this.#http.request(`/threads/${encodeURIComponent(threadId)}/stream-tickets`, {
        method: "POST",
        idempotent: false,
      }),
  };

  readonly approvals = {
    list: async (): Promise<ApprovalListResponse> => this.#http.request("/approvals"),
    decide: async (
      approvalId: string,
      body: {
        threadKey: string;
        approved: boolean;
        claimAction?: "queue" | "new_branch" | "cancel";
        expectedInputHash?: string;
      },
    ): Promise<unknown> =>
      this.#http.request(`/approvals/${encodeURIComponent(approvalId)}/decision`, {
        method: "POST",
        body,
        idempotent: false,
      }),
  };

  readonly employees = {
    list: async <T = unknown>(workspaceId?: string): Promise<{ agents?: T[] }> =>
      this.#http.request(
        "/employees",
        workspaceId ? { headers: { "x-shiba-workspace": workspaceId } } : {},
      ),
  };

  readonly rooms = {
    list: async (): Promise<unknown> => this.#http.request("/rooms"),
    get: async (roomId: string): Promise<unknown> =>
      this.#http.request(`/rooms/${encodeURIComponent(roomId)}`),
  };

  readonly connections = {
    list: async (workspaceId?: string): Promise<unknown> =>
      this.#http.request(
        "/connections",
        workspaceId ? { headers: { "x-shiba-workspace": workspaceId } } : {},
      ),
  };

  readonly computers = {
    list: async (): Promise<ComputerListResponse> => this.#http.request("/computers"),
    revoke: async (machineId: string): Promise<unknown> =>
      this.#http.request(`/computers/${encodeURIComponent(machineId)}/revoke`, {
        method: "POST",
        idempotent: false,
      }),
  };

  readonly artifacts = {
    list: async (threadId: string): Promise<ArtifactListResponse> =>
      this.#http.request(`/threads/${encodeURIComponent(threadId)}/artifacts`),
    contentUrl: (threadId: string, index: number): string =>
      this.#http.url(`/threads/${encodeURIComponent(threadId)}/artifacts/${index}/content`),
    content: async (threadId: string, index: number): Promise<ArtifactBytes> => {
      const listed = await this.artifacts.list(threadId);
      const metadata = listed.artifacts.find((item) => item.index === index);
      if (!metadata) throw new Error("Artifact metadata missing from response.");
      const response = await this.#http.fetchImpl(this.artifacts.contentUrl(threadId, index), {
        headers: this.#http.authHeaders({ accept: "application/octet-stream" }),
      });
      if (!response.ok) throw new Error(`Artifact download failed with HTTP ${response.status}.`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      const sha256 = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
      if (bytes.byteLength !== metadata.bytes || sha256 !== metadata.sha256) {
        throw new Error("Artifact download integrity check failed.");
      }
      return { bytes, sha256, mediaType: metadata.mediaType, path: metadata.path };
    },
  };

  readonly runs = {
    list: async (threadId: string): Promise<RunListResponse> =>
      this.#http.request(`/threads/${encodeURIComponent(threadId)}/runs`),
    state: async (threadId: string): Promise<RunStateResponse> =>
      this.#http.request(`/threads/${encodeURIComponent(threadId)}/run-state`),
    active: async (threadId: string): Promise<ActiveRunResponse> =>
      this.#http.request(`/threads/${encodeURIComponent(threadId)}/active-run`),
    failure: async (threadId: string, runId: string): Promise<RunFailureResponse> =>
      this.#http.request(
        `/threads/${encodeURIComponent(threadId)}/runs/${encodeURIComponent(runId)}/failure`,
      ),
    activity: async (threadId: string, runId: string): Promise<RunActivityResponse> =>
      this.#http.request(
        `/threads/${encodeURIComponent(threadId)}/runs/${encodeURIComponent(runId)}/activity`,
      ),
    stop: async (
      threadId: string,
      runId: string,
      clientOperationId?: string,
    ): Promise<RunControlResponse> =>
      this.#http.request(`/threads/${encodeURIComponent(threadId)}/stop`, {
        method: "POST",
        body: { runId, ...(clientOperationId ? { clientOperationId } : {}) },
        idempotent: false,
      }),
    retry: async (threadId: string, clientOperationId?: string): Promise<RunControlResponse> =>
      this.#http.request(`/threads/${encodeURIComponent(threadId)}/retry`, {
        method: "POST",
        body: { ...(clientOperationId ? { clientOperationId } : {}) },
        idempotent: false,
      }),
  };

  readonly subagents = {
    list: async (threadId: string): Promise<SubagentListResponse> =>
      this.#http.request(`/threads/${encodeURIComponent(threadId)}/subagents`),
    get: async (subagentId: string): Promise<Subagent> =>
      this.#http.request(`/subagents/${encodeURIComponent(subagentId)}`),
    messages: async (subagentId: string): Promise<SubagentMessagesResponse> =>
      this.#http.request(`/subagents/${encodeURIComponent(subagentId)}/messages`),
  };

  readonly events = {
    list: async (
      options: {
        cursor?: string;
        limit?: number;
        threadId?: string;
        runId?: string;
        projectId?: string;
        types?: string[];
      } = {},
    ): Promise<EventListResponse> => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(options)) {
        if (value === undefined) continue;
        params.set(key, Array.isArray(value) ? value.join(",") : String(value));
      }
      const suffix = params.size > 0 ? `?${params}` : "";
      return this.#http.request(`/events${suffix}`);
    },
    head: async (): Promise<EventHeadResponse> => this.#http.request("/events/head"),
    stream: (
      options: {
        cursor?: string;
        threadId?: string;
        runId?: string;
        projectId?: string;
        types?: string[];
        signal?: AbortSignal;
        reconnect?: boolean;
      } = {},
    ): AsyncGenerator<PublicStreamEvent> => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(options)) {
        if (value === undefined || key === "signal" || key === "reconnect") continue;
        params.set(key, Array.isArray(value) ? value.join(",") : String(value));
      }
      const suffix = params.size > 0 ? `?${params}` : "";
      return streamSse<PublicStreamEvent>({
        url: this.#http.url(`/events/stream${suffix}`),
        fetch: this.#http.fetchImpl,
        headers: this.#http.authHeaders({ accept: "text/event-stream" }),
        signal: options.signal,
        reconnect: options.reconnect,
      });
    },
  };

  readonly openai = {
    models: async (): Promise<{ object: "list"; data: unknown[] }> => this.#http.request("/models"),
    chat: async (body: OpenAIChatRequest): Promise<unknown> =>
      this.#http.request("/chat/completions", { method: "POST", body, idempotent: false }),

    chatStream: async function* (
      this: Shiba,
      body: OpenAIChatRequest,
      options?: { signal?: AbortSignal },
    ): AsyncGenerator<OpenAIChatChunk> {
      const stream = streamSse<OpenAIChatChunk | string>({
        url: this.#http.url("/chat/completions"),
        method: "POST",
        body: JSON.stringify({ ...body, stream: true }),
        fetch: this.#http.fetchImpl,
        headers: this.#http.authHeaders({
          accept: "text/event-stream",
          "content-type": "application/json",
        }),
        signal: options?.signal,
        reconnect: false,
      });
      for await (const event of stream) {
        if (event === "[DONE]") return;
        if (typeof event === "object" && event !== null) yield event;
      }
    },
  };

  readonly devices = {
    pairingCode: async (body: {
      deviceName?: string;
      platform?: "ios" | "android" | "web" | "desktop" | "unknown";
    }): Promise<unknown> =>
      this.#http.request("/devices/pairing-codes", { method: "POST", body, idempotent: false }),
    pair: async (body: {
      code: string;
      deviceName: string;
      platform?: "ios" | "android" | "web" | "desktop" | "unknown";
    }): Promise<unknown> =>
      this.#http.request("/devices/pair", { method: "POST", body, idempotent: false }),
    refresh: async (refreshToken: string): Promise<unknown> =>
      this.#http.request("/devices/refresh", {
        method: "POST",
        body: { refreshToken },
        idempotent: false,
      }),
    list: async (): Promise<unknown> => this.#http.request("/devices"),
    me: async (): Promise<unknown> => this.#http.request("/devices/me"),
    revoke: async (deviceId: string): Promise<unknown> =>
      this.#http.request(`/devices/${encodeURIComponent(deviceId)}/revoke`, {
        method: "POST",
        idempotent: false,
      }),
  };

  readonly notifications = {
    endpoints: async (): Promise<unknown> => this.#http.request("/notifications/endpoints"),
    registerEndpoint: async (body: {
      channel: "webpush" | "slack" | "email";
      endpoint: string;
      keys?: { auth: string; p256dh: string };
      metadata?: Record<string, unknown>;
    }): Promise<unknown> =>
      this.#http.request("/notifications/endpoints", { method: "POST", body, idempotent: false }),
    removeEndpoint: async (endpointId: string): Promise<unknown> =>
      this.#http.request(`/notifications/endpoints/${encodeURIComponent(endpointId)}`, {
        method: "DELETE",
        idempotent: false,
      }),
    preferences: async (workspaceId?: string): Promise<unknown> =>
      this.#http.request(
        `/notifications/preferences${workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ""}`,
      ),
    putPreferences: async (body: {
      workspaceId?: string;
      events: Record<string, boolean>;
      channels: Record<string, boolean>;
    }): Promise<unknown> =>
      this.#http.request("/notifications/preferences", { method: "PUT", body, idempotent: false }),
  };

  readonly orgAgents = {
    list: async (): Promise<{ agents: unknown[] }> => this.#http.request("/org-agents"),

    create: async (body: Record<string, unknown>): Promise<unknown> =>
      this.#http.request("/org-agents", { method: "POST", body }),

    get: async (agentId: string): Promise<unknown> =>
      this.#http.request(`/org-agents/${encodeURIComponent(agentId)}`),

    update: async (agentId: string, body: Record<string, unknown>): Promise<unknown> =>
      this.#http.request(`/org-agents/${encodeURIComponent(agentId)}`, { method: "PATCH", body }),

    delete: async (agentId: string): Promise<unknown> =>
      this.#http.request(`/org-agents/${encodeURIComponent(agentId)}`, { method: "DELETE" }),
  };

  readonly pullRequests = {
    status: async (threadId: string): Promise<unknown> =>
      this.#http.request(`/threads/${encodeURIComponent(threadId)}/pr/status`),

    comments: async (threadId: string): Promise<unknown> =>
      this.#http.request(`/threads/${encodeURIComponent(threadId)}/pr/comments`),

    review: async (threadId: string): Promise<unknown> =>
      this.#http.request(`/threads/${encodeURIComponent(threadId)}/pr/review`),

    markReady: async (threadId: string, body: Record<string, unknown> = {}): Promise<unknown> =>
      this.#http.request(`/threads/${encodeURIComponent(threadId)}/pr/ready`, {
        method: "POST",
        body,
        idempotent: false,
      }),
  };
}
