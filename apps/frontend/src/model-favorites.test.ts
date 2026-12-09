// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { readModelFavorites, writeModelFavorites } from "./model-favorites";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

it("reads back the exact route IDs saved for that actor", () => {
  expect(readModelFavorites("ada@example.test")).toEqual([]);
  writeModelFavorites("ada@example.test", ["openai/gpt-5.3-codex", "openai-subscription/gpt-5.3-codex"]);
  expect(readModelFavorites("ada@example.test")).toEqual(["openai/gpt-5.3-codex", "openai-subscription/gpt-5.3-codex"]);
  writeModelFavorites("ada@example.test", ["openai-subscription/gpt-5.3-codex"]);
  expect(readModelFavorites("ada@example.test")).toEqual(["openai-subscription/gpt-5.3-codex"]);
});

it("keeps each actor's favorites separate", () => {
  writeModelFavorites("ada@example.test", ["alpha/model"]);
  writeModelFavorites("bo@example.test", ["beta/model"]);
  expect(readModelFavorites("ada@example.test")).toEqual(["alpha/model"]);
  expect(readModelFavorites("bo@example.test")).toEqual(["beta/model"]);
  expect(readModelFavorites("cy@example.test")).toEqual([]);
});

it("ignores malformed storage and filters invalid or duplicate entries", () => {
  writeModelFavorites("ada@example.test", ["openai/gpt-5.3-codex"]);
  const key = localStorage.key(0) as string;
  localStorage.setItem(key, "{");
  expect(readModelFavorites("ada@example.test")).toEqual([]);
  localStorage.setItem(key, "{}");
  expect(readModelFavorites("ada@example.test")).toEqual([]);
  localStorage.setItem(key, JSON.stringify(["alpha/model", 42, null, "", "  ", "alpha/model", "beta/model"]));
  expect(readModelFavorites("ada@example.test")).toEqual(["alpha/model", "beta/model"]);
});

it("does not throw when browser storage is unavailable", () => {
  vi.spyOn(localStorage, "getItem").mockImplementation(() => { throw new Error("Blocked"); });
  vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("Blocked"); });
  expect(readModelFavorites("ada@example.test")).toEqual([]);
  expect(() => writeModelFavorites("ada@example.test", ["alpha/model"])).not.toThrow();
});
