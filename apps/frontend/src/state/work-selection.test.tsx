// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import { createBrowserHistory } from "@tanstack/react-router";
import { afterEach, expect, it } from "vitest";
import { useWorkSelection } from "./work-selection";

afterEach(cleanup);

it("names the task in the address before the page changes, without the query of the page before", () => {
  window.history.replaceState(null, "", "/threads/?workspace=ws_1&room=room_1");
  const history = createBrowserHistory();
  try {
    const { result } = renderHook(() => useWorkSelection({ mainView: "threads", setMainView: () => {}, router: { history } }));
    act(() => {
      result.current.applyWorkSelection({ view: "list", task: "task_1", tab: "steps" }, "push");
      expect(window.location.pathname + window.location.search).toBe("/work/?task=task_1");
    });
  } finally {
    history.destroy();
  }
});
