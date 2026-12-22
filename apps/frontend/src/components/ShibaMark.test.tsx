// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { COATS } from "@shiba/shared/crew-art";
import { SHIBA_BRAND_LOOK, ShibaFigure, ShibaMark } from "./ShibaMark";

afterEach(cleanup);

describe("Shiba brand mark", () => {
  it("renders the orange face of the crew, like the built-in employee", () => {
    render(<ShibaMark />);
    const logo = screen.getByRole("img", { name: "Shiba" });
    const svg = logo.querySelector("svg[data-brand-mark='shiba-crew']");
    expect(svg).toBeTruthy();
    expect(svg?.getAttribute("viewBox")).toBe("20 -13 160 160");
    expect(SHIBA_BRAND_LOOK).toEqual({ shape: "pointed", color: COATS.main, eyes: "pill", acc: "none" });
  });

  it("draws the shapes of the website's mark files", () => {
    const shapes = (svg: string) => new Set([...svg.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]));
    for (const [small, file] of [[false, "shiba-mark.svg"], [true, "favicon.svg"]] as const) {
      const { container, unmount } = render(<ShibaMark small={small} />);
      expect(shapes(container.innerHTML)).toEqual(shapes(readFileSync(resolve(import.meta.dirname, "../../../web/public", file), "utf8")));
      unmount();
    }
  });

  it("copies the website's icon files byte for byte", () => {
    const web = resolve(import.meta.dirname, "../../../web/public");
    const dashboard = resolve(import.meta.dirname, "../../public");
    expect(readFileSync(resolve(dashboard, "brand/shiba-mark.svg")).equals(readFileSync(resolve(web, "shiba-mark.svg")))).toBe(true);
    for (const file of ["favicon.svg", "favicon.ico", "favicon-32x32.png", "apple-touch-icon.png"]) {
      expect(readFileSync(resolve(dashboard, "app", file)).equals(readFileSync(resolve(web, file))), file).toBe(true);
    }
  });

  it("draws the full body in the asked state and hides it from assistive tech", () => {
    const { container, rerender } = render(<ShibaFigure />);
    expect(container.querySelector("svg.crew")?.getAttribute("data-state")).toBe("idle");
    rerender(<ShibaFigure state="done" />);
    expect(container.querySelector("svg.crew")?.getAttribute("data-state")).toBe("done");
    expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  });

  it("keeps the mark unsheeted so it sits on any surface", () => {
    render(<ShibaMark />);
    const logo = screen.getByRole("img", { name: "Shiba" });
    expect(logo.className).not.toContain("bg-(--card)");
    expect(logo.className).not.toContain("border");
  });

  it("names itself, or hides from assistive tech inside a named control", () => {
    render(<div>
      <ShibaMark label="Shiba Guard" className="size-5" />
      <button type="button" aria-label="Shiba Home"><ShibaMark className="size-7" decorative /></button>
    </div>);
    expect(screen.getByRole("img", { name: "Shiba Guard" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Shiba Home" })).toBeTruthy();
    expect(screen.queryByRole("img", { name: "Shiba" })).toBeNull();
  });

  it("takes a size class and can be decorative", () => {
    const { rerender } = render(<ShibaMark className="size-6" />);
    expect(screen.getByRole("img", { name: "Shiba" }).className).toContain("size-6");
    rerender(<ShibaMark decorative />);
    expect(screen.queryByRole("img", { name: "Shiba" })).toBeNull();
  });
});
