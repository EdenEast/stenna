import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { applyAppearance, loadAppearancePrefs, resolveActiveScheme, saveAppearancePrefs, type AppearancePrefs } from "./theme";
import { readUserCss, useUserCss } from "./themes";

/**
 * The appearance this window shows, and keeps for every window. `keep` is
 * false while the setup guide is only a preview, so its choices end with it.
 */
export function useAppearance(run: (request: Promise<unknown>) => void, keep = true) {
  const [appearance, setAppearance] = useState<AppearancePrefs>(loadAppearancePrefs);
  const [dark, setDark] = useState(() => resolveActiveScheme(appearance) === "dark");
  const updateAppearance = useCallback((patch: Partial<AppearancePrefs>) => setAppearance((prev) => ({ ...prev, ...patch })), []);
  const userCss = useUserCss();

  useEffect(() => {
    if (keep) saveAppearancePrefs(appearance);
  }, [appearance, keep]);

  // The setup guide's window can change it while the main window is hidden.
  useEffect(() => {
    const read = () => setAppearance(loadAppearancePrefs());
    window.addEventListener("storage", read);
    return () => window.removeEventListener("storage", read);
  }, []);

  // Before the paint, and before the Appearance page measures the colours.
  useLayoutEffect(() => {
    const sync = () => {
      const scheme = resolveActiveScheme(appearance);
      applyAppearance(appearance, scheme, userCss);
      setDark(scheme === "dark");
    };
    sync();
    if (appearance.mode !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [appearance, userCss]);

  // The person edits their themes and snippets in another app, so read them again on the way back.
  useEffect(() => {
    const read = () => run(readUserCss());
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [run]);

  return { appearance, updateAppearance, dark };
}
