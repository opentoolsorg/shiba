import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  DockerRunner,
  advertisedDockerHarnesses,
  containerPath,
  dockerContainerEnvironment,
  providerForDockerEnvelope,
  startProviderEgressProxy,
} from "./docker-runner.mjs";

const provider = providerForDockerEnvelope({ harness: "codex", session: { provider: "codex" } });

test("docker runner admits only the API-key codex and claude-code harnesses", () => {
  assert.equal(provider.keyEnv, "OPENAI_API_KEY");
  assert.equal(providerForDockerEnvelope({ harness: "claude-code", session: { provider: "claude" } }).keyEnv, "ANTHROPIC_API_KEY");
  for (const envelope of [
    { harness: "opencode" },
    { harness: "codex-subscription" },
    { harness: "codex", personalExecution: {} },
    { harness: "codex", session: { provider: "claude" } },
  ]) assert.throws(() => providerForDockerEnvelope(envelope), /Docker runner|personal subscription/);
});

test("advertised docker harnesses follow operator key presence without exposing values", () => {
  assert.deepEqual(advertisedDockerHarnesses({ OPENAI_API_KEY: "secret" }), ["codex"]);
  assert.deepEqual(advertisedDockerHarnesses({ ANTHROPIC_API_KEY: "secret" }), ["claude"]);
  assert.deepEqual(advertisedDockerHarnesses({ OPENAI_API_KEY: "secret", ANTHROPIC_API_KEY: "secret" }), ["codex", "claude"]);
});

test("container environment strips real credentials and forces brokered dummy access", () => {
  const root = "/tmp/shiba-run-root";
  const env = dockerContainerEnvironment({
    PATH: "/host/bin",
    HOME: `${root}/home`,
    OPENAI_API_KEY: "REAL_SECRET",
    OPENAI_BASE_URL: "https://untrusted.example",
    GITHUB_TOKEN: "REAL_GITHUB",
    SAFE: `${root}/work/file`,
  }, root, provider, "http://172.20.0.1:4321");
  assert.equal(env.OPENAI_API_KEY, "shiba-dummy-key");
  assert.equal(env.OPENAI_BASE_URL, "http://172.20.0.1:4321");
  assert.equal(env.HOME, "/shiba-run/home");
  assert.equal(env.SAFE, "/shiba-run/work/file");
  assert.equal(env.PATH, "/opt/shiba-tools/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin");
  assert.equal(env.GITHUB_TOKEN, undefined);
  assert.equal(JSON.stringify(env).includes("REAL_SECRET"), false);
});

test("host paths outside the approved run root are never rewritten as container paths", () => {
  assert.equal(containerPath("/tmp/root/work/file", "/tmp/root"), "/shiba-run/work/file");
  assert.equal(containerPath("/etc/passwd", "/tmp/root"), "/etc/passwd");
});

test("docker argv isolates networking, mounts only the run root, and carries no real credential", async () => {
  const calls = [];
  const runner = new DockerRunner({
    dockerBin: "docker",
    image: "shiba-sandbox:local",
    root: "/tmp/shiba-run-root",
    sandboxId: "run_123",
    provider,
    credential: "REAL_SECRET",
    hostRun: async (argv) => {
      calls.push(argv);
      if (argv.includes("inspect") && argv.includes("network")) return { stdout: JSON.stringify([{ IPAM: { Config: [{ Gateway: "127.0.0.1" }] } }]), stderr: "", exitCode: 0 };
      if (argv[1] === "image" && argv[2] === "inspect") return { stdout: `sha256:${"a".repeat(64)}\n`, stderr: "", exitCode: 0 };
      return { stdout: "", stderr: "", exitCode: 0 };
    },
  });
  await runner.start();
  const env = runner.prepareSessionEnv({ HOME: "/tmp/shiba-run-root/home", OPENAI_API_KEY: "REAL_SECRET" });
  const argv = runner.launchArgv(["git", "status"], { cwd: "/tmp/shiba-run-root/work", env });
  const serialized = JSON.stringify(argv);
  assert.equal(argv[0], "docker");
  assert.ok(argv.includes("--internal") === false, "network create is separate from docker run");
  assert.ok(argv.includes("--network"));
  assert.ok(argv.includes("-v"));
  assert.ok(argv.includes("/tmp/shiba-run-root:/shiba-run"));
  assert.ok(argv.includes("--workdir"));
  assert.ok(argv.includes("/shiba-run/work"));
  const envFile = argv[argv.indexOf("--env-file") + 1];
  const envText = readFileSync(envFile, "utf8");
  assert.ok(!serialized.includes("REAL_SECRET"));
  assert.ok(!serialized.includes("OPENAI_API_KEY=shiba-dummy-key"));
  assert.ok(envText.includes("OPENAI_API_KEY=shiba-dummy-key"));
  assert.ok(envText.includes("OPENAI_BASE_URL=http://127.0.0.1:"));
  assert.ok(!envText.includes("REAL_SECRET"));
  assert.ok(argv.includes("--entrypoint"));
  assert.ok(argv.includes("--cap-drop"));
  assert.ok(argv.includes("no-new-privileges"));
  await runner.close();
  assert.ok(calls.some((call) => call.join(" ").startsWith("docker network create --internal ") && call.includes(runner.networkName)));
  assert.ok(calls.some((call) => call.join(" ").startsWith("docker network rm ")));
});

test("egress proxy attaches the host credential, strips container credentials, and preserves streaming shape", async () => {
  const seen = {};
  const proxy = await startProviderEgressProxy({
    bindHost: "127.0.0.1",
    provider,
    credential: "REAL_SECRET",
    capability: "fixture-capability",
    fetchImpl: async (url, init) => {
      seen.url = url;
      seen.method = init.method;
      seen.headers = new Headers(init.headers);
      seen.body = init.body ? await new Response(init.body).text() : "";
      return new Response("streamed-ok", { status: 201, headers: { "content-type": "text/plain", connection: "close" } });
    },
  });
  try {
    const response = await fetch(`${proxy.origin}/fixture-capability/v1/responses?api_key=CONTAINER_KEY&x=1`, {
      method: "POST",
      headers: {
        authorization: "Bearer CONTAINER_KEY",
        "x-api-key": "CONTAINER_KEY",
        "content-type": "application/json",
        "user-agent": "fixture-cli",
        cookie: "secret-cookie",
      },
      body: JSON.stringify({ input: "hello" }),
    });
    assert.equal(response.status, 201);
    assert.equal(await response.text(), "streamed-ok");
    assert.equal(seen.url, "https://api.openai.com/v1/responses?x=1");
    assert.equal(seen.headers.get("authorization"), "Bearer REAL_SECRET");
    assert.equal(seen.headers.get("content-type"), "application/json");
    assert.equal(seen.headers.get("user-agent"), "fixture-cli");
    assert.equal(seen.headers.get("cookie"), null);
    assert.equal(JSON.parse(seen.body).input, "hello");
  } finally {
    await proxy.close();
  }
});

test("legacy local daemon executes a non-personal envelope through docker without exposing the real provider key", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "shiba-docker-runner-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const state = path.join(root, "state");
  const bin = path.join(root, "bin");
  const dockerLog = path.join(root, "docker.jsonl");
  const gitLog = path.join(root, "git.jsonl");
  const requestLog = path.join(root, "requests.jsonl");
  const hook = path.join(root, "worker-hook.mjs");
  await fs.mkdir(bin, { recursive: true });
  await fs.mkdir(state, { recursive: true });
  const dockerScript = `#!${process.execPath}
import fs from 'node:fs';const args=process.argv.slice(2);let envText='';if(args[0]==='run'){const i=args.indexOf('--env-file');if(i>=0)envText=fs.readFileSync(args[i+1],'utf8');}fs.appendFileSync(${JSON.stringify(dockerLog)},JSON.stringify({args,envKeys:Object.keys(process.env),envText})+'\\n');
if(args[0]==='network'&&args[1]==='inspect')console.log(JSON.stringify([{IPAM:{Config:[{Gateway:'127.0.0.1'}]}}]));if(args[0]==='image'&&args[1]==='inspect')console.log('sha256:'+'a'.repeat(64));process.exit(0);`;
  await fs.writeFile(path.join(bin, "docker"), dockerScript, { mode: 0o700 });
  const gitScript = `#!${process.execPath}
import fs from 'node:fs';const args=process.argv.slice(2);fs.appendFileSync(${JSON.stringify(gitLog)},JSON.stringify({args,envKeys:Object.keys(process.env)})+'\\n');
if(args.includes('clone'))fs.mkdirSync(args.at(-1)+'/.git',{recursive:true});else if(args.includes('--git-dir'))console.log('.git');else if(args.includes('rev-parse')||args.includes('write-tree')||args.includes('commit-tree'))console.log('a'.repeat(40));`;
  await fs.writeFile(path.join(bin, "git"), gitScript, { mode: 0o700 });
  const origin = "https://shiba-fixture.example.test";
  await fs.writeFile(path.join(state, "config.json"), JSON.stringify({ workerUrl: origin, adapterToken: "FAKE_MACHINE_TOKEN", machineId: "machine-one" }), { mode: 0o600 });
  const hookScript = `import fs from 'node:fs';const origin=${JSON.stringify(origin)};globalThis.fetch=async(url,options)=>{if(!String(url).startsWith(origin+'/api/local/'))throw new Error('Unexpected network');const route=String(url).split('/').at(-1),body=JSON.parse(options.body??'{}');fs.appendFileSync(${JSON.stringify(requestLog)},JSON.stringify({route,body})+'\\n');const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});if(route==='heartbeat')return response({ok:true});if(route==='claim'){const now=Date.now();return response({claimToken:'claim',envelope:{version:1,sandboxId:'fixture_run',harness:'codex',repoUrl:'https://github.com/example/repo',baseBranch:'main',task:'inspect',cloneDir:'\${SHIBA_LOCAL_RUN_ROOT}/work',homeDir:'\${SHIBA_LOCAL_RUN_ROOT}/home',env:{},configFiles:[],setupCommands:[],argv:['echo','ok'],execAllowlist:[['echo']],setupAllowlist:[],deadlineAt:now+60000,createdAt:now}});}if(route==='control')return response({interrupt:false});if(route==='events'||route==='result')return response({ok:true});throw new Error('Unexpected fixture route '+route);};`;
  await fs.writeFile(hook, hookScript);
  const daemon = fileURLToPath(new URL("./shiba-local-daemon.mjs", import.meta.url));
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, HOME: path.join(root, "home"), SHIBA_LOCAL_RUN_ROOT: state, SHIBA_LOCAL_EXECUTOR: "docker", SHIBA_DOCKER_BINARY: path.join(bin, "docker"), SHIBA_RUNNER_IMAGE: "fixture-image", OPENAI_API_KEY: "REAL_SECRET", ANTHROPIC_API_KEY: "", GITHUB_TOKEN: "REAL_GITHUB", GH_TOKEN: "REAL_GH" };
  delete env.LOCAL_ADAPTER_TOKEN;
  delete env.SHIBA_WORKER_URL;
  delete env.SHIBA_REASON_NETWORK_COMPANION;
  const child = spawn(process.execPath, ["--import", hook, daemon, "--once"], { env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (data) => { output += data; });
  child.stderr.on("data", (data) => { output += data; });
  const timeout = setTimeout(() => child.kill("SIGKILL"), 20000);
  const code = await new Promise((resolve) => child.once("close", resolve));
  clearTimeout(timeout);
  assert.equal(code, 0, output);
  const dockerCalls = (await fs.readFile(dockerLog, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
  const serialized = JSON.stringify(dockerCalls);
  const runCall = dockerCalls.find((call) => call.args[0] === "run");
  assert.ok(runCall, serialized);
  assert.ok(runCall.args.includes("--network"));
  assert.ok(runCall.args.some((value) => value.startsWith("shiba-runner-fixture_run")));
  assert.ok(runCall.args.includes(`${state}/runs/fixture_run:/shiba-run`));
  const containerEnvText = runCall.envText;
  assert.ok(containerEnvText.includes("OPENAI_API_KEY=shiba-dummy-key"));
  assert.ok(containerEnvText.includes("OPENAI_BASE_URL=http://127.0.0.1:"));
  for (const forbidden of ["REAL_SECRET", "REAL_GITHUB", "REAL_GH"]) {
    assert.equal(serialized.includes(forbidden), false);
    assert.equal(containerEnvText.includes(forbidden), false);
  }
  assert.ok(dockerCalls.some((call) => call.args.join(" ").startsWith("network create --internal ") && call.args.includes(runCall.args[runCall.args.indexOf("--network") + 1])));
  assert.ok(dockerCalls.some((call) => call.args[0] === "network" && call.args[1] === "rm"));
  const requests = (await fs.readFile(requestLog, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(requests.at(-1).route, "result");
  assert.equal(requests.at(-1).body.result.status, "completed");
});
