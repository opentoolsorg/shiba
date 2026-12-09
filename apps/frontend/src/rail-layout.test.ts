import { describe, expect, it } from "vitest";
import {
  RAIL_LAYOUT_STORAGE_KEY,
  defaultRailLayout,
  isDefaultRailLayout,
  moveRailArea,
  parseRailLayout,
  pinRailArea,
  railPlacement,
  readRailLayout,
  setRailAreaVisible,
  writeRailLayout,
} from "./rail-layout";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => void values.delete(key),
    setItem: (key, value) => void values.set(key, value),
  };
}

describe("rail layout", () => {
  it("ships Employees, Chats and Work on the rail and the rest in More", () => {
    expect(railPlacement(defaultRailLayout())).toEqual({
      rail: ["agents", "chat", "work"],
      more: ["files", "extensions", "automations"],
    });
  });

  it("falls back to the default for missing, malformed or non-array values", () => {
    for (const raw of [null, "{not json", '{"agents":true}']) {
      expect(parseRailLayout(raw)).toEqual(defaultRailLayout());
    }
  });

  it("drops unknown and repeated ids, appends missing areas and keeps Work visible", () => {
    const layout = parseRailLayout(
      JSON.stringify([
        { id: "files", visible: true },
        { id: "settings", visible: true },
        { id: "nope", visible: true },
        { id: "files", visible: false },
        { id: "work", visible: false },
        { id: "chat", visible: "yes" },
      ]),
    );
    expect(layout).toEqual([
      { id: "files", visible: true },
      { id: "work", visible: true },
      { id: "agents", visible: true },
      { id: "chat", visible: true },
      { id: "extensions", visible: false },
      { id: "automations", visible: false },
    ]);
  });

  it("round-trips through storage and survives storage that throws", () => {
    const storage = memoryStorage();
    const layout = pinRailArea(defaultRailLayout(), "files");
    writeRailLayout(storage, layout);
    expect(storage.getItem(RAIL_LAYOUT_STORAGE_KEY)).not.toBeNull();
    expect(readRailLayout(storage)).toEqual(layout);
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readRailLayout(broken)).toEqual(defaultRailLayout());
    expect(() => writeRailLayout(broken, layout)).not.toThrow();
  });

  it("pins an area right after the icons already on the rail", () => {
    const reordered = moveRailArea(defaultRailLayout(), "automations", -1);
    const pinned = pinRailArea(reordered, "automations");
    expect(railPlacement(pinned).rail).toEqual(["agents", "chat", "work", "automations"]);
    expect(pinRailArea(pinned, "automations")).toBe(pinned);
  });

  it("moves one step at a time and ignores moves past either end", () => {
    const layout = defaultRailLayout();
    expect(
      moveRailArea(layout, "chat", -1)
        .map((entry) => entry.id)
        .slice(0, 2),
    ).toEqual(["chat", "agents"]);
    expect(moveRailArea(layout, "agents", -1)).toBe(layout);
    expect(moveRailArea(layout, "automations", 1)).toBe(layout);
  });

  it("hides and shows areas but never hides Work", () => {
    const layout = defaultRailLayout();
    expect(railPlacement(setRailAreaVisible(layout, "chat", false)).more).toContain("chat");
    expect(setRailAreaVisible(layout, "work", false)).toBe(layout);
    expect(isDefaultRailLayout(layout)).toBe(true);
    expect(isDefaultRailLayout(setRailAreaVisible(layout, "files", true))).toBe(false);
  });
});
