// @vitest-environment happy-dom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { usePendingQuestions } from "./pending-questions";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("reads Needs you questions once per mount instead of duplicating the poll's first load", async () => {
  const question = { runId: "run-1", askId: "ask-1", prompt: "Which branch?", updatedAt: 1 };
  const fetchMock = vi.fn(async () => Response.json({ questions: [question] }));
  vi.stubGlobal("fetch", fetchMock);
  const { result } = renderHook(() => usePendingQuestions(true));
  await waitFor(() => expect(result.current).toEqual([question]));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith("/api/needs-you", expect.objectContaining({ credentials: "same-origin", cache: "no-store" }));
});

it("makes no read while disabled", async () => {
  const fetchMock = vi.fn(async () => Response.json({ questions: [] }));
  vi.stubGlobal("fetch", fetchMock);
  const { result } = renderHook(() => usePendingQuestions(false));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  expect(result.current).toEqual([]);
  expect(fetchMock).not.toHaveBeenCalled();
});
