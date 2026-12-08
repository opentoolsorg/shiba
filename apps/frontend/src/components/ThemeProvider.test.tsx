// @vitest-environment happy-dom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider, useTheme } from "./ThemeProvider";

function Probe() {
  const { theme, setTheme } = useTheme();
  return (
    <button type="button" onClick={() => setTheme("light")}>
      {theme}
    </button>
  );
}

const setCookie = (value: string) => {
  // biome-ignore lint/suspicious/noDocumentCookie: simulating the website writing the shared cookie.
  document.cookie = value;
};
const clearCookie = () => setCookie("shiba-theme=; Path=/; Max-Age=0");

beforeEach(() => {
  localStorage.clear();
  clearCookie();
});

afterEach(() => {
  cleanup();
  clearCookie();
});

describe("ThemeProvider shared preference", () => {
  it("mounts without injecting a script into the React tree", () => {
    const consoleError = vi.spyOn(console, "error");
    try {
      const { container } = render(<ThemeProvider><Probe /></ThemeProvider>);
      expect(container.querySelector("script")).toBeNull();
      expect(consoleError.mock.calls.flat().join("\n")).not.toContain("Encountered a script tag");
    } finally {
      consoleError.mockRestore();
    }
  });

  it("starts from the shared cookie instead of the stored or default theme", () => {
    localStorage.setItem("shiba-theme", "dark");
    setCookie("shiba-theme=light; Path=/");
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(screen.getByRole("button").textContent).toBe("light");
    expect(localStorage.getItem("shiba-theme")).toBe("light");
  });

  it("defaults to light and publishes it when no preference exists", () => {
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(screen.getByRole("button").textContent).toBe("light");
    expect(document.cookie).toContain("shiba-theme=light");
  });

  it("writes dashboard changes back to the shared cookie and follows site changes on focus", () => {
    setCookie("shiba-theme=dark; Path=/");
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    act(() => screen.getByRole("button").click());
    expect(document.cookie).toContain("shiba-theme=light");

    setCookie("shiba-theme=dark; Path=/");
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(screen.getByRole("button").textContent).toBe("dark");
  });
});
