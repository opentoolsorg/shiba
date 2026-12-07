// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { visibleComposerInput } from "./composer-focus";

afterEach(() => { document.body.innerHTML = ""; });

describe("visibleComposerInput", () => {
  it("skips a disabled composer and returns the enabled one after it", () => {
    document.body.innerHTML = `
      <textarea data-composer-input disabled></textarea>
      <textarea data-composer-input id="enabled"></textarea>`;
    expect(visibleComposerInput()?.id).toBe("enabled");
  });

  it("skips a composer parked under display none", () => {
    document.body.innerHTML = `
      <div style="display: none"><textarea data-composer-input id="parked"></textarea></div>
      <textarea data-composer-input id="shown"></textarea>`;
    expect(visibleComposerInput()?.id).toBe("shown");
  });
});
