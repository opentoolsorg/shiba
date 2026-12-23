// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { useState } from "react";
import { lazyView } from "./lazy-view";

afterEach(cleanup);

function Counter({ label }: { label: string }) {
  const [count, setCount] = useState(0);
  return <button type="button" onClick={() => setCount(count + 1)}>{label} {count}</button>;
}
const load = async () => ({ default: Counter });

it("shows the placeholder while the view loads, and keeps its state when the view is preloaded later", async () => {
  const View = lazyView(load);
  const page = render(<View label="Clicks" />);
  expect(screen.getByRole("status").textContent).toBe("Loading…");
  fireEvent.click(await screen.findByRole("button", { name: "Clicks 0" }));
  await View.preload();
  page.rerender(<View label="Taps" />);
  expect(screen.getByRole("button", { name: "Taps 1" })).toBeTruthy();
});

it("renders a preloaded view at once, without the placeholder", async () => {
  const View = lazyView(load);
  await View.preload();
  render(<View label="Clicks" />);
  expect(screen.getByRole("button", { name: "Clicks 0" })).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
});

it("shows nothing while a quiet view loads", async () => {
  const View = lazyView(load, { quiet: true });
  const { container } = render(<View label="Clicks" />);
  expect(container.textContent).toBe("");
  expect(await screen.findByRole("button", { name: "Clicks 0" })).toBeTruthy();
});

it("shows the stand-in when the chunk does not load, and the view once it does", async () => {
  let online = false;
  const View = lazyView(async () => {
    if (!online) throw new TypeError("Failed to fetch dynamically imported module");
    return load();
  }, { quiet: true, failed: () => <p role="alert">Not loaded</p> });
  const page = render(<View label="Clicks" />);
  expect((await screen.findByRole("alert")).textContent).toBe("Not loaded");
  page.unmount();
  online = true;
  await View.preload();
  render(<View label="Clicks" />);
  expect(screen.getByRole("button", { name: "Clicks 0" })).toBeTruthy();
});
