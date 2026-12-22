// @vitest-environment happy-dom
import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AGENT_MASCOT_ACCS, AGENT_MASCOT_EYES, AGENT_MASCOT_FURS, AGENT_MASCOT_SHAPES, defaultLookFor } from "@shiba/shared";
import { AgentLookStyler } from "./AgentLookStyler";

afterEach(cleanup);

it("supports roving focus, wraparound and Home/End for Coat color", async () => {
  function Harness() {
    const [look, setLook] = useState(defaultLookFor("shiba"));
    return <AgentLookStyler id="shiba" {...look} onCustomize={setLook} onAutomatic={() => {}} />;
  }
  render(<Harness />);
  const radios = within(screen.getByRole("radiogroup", { name: "Coat color" })).getAllByRole("radio");
  expect(radios.filter((radio) => radio.tabIndex === 0)).toHaveLength(1);
  const first = radios[0]!;
  const last = radios.at(-1)!;
  fireEvent.keyDown(first, { key: "End" });
  await waitFor(() => expect(document.activeElement).toBe(last));
  expect(last.getAttribute("aria-checked")).toBe("true");
  fireEvent.keyDown(last, { key: "ArrowRight" });
  await waitFor(() => expect(document.activeElement).toBe(first));
  expect(first.getAttribute("aria-checked")).toBe("true");
  fireEvent.keyDown(first, { key: "ArrowLeft" });
  await waitFor(() => expect(document.activeElement).toBe(last));
  expect(last.getAttribute("aria-checked")).toBe("true");
  fireEvent.keyDown(last, { key: "Home" });
  await waitFor(() => expect(document.activeElement).toBe(first));
  expect(first.getAttribute("aria-checked")).toBe("true");
  expect(first.getAttribute("aria-label")).toBe(AGENT_MASCOT_FURS[0]?.label);
  expect(radios.filter((radio) => radio.tabIndex === 0)).toHaveLength(1);
});

it("previews the generated portrait for an automatic custom employee", () => {
  const { container } = render(<AgentLookStyler id="research-partner" shape="" color="" eyes="" acc="" onCustomize={() => {}} onAutomatic={() => {}} />);
  expect(container.querySelector("svg.shiba-agent-mascot")).toBeTruthy();
  expect(container.querySelector("svg[data-brand-mark='shiba-crew']")).toBeNull();
});

it("names each mark, expression and thing to wear by what it shows", () => {
  render(<AgentLookStyler id="research-partner" shape="" color="" eyes="" acc="" onCustomize={() => {}} onAutomatic={() => {}} />);
  for (const [group, count, sample] of [["Extra", AGENT_MASCOT_SHAPES.length, "Bow tie"], ["Expression", AGENT_MASCOT_EYES.length, "Hearts"], ["Headwear", AGENT_MASCOT_ACCS.length, "Red beret"]] as const) {
    const names = within(screen.getByRole("group", { name: group })).getAllByRole("button").map((button) => button.getAttribute("aria-label"));
    expect(new Set(names).size).toBe(count);
    expect(names).toContain(sample);
  }
});
