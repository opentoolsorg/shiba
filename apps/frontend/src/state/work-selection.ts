import type { useRouter } from "@tanstack/react-router";
import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { pathForView } from "../app-navigation";
import type { WorkViewMode } from "../components/WorkView";
import { type MainView, viewFromUrl, workViewFromUrl } from "../view-url";
import { updateWorkSearch, type WorkSearchState } from "../work-search";

/** What Work shows: its layout, the task its inspector opens, and the address that names both. */
export function useWorkSelection({
  mainView,
  setMainView,
  router,
}: {
  mainView: MainView;
  setMainView: Dispatch<SetStateAction<MainView>>;
  router: Pick<ReturnType<typeof useRouter>, "history">;
}) {
  const [workViewMode, setWorkViewMode] = useState<WorkViewMode>(workViewFromUrl);
  const [workInspectionRequest, setWorkInspectionRequest] = useState<WorkSearchState>();
  const [focusNewTask, setFocusNewTask] = useState(false);
  const newTaskFocused = useCallback(() => setFocusNewTask(false), []);
  useEffect(() => {
    if (mainView === "work") return;
    setWorkInspectionRequest(undefined);
    setFocusNewTask(false);
  }, [mainView]);
  const workSearchReplace = useRef(false);
  // Back/Forward inside Work restores a selector without changing any loaded data.
  const [workLocationTick, setWorkLocationTick] = useState(0);
  const applyWorkSelection = useCallback(
    (state: WorkSearchState, mode: "push" | "replace") => {
      // The query of another page, such as its room or its employee, stays with that page.
      const search = new URLSearchParams(mode === "push" && viewFromUrl() !== "work" ? "" : window.location.search);
      search.delete("run");
      search.delete("prompt");
      const query = updateWorkSearch(search, state).toString();
      // The receipt belongs in the URL before the route changes: a route remount
      // restores the same inspector instead of depending on transient React state.
      const target = `${pathForView("work")}?${query}${window.location.hash}`;
      // A replace (bridge or fallback) lands through Work's own URL writer, so the
      // address never names an inspector the screen has not switched to yet.
      if (mode === "replace") workSearchReplace.current = true;
      else if (
        `${window.location.pathname}${window.location.search}${window.location.hash}` !== target
      )
      {
        router.history.push(target);
        // The router writes the address a moment later. The view change must find it, or it writes a bare /work/ over it.
        router.history.flush();
      }
      setWorkViewMode(state.view);
      setWorkInspectionRequest(state);
    },
    [router],
  );
  const writeWorkSearch = useCallback(
    (state: WorkSearchState, restore: boolean) => {
      const query = updateWorkSearch(new URLSearchParams(window.location.search), state).toString();
      // TanStack may still be flushing a handoff from Threads;
      // Work search always belongs to the canonical Work path.
      const target = `${pathForView("work")}${query ? `?${query}` : ""}${window.location.hash}`;
      if (target === `${window.location.pathname}${window.location.search}${window.location.hash}`)
        return;
      const replace = restore || workSearchReplace.current;
      workSearchReplace.current = false;
      if (replace) router.history.replace(target);
      else router.history.push(target);
    },
    [router],
  );
  const inspectWork = useCallback(
    (task: string, taskKind: "approval" | "run", tab: "approval" | "steps") => {
      applyWorkSelection({ view: "board", task, taskKind, tab }, "push");
      setMainView("work");
    },
    [applyWorkSelection],
  );
  return {
    workViewMode,
    setWorkViewMode,
    workInspectionRequest,
    setWorkInspectionRequest,
    focusNewTask,
    setFocusNewTask,
    newTaskFocused,
    workLocationTick,
    setWorkLocationTick,
    applyWorkSelection,
    writeWorkSearch,
    inspectWork,
  };
}
