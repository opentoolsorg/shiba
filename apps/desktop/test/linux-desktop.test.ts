import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { linuxChromeDesktopName } from "../src/linux-desktop.js";

describe("linuxChromeDesktopName", () => {
  it("returns the installed desktop filename Electron must pass to GIO", () => {
    expect(linuxChromeDesktopName("dev.tryshiba.shiba")).toBe("dev.tryshiba.shiba.desktop");
    expect(linuxChromeDesktopName("dev.tryshiba.shiba.desktop")).toBe("dev.tryshiba.shiba.desktop");
    expect(linuxChromeDesktopName("")).toBeUndefined();
    expect(linuxChromeDesktopName(undefined)).toBeUndefined();
  });

  it("matches the packaged Linux desktop identity", () => {
    const packageJson = JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../package.json"), "utf8")) as { desktopName?: string };
    expect(linuxChromeDesktopName(packageJson.desktopName)).toBe("dev.tryshiba.shiba.desktop");
  });
});
