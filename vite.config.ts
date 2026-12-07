import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: { environment: "jsdom", globals: true, setupFiles: ["./src/test-setup.ts"], // stylesheets are processed in tests, so `import css from "./styles.css?raw"` gives the real stylesheet (it was empty otherwise)
    css: { include: [/.+/] } },
});
