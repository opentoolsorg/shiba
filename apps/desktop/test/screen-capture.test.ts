import { describe, expect, it } from "vitest";
import {
  encodeScreenshot,
  MAX_SCREENSHOT_BYTES,
  parseCaptureSelection,
  regionToImageRect,
  SCREEN_ACCESS_COPY,
  screenAccessStep,
  screenshotFileName,
} from "../src/screen-capture.js";

const windows = new Set(["window:42:0"]);

describe("parseCaptureSelection", () => {
  it("accepts a region, a listed window, and the whole screen", () => {
    expect(parseCaptureSelection({ kind: "region", rect: { x: 1, y: 2, width: 30, height: 40 } }, windows)).toEqual({
      kind: "region",
      rect: { x: 1, y: 2, width: 30, height: 40 },
    });
    expect(parseCaptureSelection({ kind: "window", id: "window:42:0" }, windows)).toEqual({ kind: "window", id: "window:42:0" });
    expect(parseCaptureSelection({ kind: "screen" }, windows)).toEqual({ kind: "screen" });
  });

  it("refuses anything it did not offer or cannot read", () => {
    const refused: unknown[] = [
      null,
      "screen",
      { kind: "window", id: "window:7:0" },
      { kind: "window", id: 42 },
      { kind: "region", rect: { x: 0, y: 0, width: 4, height: 40 } },
      { kind: "region", rect: { x: Number.NaN, y: 0, width: 40, height: 40 } },
      { kind: "region", rect: { x: 0, y: 0, width: Number.POSITIVE_INFINITY, height: 40 } },
      { kind: "region" },
      { kind: "file", path: "/etc/passwd" },
    ];
    for (const raw of refused) expect(parseCaptureSelection(raw, windows)).toBeNull();
  });
});

describe("regionToImageRect", () => {
  it("scales display DIPs to image pixels", () => {
    expect(regionToImageRect({ x: 10, y: 20, width: 100, height: 50 }, { width: 1440, height: 900 }, { width: 2880, height: 1800 })).toEqual({
      x: 20,
      y: 40,
      width: 200,
      height: 100,
    });
  });

  it("clamps to the image and refuses a region entirely off it", () => {
    expect(regionToImageRect({ x: -10, y: -10, width: 30, height: 30 }, { width: 100, height: 100 }, { width: 100, height: 100 })).toEqual({
      x: 0,
      y: 0,
      width: 20,
      height: 20,
    });
    expect(regionToImageRect({ x: 200, y: 0, width: 30, height: 30 }, { width: 100, height: 100 }, { width: 100, height: 100 })).toBeNull();
    expect(regionToImageRect({ x: 0, y: 0, width: 30, height: 30 }, { width: 0, height: 100 }, { width: 100, height: 100 })).toBeNull();
  });
});

describe("encodeScreenshot", () => {
  const image = (png: number, jpeg: number) => ({
    toPNG: () => new Uint8Array(png),
    toJPEG: () => new Uint8Array(jpeg),
  });
  const now = new Date(2026, 11, 10, 9, 5, 7);

  it("names files the chat upload accepts", () => {
    expect(screenshotFileName(now, "png")).toBe("screenshot-20261210-090507.png");
    expect(screenshotFileName(now, "png")).toMatch(/^[A-Za-z0-9][A-Za-z0-9._ ()-]{0,119}$/);
  });

  it("prefers PNG, falls back to JPEG over the upload limit, and refuses what still does not fit", () => {
    expect(encodeScreenshot(image(10, 5), now)).toMatchObject({ type: "image/png", name: "screenshot-20261210-090507.png" });
    expect(encodeScreenshot(image(MAX_SCREENSHOT_BYTES + 1, 5), now)).toMatchObject({ type: "image/jpeg", name: "screenshot-20261210-090507.jpg" });
    expect(encodeScreenshot(image(MAX_SCREENSHOT_BYTES + 1, MAX_SCREENSHOT_BYTES + 1), now)).toBeNull();
    expect(encodeScreenshot(image(0, 0), now)).toBeNull();
  });
});

describe("screen access", () => {
  it("captures directly off macOS and when granted", () => {
    expect(screenAccessStep("linux", "denied")).toBe("capture");
    expect(screenAccessStep("win32", "unknown")).toBe("capture");
    expect(screenAccessStep("darwin", "granted")).toBe("capture");
  });

  it("explains before macOS prompts, since a never-asked app also reads as denied", () => {
    expect(screenAccessStep("darwin", "denied")).toBe("explain");
    expect(screenAccessStep("darwin", "not-determined")).toBe("explain");
    expect(screenAccessStep("darwin", "restricted")).toBe("open-settings");
  });

  it("tells the person when capture happens and what leaves the computer", () => {
    expect(SCREEN_ACCESS_COPY.explain.detail).toContain("only when you ask for one");
    expect(SCREEN_ACCESS_COPY.explain.detail).toContain("Nothing is sent until you press Send");
    expect(SCREEN_ACCESS_COPY.openSettings.detail).toContain("Screen & System Audio Recording");
  });
});
