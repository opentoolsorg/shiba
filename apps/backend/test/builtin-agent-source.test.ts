/**
 * Behavioral coverage for Shiba's own coding agent (`BUILTIN_AGENT_SOURCE`).
 *
 * The real script runs under `node` exactly as the sandbox runs it, against
 * a local fake model server (node:http on 127.0.0.1) that replays scripted
 * provider responses and records the requests it received.
 */
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BUILTIN_AGENT_SOURCE } from "../src/harness/builtin-agent-source.js";
import type {
  BuiltinAgentLine,
  BuiltinProtocol,
  BuiltinRunConfig,
} from "../src/harness/builtin-contract.js";

interface ScriptedResponse {
  status?: number;
  body: unknown;
}

interface RecordedRequest {
  headers: IncomingHttpHeaders;
  body: Record<string, unknown>;
}

interface RunResult {
  code: number | null;
  lines: BuiltinAgentLine[];
  requests: RecordedRequest[];
  workdir: string;
}

const cleanup: string[] = [];

afterEach(async () => {
  for (const dir of cleanup.splice(0)) await rm(dir, { recursive: true, force: true });
});

/** Fake provider: answers each POST with the next scripted response. */
async function startModel(responses: ScriptedResponse[]) {
  const requests: RecordedRequest[] = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
    });
    req.on("end", () => {
      requests.push({ headers: req.headers, body: JSON.parse(raw) });
      const next = responses.shift() ?? { status: 500, body: { error: "script exhausted" } };
      res.writeHead(next.status ?? 200, { "content-type": "application/json" });
      res.end(JSON.stringify(next.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/v1`, requests, close: () => server.close() };
}

async function runAgent(
  protocol: BuiltinProtocol,
  responses: ScriptedResponse[],
  options: { files?: Record<string, string>; maxSteps?: number } = {},
): Promise<RunResult> {
  const base = await mkdtemp(join(tmpdir(), "shiba-agent-"));
  cleanup.push(base);
  const workdir = join(base, "repo");
  await writeFile(join(base, "secret.txt"), "outside");
  await mkdir(workdir);
  for (const [name, contents] of Object.entries(options.files ?? {}))
    await writeFile(join(workdir, name), contents);

  const model = await startModel(responses);
  const cfg: BuiltinRunConfig = {
    model: "test-model",
    protocol,
    endpoint: model.url,
    keyEnv: "SHIBA_TEST_KEY",
    task: "do the thing",
    workdir,
    maxSteps: options.maxSteps ?? 10,
    commandTimeoutMs: 5000,
  };
  const script = join(base, "agent.cjs");
  await writeFile(
    script,
    `"use strict";\nconst cfg = ${JSON.stringify(cfg)};\n${BUILTIN_AGENT_SOURCE}`,
  );

  try {
    const { code, stdout } = await new Promise<{ code: number | null; stdout: string }>(
      (resolve) => {
        const child = spawn(process.execPath, [script], {
          cwd: workdir,
          env: {
            PATH: process.env.PATH,
            SHIBA_TEST_KEY: "shiba-dummy-key",
            SHIBA_AGENT_BACKOFF_MS: "10",
          },
        });
        let out = "";
        child.stdout.on("data", (d) => {
          out += d;
        });
        child.on("close", (exit) => resolve({ code: exit, stdout: out }));
      },
    );
    const lines = stdout
      .split("\n")
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as BuiltinAgentLine);
    return { code, lines, requests: model.requests, workdir };
  } finally {
    model.close();
  }
}

const openaiToolCall = (id: string, name: string, args: unknown) => ({
  body: {
    choices: [
      {
        message: {
          role: "assistant",
          content: null,
          tool_calls: [
            { id, type: "function", function: { name, arguments: JSON.stringify(args) } },
          ],
        },
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 5 },
  },
});

const anthropicToolUse = (id: string, name: string, input: unknown) => ({
  body: {
    content: [{ type: "tool_use", id, name, input }],
    usage: { input_tokens: 7, output_tokens: 3 },
  },
});

describe("BUILTIN_AGENT_SOURCE", () => {
  it("openai-chat: writes a file, finishes, and sends the dummy key as a bearer token", async () => {
    const run = await runAgent("openai-chat", [
      openaiToolCall("c1", "write_file", { path: "src/hello.txt", content: "hi\n" }),
      openaiToolCall("c2", "finish", { summary: "added hello" }),
    ]);

    expect(run.code).toBe(0);
    expect(await readFile(join(run.workdir, "src/hello.txt"), "utf8")).toBe("hi\n");
    expect(run.lines.map((l) => l.type)).toEqual(["usage", "tool", "tool_result", "usage", "done"]);
    expect(run.lines[0]).toEqual({ type: "usage", inputTokens: 10, outputTokens: 5 });
    expect(run.lines[2]).toMatchObject({ type: "tool_result", name: "write_file", ok: true });
    expect(run.lines.at(-1)).toEqual({ type: "done", summary: "added hello" });
    expect(run.requests[0]?.headers.authorization).toBe("Bearer shiba-dummy-key");
    expect(run.requests[1]?.body.messages).toContainEqual({
      role: "tool",
      tool_call_id: "c1",
      content: "wrote src/hello.txt",
    });
  });

  it("anthropic-messages: edits a file and finishes", async () => {
    const run = await runAgent(
      "anthropic-messages",
      [
        anthropicToolUse("t1", "edit_file", {
          path: "app.js",
          old_string: "foo",
          new_string: "bar",
        }),
        anthropicToolUse("t2", "finish", { summary: "renamed" }),
      ],
      { files: { "app.js": "const foo = 1;\n" } },
    );

    expect(run.code).toBe(0);
    expect(await readFile(join(run.workdir, "app.js"), "utf8")).toBe("const bar = 1;\n");
    expect(run.requests[0]?.headers["x-api-key"]).toBe("shiba-dummy-key");
    expect(run.lines.at(-1)).toEqual({ type: "done", summary: "renamed" });
  });

  it("refuses a path that escapes the workspace and reports the error to the model", async () => {
    const run = await runAgent("openai-chat", [
      openaiToolCall("c1", "read_file", { path: "../secret.txt" }),
      openaiToolCall("c2", "finish", { summary: "gave up" }),
    ]);

    expect(run.code).toBe(0);
    expect(run.lines).toContainEqual(
      expect.objectContaining({ type: "tool_result", name: "read_file", ok: false }),
    );
    const toolMessage = (
      (run.requests[1]?.body.messages ?? []) as { role: string; content: string }[]
    ).find((m) => m.role === "tool");
    expect(toolMessage?.content).toMatch(/^Error: path is outside the workspace/);
    expect(toolMessage?.content).not.toContain("outside\n");
  });

  it("fails with an error line after the provider keeps returning 500", async () => {
    const failure = { status: 500, body: { error: "upstream down" } };
    const run = await runAgent("openai-chat", [failure, failure, failure, failure]);

    expect(run.code).toBe(1);
    expect(run.requests).toHaveLength(4);
    expect(run.lines.at(-1)).toMatchObject({
      type: "error",
      message: expect.stringMatching(/^500 /),
    });
  });

  it("fails when the step limit is reached without finish", async () => {
    const run = await runAgent(
      "openai-chat",
      [
        openaiToolCall("c1", "list_dir", { path: "." }),
        openaiToolCall("c2", "list_dir", { path: "." }),
      ],
      { maxSteps: 2 },
    );

    expect(run.code).toBe(1);
    expect(run.lines.at(-1)).toMatchObject({
      type: "error",
      message: expect.stringContaining("step limit"),
    });
  });
});
