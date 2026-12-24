import { createRouter } from "@tanstack/react-router";
import { SessionPending } from "./components/SessionPending";
import { routeTree } from "./routeTree.gen";

// TanStack Start's required router entry (src/router.tsx → getRouter).
export function getRouter() {
  // No basepath: one splat route serves every view path; the shell file still lives at /app/index.html.
  return createRouter({
    routeTree,
    // The shell SSRs only the root, so every path must first paint this exact markup or React logs #418.
    defaultPendingComponent: SessionPending,
    // The page behind it opens with the same screen, so the default 500 ms minimum would only add a wait.
    defaultPendingMinMs: 0,
    trailingSlash: "always",
  });
}
