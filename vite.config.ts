import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom", globals: true, setupFiles: ["./src/test-setup.ts"],
    // only `?raw` stylesheet imports are processed in tests: `import css from "./styles.css?raw"` gives the real stylesheet (it was empty
    // otherwise), while components that import styles.css render without it, as before
    css: { include: [/\.css\?raw$/] },
  },
});
