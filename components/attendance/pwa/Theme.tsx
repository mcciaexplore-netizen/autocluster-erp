"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";
import { isDarkTheme, parseThemePref, themeColorFor, type ThemePref } from "@/lib/attendance/pwa-rules";

/**
 * Dark mode for Attendance. The person's choice is kept on this device (localStorage "att-theme": "light" or "dark"); without one it
 * follows the device (prefers-color-scheme). Attendance draws it with its own palette, the class att-dark on the module's own
 * element (.att-root, in the Attendance layout), so nothing outside Attendance changes. (In the App Hub the class went on <html> and the
 * choice was shared with the hub's own dark mode; the ERP has none to share with.) It is set:
 *   - before the first paint, by THEME_SCRIPT (a script inside .att-root in the Attendance layout), so a dark page never flashes white;
 *   - then by ThemeController, which follows the choice and the device setting as they change.
 */

export const THEME_KEY = "att-theme";
const EVENT = "att-theme-change";
const DARK_QUERY = "(prefers-color-scheme: dark)";

/** Runs where it stands, inside .att-root: puts att-dark on that element before the first paint. */
export const THEME_SCRIPT = `(function(){try{var r=document.currentScript&&document.currentScript.parentElement;if(!r)return;var p=localStorage.getItem("${THEME_KEY}");var d=p==="dark"||(p!=="light"&&window.matchMedia("${DARK_QUERY}").matches);if(d)r.classList.add("att-dark")}catch(e){}})();`;

const readPref = (): ThemePref => {
  try {
    return parseThemePref(localStorage.getItem(THEME_KEY));
  } catch {
    return null;
  }
};

/** Saves the choice (null: follow the device again) and applies it at once. */
export function setThemePref(pref: ThemePref): void {
  try {
    if (pref) localStorage.setItem(THEME_KEY, pref);
    else localStorage.removeItem(THEME_KEY);
  } catch {
    // private window: it still applies until the page is closed
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(cb: () => void) {
  const mq = window.matchMedia(DARK_QUERY);
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  mq.addEventListener("change", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
    mq.removeEventListener("change", cb);
  };
}

/** The choice and whether the page is dark, kept up to date (light on the server: the first-paint script corrects it). */
export function useTheme(): { pref: ThemePref; dark: boolean; systemDark: boolean } {
  const snap = useSyncExternalStore(
    subscribe,
    () => `${readPref() ?? "system"}|${window.matchMedia(DARK_QUERY).matches ? 1 : 0}`,
    () => "system|0",
  );
  const [p, sys] = snap.split("|");
  const pref = parseThemePref(p);
  const systemDark = sys === "1";
  return { pref, dark: isDarkTheme(pref, systemDark), systemDark };
}

/** Keeps .att-root's att-dark class and the browser bar's colour in step; undoes the bar's colour when Attendance is left. */
export function ThemeController() {
  const { pref, dark } = useTheme();
  useLayoutEffect(() => {
    document.querySelector(".att-root")?.classList.toggle("att-dark", dark);
    const metas = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
    for (const m of metas) {
      if (!m.dataset.attOriginal) m.dataset.attOriginal = m.content;
      // A choice made in Profile wins over the device's setting (which the metas' media queries already follow).
      m.content = pref ? themeColorFor(dark) : m.dataset.attOriginal;
    }
    return () => {
      for (const m of metas) if (m.dataset.attOriginal) m.content = m.dataset.attOriginal;
    };
  }, [pref, dark]);
  return null;
}
