import { useCallback, useEffect, useState } from "react";

export type ResolvedTheme = "light" | "dark";
type StoredScheme = "light" | "dark" | null;

const STORAGE_KEY = "color-scheme";

function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined") return "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function readStoredScheme(): StoredScheme {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    return val === "light" || val === "dark" ? val : null;
  } catch {
    return null;
  }
}

function applyMetaScheme(stored: StoredScheme): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) {
    meta.content = stored ?? "light dark";
  }
}

export function useTheme() {
  const [stored, setStored] = useState<StoredScheme>(() => readStoredScheme());
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(() => getSystemTheme());

  const resolvedTheme: ResolvedTheme = stored ?? systemTheme;

  useEffect(() => {
    applyMetaScheme(stored);
  }, [stored]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onSystemChange = (ev: MediaQueryListEvent) => {
      setSystemTheme(ev.matches ? "dark" : "light");
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === STORAGE_KEY) {
        const next = readStoredScheme();
        setStored(next);
        applyMetaScheme(next);
      }
    };
    mq.addEventListener("change", onSystemChange);
    window.addEventListener("storage", onStorage);
    return () => {
      mq.removeEventListener("change", onSystemChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  // Two-state smart toggle: revert to system default when target matches OS preference
  const toggleTheme = useCallback(() => {
    const currentSystem = getSystemTheme();
    const currentRendered = readStoredScheme() ?? currentSystem;
    const target: ResolvedTheme = currentRendered === "dark" ? "light" : "dark";

    if (target === currentSystem) {
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        // ignore storage restrictions
      }
      setStored(null);
      applyMetaScheme(null);
    } else {
      try {
        localStorage.setItem(STORAGE_KEY, target);
      } catch {
        // ignore storage restrictions
      }
      setStored(target);
      applyMetaScheme(target);
    }
  }, []);

  return {
    theme: resolvedTheme,
    isSystem: stored === null,
    toggleTheme,
  };
}
