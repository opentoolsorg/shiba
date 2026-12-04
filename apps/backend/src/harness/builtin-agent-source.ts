/**
 * Shiba's own coding agent — the script the built-in harness writes into the
 * sandbox and runs with `node <path>` (same delivery as `ACP_DRIVER_SOURCE`).
 *
 * Why it exists: API-key providers no longer need a vendor CLI baked into
 * the container image. This script runs the agent loop itself — model call,
 * tool calls against the workspace, repeat — and speaks the NDJSON protocol
 * in `builtin-contract.ts` (`BuiltinAgentLine`) on stdout.
 *
 * Credential invariant: the script only ever sees the dummy key in
 * `process.env[cfg.keyEnv]`. The egress proxy swaps in the real BYOK key on
 * the way out, so the real credential never enters the container.
 *
 * Runtime constraints: plain Node (>=22) CommonJS, no npm imports — only
 * `node:` built-ins and global `fetch`. The file the harness writes is
 * `"use strict";\nconst cfg = <BuiltinRunConfig JSON>;\n` + this source.
 * Built with String.raw so the embedded JS is written verbatim; it must not
 * contain backticks or dollar-brace sequences.
 *
 * `SHIBA_AGENT_BACKOFF_MS` (env, optional) overrides the base retry delay;
 * tests use it to keep the 429/5xx retry path fast.
 */
export const BUILTIN_AGENT_SOURCE: string = String.raw`
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { spawn } = require("node:child_process");

const MAX_READ_BYTES = 200 * 1024;
const MAX_CMD_OUTPUT = 20 * 1024;
const MAX_SEARCH_FILE = 1024 * 1024;
const MAX_SEARCH_MATCHES = 200;
const MAX_LIST_ENTRIES = 500;
const MAX_RETRIES = 3;
const MAX_TOTAL_BACKOFF_MS = 30000;
const BACKOFF_BASE_MS = Number(process.env.SHIBA_AGENT_BACKOFF_MS) || 2000;

const emit = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const log = (msg) => process.stderr.write("[shiba-agent] " + msg + "\n");
// stdout to a pipe is async — flush before exiting so the terminal line lands.
const exitWhenDrained = (code) => {
  if (process.stdout.writableLength > 0) {
    process.stdout.once("drain", () => process.exit(code));
    setTimeout(() => process.exit(code), 2000).unref();
  } else {
    process.exit(code);
  }
};
const clip = (s, n) => {
  const str = String(s);
  return str.length > n ? str.slice(0, n) + "…" : str;
};
const fail = (msg) => {
  emit({ type: "error", message: clip(msg, 900) });
  exitWhenDrained(1);
};
const finishRun = (summary) => {
  emit({ type: "done", summary: clip(summary || "Done.", 4000) });
  exitWhenDrained(0);
};

// ---------------------------------------------------------------- paths

let rootReal = null;
const workRoot = () => {
  if (!rootReal) rootReal = fs.realpathSync(cfg.workdir);
  return rootReal;
};
const inside = (p) => {
  const root = workRoot();
  return p === root || p.startsWith(root + path.sep);
};
// Resolve a model-supplied path against the workdir and refuse anything that
// lands outside it — lexically (..) or via symlinks (realpath of the nearest
// existing ancestor, then the remaining segments appended).
const resolvePath = (p) => {
  if (typeof p !== "string" || p === "") p = ".";
  const target = path.resolve(workRoot(), p);
  let existing = target;
  const rest = [];
  while (!fs.existsSync(existing)) {
    rest.unshift(path.basename(existing));
    const parent = path.dirname(existing);
    if (parent === existing) break;
    existing = parent;
  }
  const real = path.join(fs.realpathSync(existing), ...rest);
  if (!inside(real)) throw new Error("path is outside the workspace: " + p);
  return real;
};
const rel = (abs) => path.relative(workRoot(), abs) || ".";

// ---------------------------------------------------------------- tools

const TOOLS = [
  {
    name: "read_file",
    description: "Read a text file in the workspace. Returns line-numbered content. Use offset (1-based line) and limit (line count) for large files.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path relative to the workspace root." },
        offset: { type: "integer", description: "First line to return, 1-based." },
        limit: { type: "integer", description: "Maximum number of lines to return." },
      },
      required: ["path"],
    },
  },
  {
    name: "write_file",
    description: "Create or overwrite a file with the given content. Parent directories are created.",
    parameters: {
      type: "object",
      properties: { path: { type: "string" }, content: { type: "string" } },
      required: ["path", "content"],
    },
  },
  {
    name: "edit_file",
    description: "Replace exactly one occurrence of old_string with new_string in a file. Fails if old_string matches zero or several times; include more context to make it unique.",
    parameters: {
      type: "object",
      properties: { path: { type: "string" }, old_string: { type: "string" }, new_string: { type: "string" } },
      required: ["path", "old_string", "new_string"],
    },
  },
  {
    name: "list_dir",
    description: "List a directory. Directories end with '/'.",
    parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
  },
  {
    name: "search",
    description: "Search file contents with a JavaScript regular expression. Returns file:line:text matches.",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Regular expression." },
        path: { type: "string", description: "Directory or file to search; defaults to the workspace root." },
      },
      required: ["pattern"],
    },
  },
  {
    name: "run_command",
    description: "Run a shell command (bash -lc) in the workspace root. Returns exit code and combined output (tail-truncated).",
    parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"] },
  },
  {
    name: "finish",
    description: "Call when the task is complete, with a short summary of what changed.",
    parameters: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] },
  },
];
const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

const isBinary = (buf) => buf.subarray(0, 8000).includes(0);

const readFileTool = async (args) => {
  const abs = resolvePath(args.path);
  const buf = await fsp.readFile(abs);
  if (isBinary(buf)) throw new Error("binary file: " + rel(abs));
  const lines = buf.toString("utf8").split("\n");
  const start = Math.max(1, Number(args.offset) || 1);
  const limit = Math.max(1, Number(args.limit) || lines.length);
  const out = [];
  let size = 0;
  let truncated = false;
  for (let i = start - 1; i < Math.min(lines.length, start - 1 + limit); i++) {
    const line = String(i + 1).padStart(6) + "\t" + lines[i];
    size += line.length + 1;
    if (size > MAX_READ_BYTES) {
      truncated = true;
      break;
    }
    out.push(line);
  }
  if (truncated) out.push("[truncated — use offset/limit to read more]");
  return { text: out.join("\n"), summary: "read " + rel(abs) + " (" + out.length + " lines)" };
};

const writeFileTool = async (args) => {
  if (typeof args.content !== "string") throw new Error("content must be a string");
  const abs = resolvePath(args.path);
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  await fsp.writeFile(abs, args.content);
  return { text: "wrote " + rel(abs), summary: "wrote " + rel(abs) + " (" + Buffer.byteLength(args.content) + " bytes)" };
};

const editFileTool = async (args) => {
  if (typeof args.old_string !== "string" || args.old_string === "") throw new Error("old_string must be a non-empty string");
  if (typeof args.new_string !== "string") throw new Error("new_string must be a string");
  const abs = resolvePath(args.path);
  const text = await fsp.readFile(abs, "utf8");
  const count = text.split(args.old_string).length - 1;
  if (count === 0) throw new Error("old_string not found in " + rel(abs));
  if (count > 1) throw new Error("old_string matches " + count + " times in " + rel(abs) + "; make it unique");
  const at = text.indexOf(args.old_string);
  await fsp.writeFile(abs, text.slice(0, at) + args.new_string + text.slice(at + args.old_string.length));
  return { text: "edited " + rel(abs), summary: "edited " + rel(abs) };
};

const listDirTool = async (args) => {
  const abs = resolvePath(args.path);
  const entries = (await fsp.readdir(abs, { withFileTypes: true }))
    .filter((e) => e.name !== ".git")
    .map((e) => e.name + (e.isDirectory() ? "/" : ""))
    .sort();
  const shown = entries.slice(0, MAX_LIST_ENTRIES);
  if (entries.length > shown.length) shown.push("[" + (entries.length - shown.length) + " more entries]");
  return { text: shown.join("\n") || "(empty)", summary: "listed " + rel(abs) + " (" + entries.length + " entries)" };
};

const SKIP_DIRS = new Set([".git", "node_modules"]);
const searchTool = async (args) => {
  let re;
  try {
    re = new RegExp(String(args.pattern));
  } catch (e) {
    throw new Error("invalid regex: " + e.message);
  }
  const start = resolvePath(args.path);
  const matches = [];
  const visit = async (abs) => {
    if (matches.length >= MAX_SEARCH_MATCHES) return;
    const st = await fsp.lstat(abs);
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) {
      for (const e of await fsp.readdir(abs)) {
        if (SKIP_DIRS.has(e)) continue;
        await visit(path.join(abs, e));
        if (matches.length >= MAX_SEARCH_MATCHES) return;
      }
      return;
    }
    if (!st.isFile() || st.size > MAX_SEARCH_FILE) return;
    const buf = await fsp.readFile(abs);
    if (isBinary(buf)) return;
    const lines = buf.toString("utf8").split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (re.test(lines[i])) {
        matches.push(rel(abs) + ":" + (i + 1) + ":" + clip(lines[i], 300));
        if (matches.length >= MAX_SEARCH_MATCHES) return;
      }
    }
  };
  await visit(start);
  const capped = matches.length >= MAX_SEARCH_MATCHES ? "\n[match limit reached]" : "";
  return { text: (matches.join("\n") || "no matches") + capped, summary: matches.length + " matches for /" + clip(args.pattern, 80) + "/" };
};

const runCommandTool = (args) =>
  new Promise((resolve, reject) => {
    if (typeof args.command !== "string" || args.command.trim() === "") return reject(new Error("command must be a non-empty string"));
    const child = spawn("bash", ["-lc", args.command], { cwd: workRoot(), env: process.env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let dropped = false;
    const onData = (d) => {
      out += d.toString("utf8");
      if (out.length > MAX_CMD_OUTPUT * 2) {
        out = out.slice(-MAX_CMD_OUTPUT);
        dropped = true;
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch (_) {
        child.kill("SIGKILL");
      }
    }, cfg.commandTimeoutMs);
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (out.length > MAX_CMD_OUTPUT) {
        out = out.slice(-MAX_CMD_OUTPUT);
        dropped = true;
      }
      const status = timedOut ? "timed out after " + cfg.commandTimeoutMs + "ms" : code === null ? "killed by " + signal : "exit code " + code;
      const text = status + "\n" + (dropped ? "[output truncated — showing tail]\n" : "") + out;
      resolve({ text, summary: clip(args.command, 120) + " → " + status, ok: !timedOut && code === 0 });
    });
  });

const HANDLERS = {
  read_file: readFileTool,
  write_file: writeFileTool,
  edit_file: editFileTool,
  list_dir: listDirTool,
  search: searchTool,
  run_command: runCommandTool,
};

const toolSummary = (name, args) => {
  if (name === "run_command") return clip(args.command, 200);
  if (name === "search") return "/" + clip(args.pattern, 100) + "/ in " + (args.path || ".");
  return String(args.path || ".");
};

// Runs one tool call; errors become the tool result text, never fatal.
const runTool = async (name, args) => {
  if (!TOOL_NAMES.has(name) || name === "finish") {
    return "Error: unknown tool " + clip(name, 80);
  }
  emit({ type: "tool", name, summary: toolSummary(name, args) });
  try {
    const r = await HANDLERS[name](args);
    emit({ type: "tool_result", name, ok: r.ok !== false, summary: r.summary });
    return r.text;
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    emit({ type: "tool_result", name, ok: false, summary: clip(msg, 300) });
    return "Error: " + msg;
  }
};

// ---------------------------------------------------------------- model

const SYSTEM_PROMPT = [
  "You are Shiba's coding agent, working in the repository at " + cfg.workdir + ".",
  "Make the requested change using the provided tools: inspect the code first, then edit it.",
  "All paths are relative to the workspace root; you cannot access files outside it.",
  "Run the relevant tests or checks with run_command when the project has them.",
  "Never print, echo or write secrets, tokens or environment credentials.",
  "When the task is complete, call finish with a short summary of what you changed.",
].join("\n");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const postJson = async (headers, body) => {
  let waited = 0;
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(cfg.endpoint, {
        method: "POST",
        headers: Object.assign({ "content-type": "application/json" }, headers),
        body: JSON.stringify(body),
      });
    } catch (e) {
      throw new Error("model request failed: " + (e && e.message ? e.message : String(e)));
    }
    if (res.ok) return res.json();
    const text = await res.text().catch(() => "");
    const retryable = res.status === 429 || res.status >= 500;
    const delay = BACKOFF_BASE_MS * Math.pow(2, attempt);
    if (retryable && attempt < MAX_RETRIES && waited + delay <= MAX_TOTAL_BACKOFF_MS) {
      log("provider returned " + res.status + "; retrying in " + delay + "ms");
      waited += delay;
      await sleep(delay);
      continue;
    }
    const err = new Error(res.status + " " + clip(text.replace(/\s+/g, " ").trim(), 300));
    err.fatal = true;
    throw err;
  }
};

const apiKey = () => process.env[cfg.keyEnv] || "";

// Each adapter keeps its own message history and exposes:
//   call() -> { text, toolCalls: [{id, name, args}], usage: {input, output} }
//   addResults([{id, content}])
const openaiAdapter = () => {
  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: cfg.task },
  ];
  const tools = TOOLS.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
  return {
    async call() {
      const data = await postJson(
        { authorization: "Bearer " + apiKey() },
        { model: cfg.model, messages, tools, tool_choice: "auto" },
      );
      const msg = (data.choices && data.choices[0] && data.choices[0].message) || {};
      const rawCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
      const assistant = { role: "assistant", content: msg.content == null ? null : msg.content };
      if (rawCalls.length) assistant.tool_calls = rawCalls;
      messages.push(assistant);
      const toolCalls = rawCalls.map((c) => {
        const fn = c.function || {};
        let args = {};
        let parseError = null;
        try {
          args = fn.arguments ? JSON.parse(fn.arguments) : {};
        } catch (e) {
          parseError = "invalid JSON arguments: " + e.message;
        }
        return { id: c.id, name: fn.name, args: args || {}, parseError };
      });
      const usage = data.usage || {};
      return {
        text: typeof msg.content === "string" ? msg.content : "",
        toolCalls,
        usage: { input: usage.prompt_tokens, output: usage.completion_tokens },
      };
    },
    addResults(results) {
      for (const r of results) messages.push({ role: "tool", tool_call_id: r.id, content: r.content });
    },
  };
};

const anthropicAdapter = () => {
  const messages = [{ role: "user", content: cfg.task }];
  const tools = TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
  return {
    async call() {
      const data = await postJson(
        { "x-api-key": apiKey(), "anthropic-version": "2023-06-01" },
        { model: cfg.model, max_tokens: 8192, system: SYSTEM_PROMPT, messages, tools },
      );
      const blocks = Array.isArray(data.content) ? data.content : [];
      messages.push({ role: "assistant", content: blocks });
      const text = blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n");
      const toolCalls = blocks
        .filter((b) => b.type === "tool_use")
        .map((b) => ({ id: b.id, name: b.name, args: b.input || {}, parseError: null }));
      const usage = data.usage || {};
      return { text, toolCalls, usage: { input: usage.input_tokens, output: usage.output_tokens } };
    },
    addResults(results) {
      messages.push({
        role: "user",
        content: results.map((r) => ({ type: "tool_result", tool_use_id: r.id, content: r.content })),
      });
    },
  };
};

// ---------------------------------------------------------------- loop

const main = async () => {
  if (cfg.protocol !== "openai-chat" && cfg.protocol !== "anthropic-messages") {
    return fail("unsupported protocol: " + cfg.protocol);
  }
  const model = cfg.protocol === "openai-chat" ? openaiAdapter() : anthropicAdapter();
  for (let step = 0; step < cfg.maxSteps; step++) {
    const turn = await model.call();
    const usage = { type: "usage" };
    if (typeof turn.usage.input === "number") usage.inputTokens = turn.usage.input;
    if (typeof turn.usage.output === "number") usage.outputTokens = turn.usage.output;
    emit(usage);
    if (turn.text && turn.text.trim()) emit({ type: "text", text: turn.text });
    if (turn.toolCalls.length === 0) return finishRun(turn.text.trim());
    const results = [];
    for (const call of turn.toolCalls) {
      if (call.name === "finish") {
        return finishRun(typeof call.args.summary === "string" ? call.args.summary : turn.text.trim());
      }
      const content = call.parseError ? "Error: " + call.parseError : await runTool(call.name, call.args);
      results.push({ id: call.id, content });
    }
    model.addResults(results);
  }
  fail("step limit reached (" + cfg.maxSteps + " model turns) without finish");
};

main().catch((e) => {
  if (!(e && e.fatal)) log(e && e.stack ? e.stack : String(e));
  fail(e && e.message ? e.message : String(e));
});
`;
