import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

export default defineConfig({
  root: path.resolve(import.meta.dirname, "web"),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "web/src"),
    },
  },
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/web"),
    emptyOutDir: true,
    sourcemap: false,
    // One portal bundle on purpose (stable /assets/portal.js). React 19 + Radix lands near 540 KB raw, 165 KB gzip.
    chunkSizeWarningLimit: 650,
    rollupOptions: {
      input: path.resolve(import.meta.dirname, "web/index.html"),
      output: {
        entryFileNames: "assets/portal.js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: (info) => {
          if (info.name && info.name.endsWith(".css")) return "assets/portal.css";
          return "assets/[name]-[hash][extname]";
        },
      },
    },
  },
});
