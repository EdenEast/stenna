import { defineConfig } from "vite";

// Every Tauri WebView target supports WOFF2; drop legacy `.woff` fallbacks
// from @fontsource stylesheets so they are not copied into the bundle.
const stripLegacyWoff = {
  name: "strip-legacy-woff",
  enforce: "pre" as const,
  transform(code: string, id: string) {
    if (!id.includes("@fontsource") || !id.endsWith(".css")) return null;
    return code.replace(/,\s*url\([^)]+\.woff\)\s*format\(['"]woff['"]\)/g, "");
  },
};

export default defineConfig({
  plugins: [stripLegacyWoff],
  server: {
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    // The main window, and the dictation overlay's own window.
    rolldownOptions: {
      input: { main: "index.html", overlay: "overlay.html" },
      // Libraries mark files "use client" for server rendering, which Stenna does not do.
      checks: { moduleLevelDirective: false },
      output: {
        // Only the main window uses these large libraries. A chunk for each keeps
        // every chunk under Vite's size limit. `$initial` leaves out what a
        // library loads on demand.
        codeSplitting: {
          groups: [
            // Before CodeMirror, whose group would otherwise take it as a dependency.
            { name: "lezer", test: /node_modules[\\/]@lezer[\\/]/, tags: ["$initial"] },
            { name: "codemirror", test: /node_modules[\\/]@codemirror[\\/]/, tags: ["$initial"] },
            { name: "ui-sdk", test: /node_modules[\\/]@ui-sdk[\\/]core[\\/]/, tags: ["$initial"] },
          ],
        },
      },
    },
  },
});
