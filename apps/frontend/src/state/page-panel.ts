import { useCallback, useRef, useState } from "react";

/** Whether the list beside the page is collapsed. Personal threads keep their own choice. */
export function usePagePanel(personalThreads: boolean) {
  const [globalSessionsCollapsed, setGlobalSessionsCollapsed] = useState(() =>
    typeof window !== "undefined"
      ? localStorage.getItem("shiba:sidebar-collapsed") === "true"
      : false,
  );
  const [personalThreadsCollapsed, setPersonalThreadsCollapsed] = useState(() =>
    typeof window !== "undefined"
      ? localStorage.getItem("shiba:personal-threads-sidebar-collapsed") === "true"
      : false,
  );
  const sessionsCollapsed = personalThreads ? personalThreadsCollapsed : globalSessionsCollapsed;
  // False on a page with no list beside it, so the shortcut cannot collapse a panel nobody can see.
  const pagePanelShown = useRef(true);
  const toggleSessionsCollapsed = useCallback(() => {
    if (!pagePanelShown.current) return;
    const setCollapsed = personalThreads ? setPersonalThreadsCollapsed : setGlobalSessionsCollapsed;
    setCollapsed((current) => {
      const next = !current;
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem(
            personalThreads
              ? "shiba:personal-threads-sidebar-collapsed"
              : "shiba:sidebar-collapsed",
            String(next),
          );
        } catch {
          // Ignore storage quota or access errors in private mode
        }
      }
      return next;
    });
  }, [personalThreads]);
  return { sessionsCollapsed, toggleSessionsCollapsed, pagePanelShown };
}
