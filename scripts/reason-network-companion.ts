import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import process from "node:process";

export interface ReasonNetworkCompanionOperation {
  operationId: string;
  claimToken: string;
  sessionId: string;
  destination: string;
  message: string;
  idempotencyKey: string;
  replyTo?: string;
}
export interface ReasonNetworkMcpClient {
  listTools(): Promise<{ tools: Array<{ name: string }> }>;
  callTool(request: { name: string; arguments: Record<string, unknown>; _meta: { sessionId: string } }): Promise<{ isError?: boolean; content: Array<{ type: string; text?: string }> }>;
  close(): Promise<void>;
}

/** Minimal JSON-RPC client for the upstream documented MCP stdio transport. */
export async function connectReasonNetworkStdio({ executablePath, timeoutMs = 120_000, onSendAttempt = () => {} }: { executablePath: string; timeoutMs?: number; onSendAttempt?: () => void }): Promise<ReasonNetworkMcpClient> {
  if (typeof executablePath !== "string" || !executablePath.startsWith("/")) throw new TypeError("Reason Network executable must be an absolute path.");
  const child = spawn(executablePath, ["mcp"], {
    shell: false,
    stdio: ["pipe", "pipe", "inherit"],
    env: Object.fromEntries(["HOME", "LOGNAME", "PATH", "SHELL", "USER", "REASON_NETWORK_HOME", "XDG_CONFIG_HOME"]
      .filter((key) => typeof process.env[key] === "string")
      .map((key) => [key, process.env[key]])),
  });
  const pending = new Map();
  let nextId = 1;
  let closed = false;
  const rejectPending = (error: any) => { for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(error); } pending.clear(); };
  const failTransport = (error: any) => { closed = true; rejectPending(error); };
  child.stdin.on("error", failTransport);
  child.once("error", failTransport);
  child.once("close", (code) => failTransport(new Error(`Reason Network MCP process closed (${code}).`)));
  await once(child, "spawn");
  const lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message?.id === undefined) return;
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id); clearTimeout(entry.timer);
    if (message.error) entry.reject(new Error(`MCP ${message.error.code ?? "error"}: ${String(message.error.message ?? "request failed")}`));
    else entry.resolve(message.result);
  });
  const write = (message: any, onWrite: () => void = () => {}) => new Promise<void>((resolve, reject) => {
    if (closed || !child.stdin.writable) return reject(new Error("Reason Network MCP process is unavailable."));
    try {
      const line = `${JSON.stringify(message)}\n`;
      onWrite?.();
      child.stdin.write(line, (error) => {
        if (error) { failTransport(error); reject(error); }
        else resolve();
      });
    } catch (error) { failTransport(error); reject(error); }
  });
  const request = (method: any, params: any, onWrite = () => {}) => new Promise<any>((resolve, reject) => {
    if (closed || !child.stdin.writable) return reject(new Error("Reason Network MCP process is unavailable."));
    const id = nextId++;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Reason Network MCP ${method} timed out.`)); }, timeoutMs);
    timer.unref?.();
    pending.set(id, { resolve, reject, timer });
    void write({ jsonrpc: "2.0", id, method, params }, onWrite).catch(failTransport);
  });
  const notify = (method: any, params = {}) => write({ jsonrpc: "2.0", method, params });
  try {
    await request("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "shiba-local-reason-companion", version: "0.1.0" },
    });
    await notify("notifications/initialized");
  } catch (error) {
    lines.close(); child.kill("SIGTERM"); throw error;
  }
  return {
    async listTools() { return await request("tools/list", {}); },
    async callTool(input: any) { return await request("tools/call", input, input.name === "send_message" ? onSendAttempt : undefined); },
    async close() {
      if (child.exitCode === null && child.signalCode === null) {
        lines.close();
        try { child.stdin.end(); } catch (error) { failTransport(error); }
        await Promise.race([new Promise((resolve) => child.once("close", resolve)), new Promise((resolve) => setTimeout(resolve, 1_000))]);
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
      }
    },
  };
}

/** Protocol core is injectable so tests can run a deterministic in-process companion. */
export function createReasonNetworkCompanion({ connect, beforeSend = async () => true }: {
  connect(): Promise<ReasonNetworkMcpClient>;
  beforeSend?(operation: ReasonNetworkCompanionOperation): Promise<boolean | "expired">;
}): (operation: ReasonNetworkCompanionOperation) => Promise<{ state: "accepted" | "unknown" | "cancelled" | "expired"; messageId?: string }> {
  return async function send(operation: ReasonNetworkCompanionOperation) {
    const client = await connect();
    try {
      const tools = await client.listTools();
      if (!tools.tools.some((tool: any) => tool.name === "send_message")) throw new Error("Reason Network MCP server has no send_message tool.");
      const gate=await beforeSend(operation);
      if (gate==="expired") return { state: "expired" };
      if (!gate) return { state: "cancelled" };
      const response = await client.callTool({
        name: "send_message",
        arguments: { to: operation.destination, message: operation.message, idempotency_key: operation.idempotencyKey, ...(operation.replyTo ? { reply_to: operation.replyTo } : {}) },
        _meta: { sessionId: operation.sessionId },
      });
      if (response.isError) return { state: "unknown" };
      const text = response.content.filter((part: any) => part.type === "text").map((part: any) => part.text).join("\n");
      const id = text.match(/\bmessage id\s+([A-Za-z0-9._:-]+)\b/i)?.[1];
      return id ? { state: "accepted", messageId: id } : { state: "unknown" };
    } finally {
      await client.close().catch(() => {});
    }
  };
}
