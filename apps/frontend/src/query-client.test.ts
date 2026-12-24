// @vitest-environment happy-dom
import { act, renderHook, waitFor } from "@testing-library/react";
import { onlineManager, useQuery } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { answersBelongTo } from "./last-answers";
import { queryClient, useChange } from "./query-client";
import { TeamWorkspaceRequestError } from "./team-workspaces-client";

const KEY = ["ws", "things"];
const read = (answer: () => Promise<string>) => renderHook(() => {
  // The hook draws again only for the values that are read here.
  const { data, isError, refetch } = useQuery({ queryKey: KEY, queryFn: answer, retry: false }, queryClient);
  return { data, isError, refetch };
});

afterEach(() => {
  onlineManager.setOnline(true);
  answersBelongTo(null);
});

describe("the query client", () => {
  it("keeps the last answer after a server error, and removes it after a refusal", async () => {
    const answer = vi.fn(async () => "first");
    const { result } = read(answer);
    await waitFor(() => expect(result.current.data).toBe("first"));

    answer.mockRejectedValueOnce(new TeamWorkspaceRequestError("Broken.", 503));
    await act(async () => { await result.current.refetch(); });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBe("first");

    answer.mockRejectedValueOnce(new TeamWorkspaceRequestError("No access.", 403));
    await act(async () => { await result.current.refetch(); });
    await waitFor(() => expect(result.current.data).toBeUndefined());
  });

  it("forgets every answer when another account signs in", () => {
    answersBelongTo("first@example.test");
    queryClient.setQueryData(KEY, "private");
    answersBelongTo("first@example.test");
    expect(queryClient.getQueryData(KEY)).toBe("private");
    answersBelongTo("second@example.test");
    expect(queryClient.getQueryData(KEY)).toBeUndefined();
  });

  it("sends a change at once when the browser says that it is offline, and never later", async () => {
    onlineManager.setOnline(false);
    const send = vi.fn(async (): Promise<string> => { throw new TypeError("Failed to fetch"); });
    const { result } = renderHook(() => useChange<string>(KEY));
    act(() => result.current.mutate({ send }));
    await waitFor(() => expect(result.current.isError).toBe(true));
    onlineManager.setOnline(true);
    expect(send).toHaveBeenCalledOnce();
  });
});
