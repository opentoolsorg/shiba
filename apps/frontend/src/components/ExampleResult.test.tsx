// @vitest-environment happy-dom
import { BUSINESS_KITS, BUSINESS_TYPES, STARTER_PACKS } from "@shiba/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ExampleResult } from "./ExampleResult";

afterEach(cleanup);

describe("the example before the AI key", () => {
  it.each(BUSINESS_TYPES)("has a message and an answer for the first employee of %s", (type) => {
    render(<ExampleResult type={type} />);
    screen.getByText("Example. This answer was written in advance. Your AI employee writes its own when the key is connected.");
    const [message, answer] = screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.nextElementSibling?.textContent ?? "");
    // The pack decides who is first. An answer of another employee would not fit the message.
    expect(message).toBe(BUSINESS_KITS[type].samples[STARTER_PACKS[type].employees[0] ?? ""]);
    expect(answer).toMatch(/\[(add|check): /);
  });
});
