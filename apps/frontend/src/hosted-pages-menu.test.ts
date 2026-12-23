// @vitest-environment happy-dom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useHostedPagesAvailable } from "./hosted-pages-menu";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each([[200, true], [404, false], [503, true]])("asks once, only when a menu needs it, and reads %i as %s", async (status, available) => {
  const request = vi.fn(async () => new Response("{}", { status }));
  vi.stubGlobal("fetch", request);
  const { result, rerender } = renderHook(({ wanted }) => useHostedPagesAvailable(wanted), { initialProps: { wanted: false } });
  expect(request).not.toHaveBeenCalled();
  rerender({ wanted: true });
  await waitFor(() => expect(request).toHaveBeenCalledOnce());
  await waitFor(() => expect(result.current).toBe(available));
  rerender({ wanted: false });
  rerender({ wanted: true });
  expect(result.current).toBe(available);
});
