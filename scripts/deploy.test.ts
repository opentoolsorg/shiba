import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { options, retrySlowStart, withPrivateSecretsFile } from "./deploy.ts";

for (const stage of ["prod", "live", "dogfood", "pr-1", "pr-277"]) {
  test(`single entry accepts stage ${stage}`, () => {
    assert.deepEqual(options([`--stage=${stage}`], {}), { stage: stage === "prod" ? "live" : stage, operation: "deploy" });
  });
}
for (const stage of ["production", "pr-0", "pr-01", "pr-277;rm", "", "test-123"]) {
  test(`entry rejects malformed or unreviewed stage ${stage}`, () => assert.throws(() => options([`--stage=${stage}`], {})));
}
test("prod is an alias of live, and dogfood never becomes production", () => {
  assert.equal(options([], {}).stage, "live");
  assert.equal(options([], { SHIBA_DEPLOY_STAGE: "dogfood" }).stage, "dogfood");
  assert.equal(options(["--plan"], {}).operation, "plan");
  assert.equal(options(["--dry-run"], {}).operation, "plan");
  assert.throws(() => options(["--typo"], {}), /Unknown/);
  assert.throws(() => options([], { ALCHEMY_STAGE: "pr-277" }), /ALCHEMY_STAGE has no effect/);
  assert.throws(() => options(["--stage=prod", "--stage=pr-1"], {}), /Conflicting/);
  assert.throws(() => options(["--stage=pr-1", "--destroy", "--plan"], {}), /Conflicting/);
});
test("only a preview can be destroyed", () => {
  assert.equal(options(["--destroy", "--stage=pr-277"], {}).operation, "destroy");
  for (const args of [["--destroy"], ["--destroy", "--stage=prod"], ["--destroy", "--stage=dogfood"]]) assert.throws(() => options(args, {}), /Only a preview/);
});

const deploy = (args: string[], env: Record<string, string>) => spawnSync(process.execPath, [fileURLToPath(new URL("./deploy.ts", import.meta.url)), ...args], {
  encoding: "utf8", env: { PATH: process.env.PATH!, HOME: process.env.HOME!, CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
    // The script also reads the developer's own .env, so set every value that could reach a real account.
    SHIBA_SELF_HOST: "0", CLOUDFLARE_API_TOKEN: "", ACCESS_EMAILS: "", ...env },
});
for (const [name, args, env, message] of [
  ["a preview without its token", ["--stage=pr-277"], {}, /Missing preview API token/],
  ["a preview without its own sign-in secret", ["--stage=pr-277"], { CLOUDFLARE_API_TOKEN: "t" }, /dedicated auth secret/],
  ["a self-host install on the hosted path", [], { WORKER_HOSTNAME: "shiba.example.com" }, /SHIBA_SELF_HOST=1/],
  ["a hosted deploy that names no stage", [], { WORKER_HOSTNAME: "app.tryshiba.dev" }, /Name the hosted stage/],
  ["a self-host dogfood stage", ["--stage=dogfood"], { SHIBA_SELF_HOST: "1" }, /only the prod stage/],
  ["Cloudflare Access without an API token", ["--plan"], {
    SHIBA_SELF_HOST: "1", WORKER_HOSTNAME: "shiba.example.com", ACCESS_EMAILS: "a@example.com",
  }, /Access: Apps and Policies Edit/],
] satisfies Array<[string, string[], Record<string, string>, RegExp]>) {
  test(`stops before any build or cloud request: ${name}`, () => {
    const result = deploy(args, env);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  });
}
test("all maintained deploy commands enter the same script", () => {
  const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  for (const key of ["deploy:worker", "deploy:preview", "deploy:destroy"]) assert.match(scripts[key], /^node scripts\/deploy\.ts/);
});
test("fork and checkout protections are present without pull_request_target", () => {
  const workflow = readFileSync(new URL("../.github/workflows/preview-deploy.yml", import.meta.url), "utf8");
  assert.doesNotMatch(workflow, /pull_request_target/);
  assert.match(workflow, /head\.repo\.full_name == github\.repository/);
  assert.match(workflow, /pull_request\.head\.sha/);
  assert.match(workflow, /types: \[labeled, synchronize, reopened, closed\]/);
  assert.match(workflow, /PREVIEW_ACCOUNT_ID: \$\{\{ vars\.SHIBA_PREVIEW_ACCOUNT_ID/);
  assert.doesNotMatch(workflow, /secrets\.(?:SLACK|AI_GATEWAY|CLAUDE|CODEX)/);
});

test("an upload is tried again only when Cloudflare measured a slow start", async () => {
  const uploads = async (...errors: string[]) => {
    let count = 0;
    const result = await retrySlowStart(() => {
      const error = errors[count++];
      if (error) throw new Error(error);
      return "live";
    }, async () => {}).catch((error: Error) => error.message);
    return { count, result };
  };
  const slow = "Error: Script startup exceeded CPU time limit.\n [code: 10021]";
  assert.deepEqual(await uploads(slow), { count: 2, result: "live" });
  assert.deepEqual(await uploads(slow, slow, slow), { count: 3, result: slow });
  const broken = "Error: Uncaught TypeError: Class is not a constructor\n [code: 10021]";
  assert.deepEqual(await uploads(broken), { count: 1, result: broken });
});

test("temporary secrets are private and removed after a failed deploy", async () => {
  let path: string | undefined;
  await assert.rejects(withPrivateSecretsFile({ EXAMPLE: "dummy" }, (file) => {
    path = file;
    assert.equal(statSync(file).mode & 0o777, 0o600);
    throw new Error("simulated failure");
  }), /simulated failure/);
  assert.ok(path);
  assert.equal(existsSync(path), false);
});

test("temporary secrets are removed when the process exits on a signal", () => {
  const deployUrl = new URL("./deploy.ts", import.meta.url).href;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { withPrivateSecretsFile } from ${JSON.stringify(deployUrl)};
    process.once("SIGTERM", () => process.exit(130));
    await withPrivateSecretsFile({ EXAMPLE: "dummy" }, async file => {
      console.log(file);
      process.kill(process.pid, "SIGTERM");
      await new Promise(resolve => setTimeout(resolve, 2000));
    });
  `], { encoding: "utf8" });
  assert.equal(result.status, 130, result.stderr);
  const path = result.stdout.trim();
  assert.ok(path.endsWith("/secrets.json"));
  assert.equal(existsSync(path), false);
});
