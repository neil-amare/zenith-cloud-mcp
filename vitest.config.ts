import { defineConfig } from "vitest/config";

// vite.config.ts roots Vite at web/ for the portal build. Tests live at the repo root.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
  },
});
