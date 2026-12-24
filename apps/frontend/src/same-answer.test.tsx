// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useRowLimit } from "./row-limit";
import { reuseSame } from "./same-answer";

afterEach(cleanup);

const row = (id: string, title = id) => ({ id, title, tags: ["a"] });

describe("reuseSame", () => {
  it("returns the last answer itself when nothing changed", () => {
    const last = { items: [row("1"), row("2")], next: null };
    expect(reuseSame(last, structuredClone(last))).toBe(last);
  });

  it("keeps the rows that did not change, also when they moved", () => {
    const last = [row("1"), row("2"), row("3")];
    const next = reuseSame(last, [row("new"), row("1"), row("2", "Renamed")]);
    expect(next).toEqual([row("new"), row("1"), row("2", "Renamed")]);
    expect(next[1]).toBe(last[0]);
    expect(next[2]).not.toBe(last[1]);
    expect(next[2]?.tags).toBe(last[1]?.tags);
  });

  it("does not hide a field that went away or a value that is now undefined", () => {
    const last = { id: "1", error: "Failed" as string | undefined };
    expect(reuseSame(last, { id: "1" })).toEqual({ id: "1" });
    expect("error" in reuseSame(last, { id: "1" })).toBe(false);
    expect(reuseSame({ id: "1" }, { id: "1", error: undefined })).toHaveProperty("error", undefined);
  });
});

describe("useRowLimit", () => {
  it("draws one screen of rows first and then all of them", () => {
    const drawn: number[] = [];
    function List({ rows }: { rows: number }) {
      const limit = useRowLimit(rows);
      const shown = Math.min(rows, limit);
      drawn.push(shown);
      return <p>{shown} rows</p>;
    }
    const { rerender } = render(<List rows={0} />);
    rerender(<List rows={300} />);
    expect(drawn).toEqual([0, 40, 300]);
    rerender(<List rows={500} />);
    expect(screen.getByText("500 rows")).toBeTruthy();
    expect(drawn.at(-1)).toBe(500);
  });
});
