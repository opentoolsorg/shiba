import type { JSX } from "react";
import { createContext, useContext, useEffect, useState } from "react";
import {
  type ThemePreference,
  readSharedThemePreference,
  sharedThemeCookie,
} from "./theme-preference";

const STORAGE_KEY = "shiba-theme";
const DEFAULT_THEME = "light";
const SYSTEM_DARK = "(prefers-color-scheme: dark)";
const ThemeContext = createContext<{
  theme?: ThemePreference;
  resolvedTheme?: "dark" | "light";
  setTheme: (theme: ThemePreference) => void;
}>({ setTheme: () => {} });

function isPreference(value: string | null): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

function initialTheme(): ThemePreference {
  if (typeof document !== "undefined") {
    const shared = readSharedThemePreference(document.cookie);
    if (shared) return shared;
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (isPreference(saved)) return saved;
    } catch {}
  }
  return DEFAULT_THEME;
}

export function ThemeProvider({ children }: { children: React.ReactNode }): JSX.Element {
  const [theme, setTheme] = useState(initialTheme);
  const [systemDark, setSystemDark] = useState(() =>
    typeof window !== "undefined" && window.matchMedia(SYSTEM_DARK).matches,
  );
  const resolvedTheme = theme === "system" ? (systemDark ? "dark" : "light") : theme;

  useEffect(() => {
    const media = window.matchMedia(SYSTEM_DARK);
    const syncSystem = () => setSystemDark(media.matches);
    const syncFromCookie = () => {
      const shared = readSharedThemePreference(document.cookie);
      if (shared) setTheme(shared);
    };
    const syncFromStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) setTheme(isPreference(event.newValue) ? event.newValue : DEFAULT_THEME);
    };
    media.addEventListener("change", syncSystem);
    window.addEventListener("storage", syncFromStorage);
    window.addEventListener("focus", syncFromCookie);
    document.addEventListener("visibilitychange", syncFromCookie);
    return () => {
      media.removeEventListener("change", syncSystem);
      window.removeEventListener("storage", syncFromStorage);
      window.removeEventListener("focus", syncFromCookie);
      document.removeEventListener("visibilitychange", syncFromCookie);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {}
    // biome-ignore lint/suspicious/noDocumentCookie: the shared cookie is the cross-subdomain channel; Cookie Store API support is not universal.
    document.cookie = sharedThemeCookie(theme, location.hostname, location.protocol);
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", resolvedTheme === "dark");
    root.classList.toggle("light", resolvedTheme === "light");
    root.style.colorScheme = resolvedTheme;
    document.querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", resolvedTheme === "dark" ? "#09090b" : "#f3f4f8");
  }, [resolvedTheme]);

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
