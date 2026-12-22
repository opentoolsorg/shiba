import { Toaster } from "sonner";
import { useTheme } from "./ThemeProvider";

/** The short messages of the dashboard. No screen before the dashboard shows one. */
export function ThemedToaster() {
  const { resolvedTheme } = useTheme();
  return (
    <Toaster
      theme={resolvedTheme === "dark" ? "dark" : "light"}
      // Keep transient notifications away from the task composer submit
      // control, which is anchored at the bottom-right of the viewport.
      position="top-right"
      richColors
    />
  );
}
