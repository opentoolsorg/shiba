import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ALLOWED_CHANNELS,
  boundedText,
  DESKTOP_CAPABILITIES,
  DESKTOP_CHANNELS,
  encodeHandshake,
  HANDSHAKE_ARG,
  MAX_DEPLOYMENT_URL_CHARS,
  PANEL_CHANNELS,
  parseHandshake,
  QUICK_PANEL_PATH,
  SETUP_CHANNELS,
} from "../src/bridge-contract.js";

const ORIGIN = "https://app.tryshiba.dev";
const handshake = {
  origin: ORIGIN,
  bridgeVersion: 1,
  appVersion: "0.1.0",
  platform: "darwin",
  surface: "dashboard" as const,
};

describe("handshake", () => {
  it("round-trips every field the page needs", () => {
    expect(parseHandshake(["electron", encodeHandshake(handshake)])).toEqual(handshake);
    expect(parseHandshake([encodeHandshake({ ...handshake, surface: "setup" })])?.surface).toBe("setup");
  });

  it("rejects anything malformed rather than exposing a partial bridge", () => {
    const cases: string[][] = [
      [],
      [`${HANDSHAKE_ARG}not json`],
      [`${HANDSHAKE_ARG}{"origin":"${ORIGIN}"}`],
      [encodeHandshake({ ...handshake, bridgeVersion: 2 })],
      [encodeHandshake({ ...handshake, origin: "" })],
      [encodeHandshake({ ...handshake, origin: "file:///etc/passwd" })],
      [encodeHandshake({ ...handshake, origin: "https://user:pw@app.tryshiba.dev" })],
      [encodeHandshake({ ...handshake, origin: `https://${"a".repeat(MAX_DEPLOYMENT_URL_CHARS)}.example` })],
      [encodeHandshake({ ...handshake, origin: "https://exa\0mple.dev" })],
      [encodeHandshake({ ...handshake, origin: "//app.tryshiba.dev/app" })],
      [encodeHandshake({ ...handshake, appVersion: "" })],
      [encodeHandshake({ ...handshake, appVersion: "x".repeat(65) })],
      [encodeHandshake({ ...handshake, platform: "" })],
      [encodeHandshake({ ...handshake, platform: "x".repeat(33) })],
      // A handshake without a known surface exposes nothing.
      [encodeHandshake({ ...handshake, surface: "devtools" } as never)],
      [encodeHandshake(handshake), encodeHandshake(handshake)],
    ];
    for (const argv of cases) expect(parseHandshake(argv)).toBeNull();
  });

  it("accepts the quick panel surface", () => {
    expect(parseHandshake([encodeHandshake({ ...handshake, surface: "quick-panel" })])?.surface).toBe("quick-panel");
  });

  it("reduces a full URL to its origin", () => {
    const parsed = parseHandshake([
      encodeHandshake({ ...handshake, origin: `${ORIGIN}/app/?tab=diff#x` }),
    ]);
    expect(parsed?.origin).toBe(ORIGIN);
  });
});

describe("boundedText", () => {
  it("accepts bounded strings and rejects the rest", () => {
    expect(boundedText("abc", 3)).toBe("abc");
    expect(boundedText("abcd", 3)).toBeNull();
    expect(boundedText("", 3)).toBeNull();
    expect(boundedText("a\0b", 3)).toBeNull();
    expect(boundedText(7, 3)).toBeNull();
    expect(boundedText(undefined, 3)).toBeNull();
  });
});

describe("preload contract", () => {
  const preload = readFileSync(
    path.resolve(import.meta.dirname, "../src/preload.ts"),
    "utf8",
  );

  it("uses no channel outside the allowlist", () => {
    const literals = [...preload.matchAll(/"((?:desktop|shiba):[a-z-]+)"/g)].map((m) => m[1]);
    expect(literals.length).toBeGreaterThan(0);
    for (const channel of literals) expect(ALLOWED_CHANNELS).toContain(channel);
  });

  it("invokes every desktop channel the contract declares, and nothing more", () => {
    const invokes = [...preload.matchAll(/ipcRenderer\.invoke\("([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(invokes)).toEqual(
      new Set([
        DESKTOP_CHANNELS.status,
        DESKTOP_CHANNELS.pair,
        DESKTOP_CHANNELS.unpair,
        DESKTOP_CHANNELS.claudeLogin,
        DESKTOP_CHANNELS.retiredCodexCallback,
        DESKTOP_CHANNELS.captureScreen,
        SETUP_CHANNELS.setUrl,
        PANEL_CHANNELS.ready,
        PANEL_CHANNELS.hide,
        PANEL_CHANNELS.openApp,
      ]),
    );
  });

  it("advertises exactly the capabilities it implements", () => {
    const advertised = /const DESKTOP_CAPABILITIES = (\[[^\]]*\])/.exec(preload)?.[1];
    expect(advertised).toBeDefined();
    expect(JSON.parse(advertised as string)).toEqual([...DESKTOP_CAPABILITIES]);
    const exposed = [...preload.matchAll(/^ {4}([a-zA-Z]+):/gm)].map((m) => m[1]);
    expect(exposed).toEqual(
      expect.arrayContaining([
        "bridgeVersion",
        "appVersion",
        "platform",
        "capabilities",
        "status",
        "pair",
        "unpair",
        "onStatus",
        "startClaudeLogin",
        "captureScreen",
      ]),
    );
    expect(preload).toContain(`HANDSHAKE_PREFIX = "${HANDSHAKE_ARG}"`);
    expect(preload).toContain("bridgeVersion !== BRIDGE_VERSION");
    // The preload publishes its surface and rejects anything it cannot classify.
    expect(preload).toContain("surface: handshake.surface");
    expect(preload).toContain('surface: "setup"');
    expect(preload).toContain("matches.length !== 1");
  });

  it("exposes the panel bridge only to a quick-panel handshake on the panel path of its origin", () => {
    expect(preload).toContain(`QUICK_PANEL_PATH = "${QUICK_PANEL_PATH}"`);
    const panelBranch = preload.slice(preload.indexOf('handshake.surface === "quick-panel"'));
    expect(panelBranch).toContain("location.origin === handshake.origin");
    expect(panelBranch).toContain("location.pathname === QUICK_PANEL_PATH");
    expect(panelBranch).toContain('exposeInMainWorld("shibaQuickPanel"');
    const dashboardBranch = preload.slice(preload.indexOf('handshake.surface === "dashboard"'), preload.indexOf('handshake.surface === "quick-panel"'));
    expect(dashboardBranch).not.toContain("desktop:panel-");
  });
});
