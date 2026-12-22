import { describe, expect, it } from "vitest";
import { foldRoomHistory, replaceRoomHistory } from "./room-history";

const at = (createdAt: number, messageId: string, body = messageId) => ({ createdAt, messageId, body });

describe("foldRoomHistory", () => {
  it("puts earlier pages before the latest window", () => {
    const window = [at(5, "e"), at(6, "f")];
    expect(foldRoomHistory([at(1, "a"), at(2, "b")], window).map((m) => m.messageId)).toEqual(["a", "b", "e", "f"]);
  });

  it("takes the window's copy of any message it covers, so edits and deletes show", () => {
    const history = [at(1, "a"), at(5, "e", "old text")];
    const folded = foldRoomHistory(history, [at(5, "e", ""), at(6, "f")]);
    expect(folded).toEqual([at(1, "a"), at(5, "e", ""), at(6, "f")]);
  });

  it("keeps a message that slid out of the window when newer ones arrived", () => {
    const loaded = foldRoomHistory([at(1, "a")], [at(2, "b"), at(3, "c")]);
    expect(foldRoomHistory(loaded, [at(3, "c"), at(4, "d")]).map((m) => m.messageId)).toEqual(["a", "b", "c", "d"]);
  });

  it("drops a history entry inside the window range that the server no longer returns", () => {
    expect(foldRoomHistory([at(1, "a"), at(4, "hidden")], [at(3, "c"), at(5, "e")]).map((m) => m.messageId)).toEqual(["a", "c", "e"]);
  });

  it("breaks a shared timestamp by message id", () => {
    expect(foldRoomHistory([at(3, "a"), at(3, "c")], [at(3, "b")]).map((m) => m.messageId)).toEqual(["a", "b"]);
  });
});

describe("replaceRoomHistory", () => {
  const history = [at(1, "a"), at(2, "b"), at(3, "c"), at(4, "d"), at(5, "e")];

  it("takes the new copies, drops what is gone there, and leaves the rest", () => {
    expect(replaceRoomHistory(history, [at(2, "b", "answer"), at(4, "d")])).toEqual([at(1, "a"), at(2, "b", "answer"), at(4, "d"), at(5, "e")]);
  });

  it("changes nothing for an empty page", () => expect(replaceRoomHistory(history, [])).toEqual(history));
});
