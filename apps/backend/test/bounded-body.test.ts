import { describe, expect, it } from "vitest";
import { abortable, boundedBody } from "../src/bounded-body.js";

describe("bounded reads", () => {
  it("accepts a body at the limit and refuses one byte more", async () => {
    expect(new TextDecoder().decode(await boundedBody(new Response("x".repeat(8)).body, 8))).toBe("x".repeat(8));
    await expect(boundedBody(new Response("x".repeat(9)).body, 8)).rejects.toThrow("read_gate_body_limit");
  });

  it("ends the wait at the abort, also when the work never answers", async () => {
    const controller = new AbortController();
    const wait = abortable(new Promise(() => {}), controller.signal);
    controller.abort(new Error("too slow"));
    await expect(wait).rejects.toThrow("too slow");
  });
});
