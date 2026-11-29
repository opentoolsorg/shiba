import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const WORDS = [
  "amber", "anchor", "apple", "arch", "atlas", "basil", "beacon", "birch", "breeze", "brook", "cable", "canyon", "cedar", "cinder", "clover", "comet",
  "coral", "cricket", "crystal", "dawn", "delta", "drift", "ember", "falcon", "fern", "flint", "forest", "frost", "garden", "glacier", "harbor", "hazel",
  "heron", "island", "jasper", "juniper", "kestrel", "lagoon", "lantern", "linden", "lotus", "lumen", "maple", "meadow", "meridian", "mesa", "mist", "onyx",
  "orchid", "otter", "pebble", "pepper", "pilot", "pine", "plover", "quartz", "raven", "reed", "ridge", "river", "rocket", "saffron", "sage", "shadow",
  "sierra", "silver", "solace", "sparrow", "spruce", "stone", "summit", "thicket", "timber", "topaz", "trails", "tulip", "umber", "valley", "velvet", "violet",
  "walnut", "willow", "zephyr", "zinnia",
];
const sha256Hex = (value) => createHash("sha256").update(value).digest("hex");
function phrase(pairingCode, publicKey) {
  const digest = createHash("sha256").update(`shiba-agent-host-verification-v1\n${sha256Hex(pairingCode)}\n${publicKey}`).digest();
  return [0, 1, 2].map((index) => WORDS[digest[index] % WORDS.length]).join("-");
}

test("agent host pairs outbound, prints the bound phrase, and keeps its private key local", { timeout: 20_000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "shiba-agent-host-test-"));
  const requests = [];
  const pairingCode = "ahp1.fixture.fixture";
  const server = http.createServer(async (req, res) => {
    const body = await new Promise((resolve) => {
      let data = "";
      req.on("data", (chunk) => { data += chunk; });
      req.on("end", () => resolve(data));
    });
    const json = body ? JSON.parse(body) : {};
    requests.push({ url: req.url, json });
    res.setHeader("content-type", "application/json");
    if (req.url === "/api/agent-host/enroll") {
      res.end(JSON.stringify({
        hostId: "ah_0123456789abcdef0123456789abcdef",
        status: "pending",
        keyFingerprint: "a".repeat(32),
        verificationPhrase: phrase(json.pairingCode, json.publicKey),
        proofChallenge: "proof-challenge",
        proofChallengeExpiresAt: Date.now() + 60_000,
      }));
      return;
    }
    res.statusCode = 403;
    res.end(JSON.stringify({ error: "approval pending" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  try {
    const child = spawn(process.execPath, ["scripts/shiba-local-daemon.mjs", "--once", "--connect", `http://127.0.0.1:${port}`], {
      cwd: path.resolve(import.meta.dirname, ".."),
      env: { ...process.env, SHIBA_AGENT_HOST: "1", SHIBA_AGENT_HOST_CODE: pairingCode, SHIBA_LOCAL_RUN_ROOT: root },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "", stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    const exitCode = await new Promise((resolve) => child.once("exit", resolve));
    assert.equal(exitCode, 1, `stdout=${stdout}\nstderr=${stderr}`);
    assert.equal(requests[0]?.url, "/api/agent-host/enroll");
    assert.equal(requests[1]?.url, "/api/agent-host/credentials");
    assert.match(stdout, /verification phrase: [a-z]+-[a-z]+-[a-z]+/);
    const keyText = await fs.readFile(path.join(root, "agent-host-ed25519.json"), "utf8");
    const configText = await fs.readFile(path.join(root, "config.json"), "utf8");
    assert.equal((await fs.stat(path.join(root, "agent-host-ed25519.json"))).mode & 0o777, 0o600);
    assert.equal(configText.includes(JSON.parse(keyText).privateKey), false);
    assert.equal(stderr.includes(JSON.parse(keyText).privateKey), false);
  } finally {
    server.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("agent host daemon source opens no inbound server", async () => {
  const source = await fs.readFile(new URL("./shiba-local-daemon.mjs", import.meta.url), "utf8");
  assert.equal(/createServer|\.listen\s*\(/.test(source), false);
});
