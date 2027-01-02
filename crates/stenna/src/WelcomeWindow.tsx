import { useCallback, useEffect, useState } from "react";
import { on } from "./api";
import { ownLook } from "./theme";
import { useAppearance } from "./useAppearance";
import { useOverview } from "./useOverview";
import { WelcomeSetup } from "./WelcomeSetup";

/**
 * The setup guide in its own window, on a computer. Rust opens it in place of
 * the main window, and swaps them back once the guide ends (ARCHITECTURE D3).
 */
export function WelcomeWindow() {
  const overview = useOverview();
  const [problem, setProblem] = useState<string>();
  const run = useCallback((request: Promise<unknown>) => {
    request.catch((error: unknown) => setProblem(error instanceof Error ? error.message : String(error)));
  }, []);
  const preview = overview?.welcomePreview ?? false;
  // Ending a preview clears `welcomePreview` a moment before this window closes.
  const { appearance, updateAppearance } = useAppearance(run, overview !== undefined && overview.showWelcome && !preview);
  useEffect(() => on("reset-appearance", () => updateAppearance(ownLook)).stop, [updateAppearance]);

  if (!overview) return null;
  return (
    <WelcomeSetup preview={preview} overview={overview} appearance={appearance} updateAppearance={updateAppearance}
      problem={problem} dismissProblem={() => setProblem(undefined)} run={run} />
  );
}
