import type { DesktopScreenshot, QuickPanelIntent } from "@shiba/shared";
import { describe, expect, it } from "vitest";
import { createPanelIntentQueue } from "../src/panel-intents.js";

const shot = (name: string): DesktopScreenshot => ({ name, type: "image/png", bytes: new Uint8Array([1]) });

describe("panel intent queue", () => {
  it("holds intents until the page subscribes, then delivers them in order", () => {
    const sent: QuickPanelIntent[] = [];
    const queue = createPanelIntentQueue((intent) => sent.push(intent));
    queue.push({ kind: "dictate" });
    queue.push({ kind: "attach", screenshot: shot("a.png") });
    expect(sent).toEqual([]);
    queue.ready();
    expect(sent.map((intent) => intent.kind)).toEqual(["dictate", "attach"]);
    queue.push({ kind: "dictate" });
    expect(sent).toHaveLength(3);
  });

  it("holds again after the page reloads", () => {
    const sent: QuickPanelIntent[] = [];
    const queue = createPanelIntentQueue((intent) => sent.push(intent));
    queue.ready();
    queue.reset();
    queue.push({ kind: "dictate" });
    expect(sent).toEqual([]);
    expect(queue.pending()).toBe(1);
  });

  it("keeps only the newest held screenshot", () => {
    const sent: QuickPanelIntent[] = [];
    const queue = createPanelIntentQueue((intent) => sent.push(intent));
    queue.push({ kind: "attach", screenshot: shot("old.png") });
    queue.push({ kind: "dictate" });
    queue.push({ kind: "attach", screenshot: shot("new.png") });
    queue.ready();
    expect(sent).toEqual([{ kind: "dictate" }, { kind: "attach", screenshot: shot("new.png") }]);
  });

  it("bounds what it holds", () => {
    const queue = createPanelIntentQueue(() => {});
    for (let i = 0; i < 20; i += 1) queue.push({ kind: "dictate" });
    expect(queue.pending()).toBe(8);
  });
});
