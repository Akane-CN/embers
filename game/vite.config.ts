/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Relative base so the build runs from any path (GitHub Pages, a sub-folder, a file host).
export default defineConfig({
  base: "./",
  plugins: [react()],
  // The deployment record lives in ../contracts.
  server: { fs: { allow: [".."] } },
  build: { target: "es2022", assetsInlineLimit: 0, chunkSizeWarningLimit: 4000 },
  // Unit tests run offline (tests/setup.ts).
  test: { setupFiles: ["tests/setup.ts"] },
});
