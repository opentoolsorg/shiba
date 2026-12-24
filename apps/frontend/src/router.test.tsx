// @vitest-environment happy-dom
import { createRootRoute, createRoute, Outlet, RouterProvider } from "@tanstack/react-router";
import { hydrate } from "@tanstack/react-router/ssr/client";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { getRouter } from "./router";

vi.mock("./routeTree.gen", () => {
  const root = createRootRoute({ component: Outlet });
  return { routeTree: root.addChildren([createRoute({ getParentRoute: () => root, path: "/$", component: () => <main>Dashboard</main> })]) };
});

const page = window as { $_TSR?: unknown };
afterEach(() => { cleanup(); vi.useRealTimers(); delete page.$_TSR; });

it("opens the dashboard as soon as its code is there, without a minimum time for the loading screen", async () => {
  vi.useFakeTimers();
  window.history.replaceState(null, "", "/home/");
  const router = getRouter();
  // The built page holds only the root, like the one that the server sends for every address.
  const [root] = router.matchRoutes(router.latestLocation);
  page.$_TSR = { buffer: [], h: () => {}, e: () => {}, router: { manifest: { routes: {} }, matches: [{ i: root?.id.replaceAll("/", "#"), s: "success", u: Date.now(), ssr: true }] } };
  await hydrate(router);
  render(<RouterProvider router={router} />);
  expect(screen.getByRole("status").textContent).toBe("Checking your session…");
  await act(() => vi.advanceTimersByTimeAsync(50));
  expect(screen.getByText("Dashboard")).toBeTruthy();
});
