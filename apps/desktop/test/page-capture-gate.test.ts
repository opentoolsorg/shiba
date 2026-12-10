import { describe, expect, it } from "vitest";
import {
  PAGE_CAPTURE_INTERVAL_MS,
  USER_INPUT_WINDOW_MS,
  captureRequesterLabel,
  createPageCaptureGate,
} from "../src/page-capture-gate.js";

const dashboard = {};
const panel = {};

describe("page capture gate", () => {
  it("refuses a page request with no trusted input on its window", () => {
    expect(createPageCaptureGate().admit(dashboard, 1_000)).toBe("needs_user_action");
  });

  it("admits a request right after a click or key press on the asking window", () => {
    const click = createPageCaptureGate();
    click.noteInput(dashboard, "mouseDown", 1_000);
    expect(click.admit(dashboard, 1_200)).toBeNull();

    const key = createPageCaptureGate();
    key.noteInput(panel, "rawKeyDown", 1_000);
    expect(key.admit(panel, 1_000 + USER_INPUT_WINDOW_MS)).toBeNull();
  });

  it("refuses when the last input is older than the input window", () => {
    const gate = createPageCaptureGate();
    gate.noteInput(dashboard, "mouseUp", 1_000);
    expect(gate.admit(dashboard, 1_000 + USER_INPUT_WINDOW_MS + 1)).toBe("needs_user_action");
  });

  it("does not count pointer movement, scrolling, or input on another window", () => {
    const gate = createPageCaptureGate();
    gate.noteInput(dashboard, "mouseMove", 1_000);
    gate.noteInput(dashboard, "mouseWheel", 1_000);
    gate.noteInput(dashboard, "mouseEnter", 1_000);
    gate.noteInput(panel, "mouseDown", 1_000);
    expect(gate.admit(dashboard, 1_100)).toBe("needs_user_action");
  });

  it("spends the input on one request", () => {
    const gate = createPageCaptureGate();
    gate.noteInput(dashboard, "mouseDown", 1_000);
    expect(gate.admit(dashboard, 1_100)).toBeNull();
    gate.settle();
    expect(gate.admit(dashboard, 1_200)).toBe("needs_user_action");
  });

  it("refuses a second request while one is pending", () => {
    const gate = createPageCaptureGate();
    gate.noteInput(dashboard, "mouseDown", 1_000);
    expect(gate.admit(dashboard, 1_000)).toBeNull();
    gate.noteInput(panel, "mouseDown", 30_000);
    expect(gate.admit(panel, 30_000)).toBe("busy");
    gate.settle();
    gate.noteInput(panel, "mouseDown", 30_100);
    expect(gate.admit(panel, 30_100)).toBeNull();
  });

  it("allows one page request per interval across windows", () => {
    const gate = createPageCaptureGate();
    gate.noteInput(dashboard, "mouseDown", 1_000);
    expect(gate.admit(dashboard, 1_000)).toBeNull();
    gate.settle();

    gate.noteInput(panel, "mouseDown", 2_000);
    expect(gate.admit(panel, 2_000)).toBe("rate_limited");
    gate.noteInput(dashboard, "keyDown", 1_000 + PAGE_CAPTURE_INTERVAL_MS - 1);
    expect(gate.admit(dashboard, 1_000 + PAGE_CAPTURE_INTERVAL_MS - 1)).toBe("rate_limited");

    gate.noteInput(dashboard, "mouseDown", 1_000 + PAGE_CAPTURE_INTERVAL_MS);
    expect(gate.admit(dashboard, 1_000 + PAGE_CAPTURE_INTERVAL_MS)).toBeNull();
  });

  it("does not spend the interval on a refused request", () => {
    const gate = createPageCaptureGate();
    expect(gate.admit(dashboard, 1_000)).toBe("needs_user_action");
    gate.noteInput(dashboard, "mouseDown", 1_500);
    expect(gate.admit(dashboard, 1_500)).toBeNull();
  });

  it("limits page requests to one per 10 seconds and one pending", () => {
    expect(PAGE_CAPTURE_INTERVAL_MS).toBe(10_000);
    expect(USER_INPUT_WINDOW_MS).toBe(1_000);
  });
});

describe("capture requester label", () => {
  it("names the Shiba window that asked", () => {
    expect(captureRequesterLabel("Shiba dashboard")).toBe("Shiba dashboard is requesting a screenshot.");
    expect(captureRequesterLabel("Shiba quick panel")).toBe("Shiba quick panel is requesting a screenshot.");
  });
});
