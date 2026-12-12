/**
 * Packaging invariants. These read electron-builder.yml and the release
 * workflows rather than a built artifact: a fuse or signing regression ships
 * silently otherwise, and the unsigned channel must never wait on credentials.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

const desktop = path.resolve(import.meta.dirname, "..");
const config = readFileSync(path.join(desktop, "electron-builder.yml"), "utf8");
const requireFromDesktop = createRequire(path.join(desktop, "package.json"));
const builderRequire = createRequire(requireFromDesktop.resolve("electron-builder/package.json"));
const appBuilderRequire = createRequire(builderRequire.resolve("app-builder-lib/package.json"));
const packageJson = JSON.parse(readFileSync(path.join(desktop, "package.json"), "utf8")) as {
  main: string;
  desktopName?: string;
};

type LinuxDesktopEntryHelper = {
  packager: {
    appInfo: { productName: string; sanitizedProductName: string; version: string };
    executableName: string;
    info: { metadata: { desktopName?: string } };
    config: { protocols: Array<{ name: string; schemes: string[] }> };
    platformSpecificBuildOptions: { syncDesktopName: boolean };
    fileAssociations: unknown[];
  };
  computeDesktopEntry(
    options: Record<string, unknown>,
    exec: string | null,
    extra: Record<string, string>,
  ): Promise<string>;
  getDesktopFileName(): string;
};

/** Build electron-builder's real Linux entry generator against this package's metadata. */
function linuxDesktopEntryHelper(): LinuxDesktopEntryHelper {
  const { LinuxTargetHelper } = builderRequire("app-builder-lib/out/targets/LinuxTargetHelper.js") as {
    LinuxTargetHelper: { prototype: object };
  };
  const helper = Object.create(LinuxTargetHelper.prototype) as LinuxDesktopEntryHelper;
  helper.packager = {
    appInfo: { productName: "Shiba", sanitizedProductName: "Shiba", version: "0.1.0" },
    executableName: "shiba",
    info: { metadata: { desktopName: packageJson.desktopName } },
    config: { protocols: [{ name: "Shiba", schemes: ["shiba"] }] },
    platformSpecificBuildOptions: { syncDesktopName: true },
    fileAssociations: [],
  };
  return helper;
}

function fuses(): Record<string, string> {
  const start = config.indexOf("electronFuses:");
  expect(start).toBeGreaterThan(-1);
  const block = config.slice(start + "electronFuses:".length);
  const end = block.search(/^\S/m);
  const body = end === -1 ? block : block.slice(0, end);
  return Object.fromEntries(
    [...body.matchAll(/^ {2}([A-Za-z]+): (\S+)$/gm)].map((m) => [m[1] as string, m[2] as string]),
  );
}

describe("executable artifact identity", () => {
  it("uses an executable filename electron-builder can emit on Linux and Windows", () => {
    expect(config).toMatch(/^executableName: shiba$/m);
    expect(config).toMatch(/^ {2}target: AppImage$/m);
    expect(config).toMatch(/^win:\n(?: {2}.+\n)+/m);
  });
});

describe("electron fuses", () => {
  it("disables the node, inspect, and file-privilege escape hatches", () => {
    const values = fuses();
    expect(values.runAsNode).toBe("false");
    expect(values.enableNodeOptionsEnvironmentVariable).toBe("false");
    expect(values.enableNodeCliInspectArguments).toBe("false");
    expect(values.grantFileProtocolExtraPrivileges).toBe("false");
  });

  it("pins the app to its asar and keeps integrity + cookie encryption on", () => {
    const values = fuses();
    expect(values.onlyLoadAppFromAsar).toBe("true");
    expect(values.enableEmbeddedAsarIntegrityValidation).toBe("true");
    expect(values.enableCookieEncryption).toBe("true");
  });

  it("carries no fuse set to an insecure value", () => {
    const insecure = new Set([
      "runAsNode",
      "enableNodeOptionsEnvironmentVariable",
      "enableNodeCliInspectArguments",
      "enableCookieEncryption",
      "onlyLoadAppFromAsar",
      "enableEmbeddedAsarIntegrityValidation",
      "grantFileProtocolExtraPrivileges",
    ]);
    for (const [name] of Object.entries(fuses())) expect(insecure).toContain(name);
  });
});

describe("Linux desktop entry", () => {
  it("uses a reverse-DNS identity and synchronizes the installed desktop filename", () => {
    expect(packageJson.desktopName).toBe("dev.tryshiba.shiba");
    expect(config).toMatch(/^linux:\n(?: {2}#.*\n)* {2}syncDesktopName: true$/m);
    expect(linuxDesktopEntryHelper().getDesktopFileName()).toBe(packageJson.desktopName);
  });

  it("generates a matching shiba: scheme-handler entry", async () => {
    const helper = linuxDesktopEntryHelper();
    const entry = await helper.computeDesktopEntry({}, "AppRun %U", {});
    expect(entry).toContain(`StartupWMClass=${packageJson.desktopName}`);
    expect(entry).toContain("MimeType=x-scheme-handler/shiba;");
    expect(entry).toContain("Exec=AppRun %U");
  });
});

describe("Windows installer", () => {
  it("builds an x64 NSIS installer with explicit user-controlled install location", () => {
    expect(config).toMatch(/^win:\n {2}target:\n {4}- target: nsis\n {6}arch: \[x64\]$/m);
    expect(config).toMatch(/^ {2}oneClick: false$/m);
    expect(config).toMatch(/^ {2}allowToChangeInstallationDirectory: true$/m);
  });
});

describe("macOS bundle", () => {
  it("uses the ad-hoc identity and no Developer ID", () => {
    const identities = [...config.matchAll(/^ {2}identity: (.+)$/gm)].map((m) => m[1]?.trim());
    expect(identities).toEqual(['"-"']);
  });

  it("resolves hardened runtime and microphone permission for the app and its helpers without notarization", async () => {
    type MacOptions = { notarize?: boolean; requirements?: string };
    const { getConfig } = builderRequire("app-builder-lib/out/util/config/config.js") as {
      getConfig(projectDir: string): Promise<{ mac: MacOptions }>;
    };
    const { MacTargetHelper } = builderRequire("app-builder-lib/out/mac/MacTargetHelper.js") as {
      MacTargetHelper: new (packager: {
        resourceList: string[];
        info: { buildResourcesDir: string };
        platformSpecificBuildOptions: MacOptions;
      }) => {
        getOptionsForFile(
          appPath: string,
          isMas: boolean,
          options: MacOptions,
        ): Promise<(file: string) => { hardenedRuntime: boolean; entitlements: string }>;
      };
    };
    const { parse } = appBuilderRequire("plist") as {
      parse(xml: string): Record<string, unknown>;
    };
    const { mac } = await getConfig(desktop);
    expect(mac.notarize).toBe(false);
    const buildResourcesDir = path.join(desktop, "build");
    const helper = new MacTargetHelper({
      resourceList: existsSync(buildResourcesDir) ? readdirSync(buildResourcesDir) : [],
      info: { buildResourcesDir },
      platformSpecificBuildOptions: mac,
    });
    const app = "shiba.app";
    const optionsFor = await helper.getOptionsForFile(app, false, mac);
    for (const bundle of [app, `${app}/Contents/Frameworks/Shiba Helper.app`]) {
      const { hardenedRuntime, entitlements } = optionsFor(bundle);
      expect(hardenedRuntime).toBe(true);
      const permissions = parse(readFileSync(path.resolve(desktop, entitlements), "utf8"));
      expect(permissions["com.apple.security.device.audio-input"], bundle).toBe(true);
    }
  });

  it("declares microphone use honestly in the bundle info", () => {
    expect(config).toMatch(/NSMicrophoneUsageDescription: .*only while you dictate or use voice input/);
    expect(config).toMatch(/NSMicrophoneUsageDescription: .*Workers AI speech-to-text model/);
  });

  it("names every artifact by architecture", () => {
    expect(config).toMatch(/^ {2}artifactName: "\$\{productName\}-\$\{version\}-\$\{arch\}\.\$\{ext\}"$/m);
  });

  it("ships the setup page unpacked where file: can read it", () => {
    const unpacked = config.slice(config.indexOf("asarUnpack:"));
    expect(unpacked).toContain("dist/setup.html");
    expect(unpacked).toContain("dist/setup.js");
    for (const asset of ["dist/capture.html", "dist/capture.css", "dist/capture-ui.js"]) {
      expect(unpacked).toContain(asset);
    }
    // The native diff window is gone; nothing may keep unpacking its assets.
    expect(unpacked).not.toContain("diff.html");
  });
});

describe("daemon resources", () => {
  it("ships the daemon scripts it forks outside the asar", () => {
    const resources = [...config.matchAll(/^ {2}- from: (.+)$/gm)].map((m) => m[1]?.trim() ?? "");
    expect(resources).toContain("../../scripts/shiba-local-daemon.ts");
    for (const from of resources) {
      // Sources are tracked; the packaged artifact is built later, so nothing
      // here may depend on dist/ existing when unit tests run.
      expect(existsSync(path.resolve(desktop, from))).toBe(true);
    }
  });

  it("points main at the compiled entry the asar holds", () => {
    // Not asserted on disk: the desktop gate runs unit tests before building.
    expect(packageJson.main).toBe("dist/main.js");
  });

  it("does not publish automatically and keeps the release human-gated", () => {
    expect(config).toMatch(/^ {2}releaseType: draft$/m);
  });
});

describe("unsigned GitHub release channel", () => {
  const repo = path.resolve(desktop, "../..");
  const releaseWorkflow = readFileSync(path.join(repo, ".github/workflows/release.yml"), "utf8");
  const desktopWorkflow = readFileSync(path.join(repo, ".github/workflows/desktop.yml"), "utf8");
  const signingSecrets = /CSC_(LINK|KEY_PASSWORD)|APPLE_(ID|API_KEY|API_KEY_ID|API_ISSUER|APP_SPECIFIC_PASSWORD|TEAM_ID)/;

  it("builds the macOS artifacts from the release workflow that creates the release", () => {
    expect(releaseWorkflow).toMatch(/^ {2}desktop-macos:$/m);
    expect(releaseWorkflow).toMatch(/apps\/desktop\/scripts\/package-macos\.sh "\$RELEASE_VERSION"/);
    expect(releaseWorkflow).toMatch(/gh release upload "\$RELEASE_TAG"/);
    expect(releaseWorkflow).toContain("Shiba-$RELEASE_VERSION-$arch.$ext");
  });

  it("needs no signing credential and never publishes from electron-builder", () => {
    expect(releaseWorkflow).not.toMatch(signingSecrets);
    expect(desktopWorkflow).not.toMatch(signingSecrets);
    expect(desktopWorkflow).not.toMatch(/--publish always/);
    expect(releaseWorkflow).not.toMatch(/--publish always/);
    expect(releaseWorkflow).toMatch(/package-macos\.sh "\$RELEASE_VERSION"/);
  });

  it("packages through one script that refuses a build without the expected artifacts", () => {
    const script = readFileSync(path.join(desktop, "scripts/package-macos.sh"), "utf8");
    expect(script).toContain("--publish never");
    expect(script).toContain("Signature=adhoc");
    expect(script).toMatch(/missing expected artifact/);
  });
});
