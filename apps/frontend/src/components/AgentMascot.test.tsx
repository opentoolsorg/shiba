// @vitest-environment happy-dom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  AGENT_MASCOT_ACCS,
  AGENT_MASCOT_EYES,
  AGENT_MASCOT_SHAPES,
  resolveAgentMascotLook,
  type AgentMascotLook,
} from "@shiba/shared";
import { COATS, CREW_PATHS } from "@shiba/shared/crew-art";
import { AgentMascot } from "./AgentMascot";

afterEach(cleanup);

const LOOK: AgentMascotLook = { shape: "pointed", color: "#7fa9d6", eyes: "pill", acc: "none" };

/** The drawing without the choice attributes and the generated id, so only the art counts. */
function art(look: AgentMascotLook, small = false): string {
  const { container, unmount } = render(<AgentMascot look={look} small={small} />);
  const markup = container.querySelector("svg")!.innerHTML.replace(/mascot[\w-]+/g, "clip");
  unmount();
  return markup;
}

describe("AgentMascot", () => {
  it("renders a bot whose name matches an inherited object property", () => {
    const { container } = render(<AgentMascot look={resolveAgentMascotLook({ id: "constructor", role: "custom" })} />);
    expect(container.querySelector("svg")?.getAttribute("data-color")).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("draws the crew head with its ears, visor, eyes, mark and thing to wear", () => {
    const { container } = render(<AgentMascot look={{ shape: "hex", color: "#2a3138", eyes: "happy", acc: "loupe" }} expression="squint" live label="Reviewer" />);
    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("data-shape")).toBe("hex");
    expect(svg?.getAttribute("data-color")).toBe("#2a3138");
    expect(svg?.getAttribute("data-eyes")).toBe("happy");
    expect(svg?.getAttribute("data-expression")).toBe("squint");
    expect(svg?.getAttribute("data-acc")).toBe("loupe");
    expect(svg?.getAttribute("data-live")).toBe("true");
    expect(svg?.getAttribute("data-renderer")).toBe("crew");
    expect(svg?.getAttribute("role")).toBe("img");
    expect(svg?.getAttribute("aria-label")).toBe("Reviewer");
    expect(container.querySelectorAll(`[data-part="ears"] path[d="${CREW_PATHS.ear}"]`)).toHaveLength(2);
    expect(container.querySelector(`[data-part="head"] path[d="${CREW_PATHS.head}"]`)?.getAttribute("fill")).toBe("#2a3138");
    expect(container.querySelector(`[data-part="visor"] path[d="${CREW_PATHS.visor}"]`)).toBeTruthy();
    expect(container.querySelectorAll('[data-part="eyes"] [data-eye]')).toHaveLength(2);
    expect(container.querySelector('[data-part="mark"]')).toBeTruthy();
    expect(container.querySelector('[data-part="accessory"]')).toBeTruthy();
    expect(container.querySelector('[data-part="antenna"]')).toBeNull();
  });

  it.each([false, true])("draws every mark, expression and thing to wear differently (small: %s)", (small) => {
    expect(new Set(AGENT_MASCOT_SHAPES.map((shape) => art({ ...LOOK, shape }, small))).size).toBe(AGENT_MASCOT_SHAPES.length);
    expect(new Set(AGENT_MASCOT_EYES.map((eyes) => art({ ...LOOK, eyes }, small))).size).toBe(AGENT_MASCOT_EYES.length);
    expect(new Set(AGENT_MASCOT_ACCS.map((acc) => art({ ...LOOK, acc }, small))).size).toBe(AGENT_MASCOT_ACCS.length);
  });

  it("gives each drawing on a page its own id", () => {
    const { container } = render(<>{AGENT_MASCOT_SHAPES.map((shape) => <AgentMascot key={shape} look={{ ...LOOK, shape }} />)}</>);
    const ids = [...container.querySelectorAll("[id]")].map((node) => node.id);
    expect(ids).toHaveLength(AGENT_MASCOT_SHAPES.length);
    expect(new Set(ids).size).toBe(ids.length);
    for (const svg of container.querySelectorAll("svg")) {
      expect(svg.querySelector("[clip-path]")?.getAttribute("clip-path")).toBe(`url(#${svg.querySelector("clipPath")?.id})`);
    }
  });

  it("puts a light rim around a dark coat so it does not vanish on a dark card", () => {
    const dark = render(<AgentMascot look={{ ...LOOK, color: "#2a3138" }} />).container;
    expect(dark.querySelector('[data-part="rim"]')).toBeTruthy();
    expect(dark.querySelector('[data-part="visor"] path')?.getAttribute("stroke")).not.toBe("#2a1a1c");
    cleanup();
    const light = render(<AgentMascot look={{ ...LOOK, color: COATS.main }} />).container;
    expect(light.querySelector('[data-part="rim"]')).toBeNull();
  });

  it("omits the mark and the thing to wear when the look has none", () => {
    const { container } = render(<AgentMascot look={LOOK} />);
    expect(container.querySelector('[data-part="accessory"]')).toBeNull();
    expect(container.querySelector('[data-part="mark"]')).toBeNull();
    expect(container.querySelector("svg")?.getAttribute("data-acc")).toBe("none");
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });
});
