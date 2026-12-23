import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  root: "web",
  resolve: {
    alias: [
      { find: /^react\/jsx-runtime$/, replacement: resolve(import.meta.dirname, "web/src/i18n/jsx-runtime.ts") },
      { find: /^react\/jsx-dev-runtime$/, replacement: resolve(import.meta.dirname, "web/src/i18n/jsx-dev-runtime.ts") },
    ],
  },
  build: {
    outDir: "../dist/web",
    emptyOutDir: true,
    rolldownOptions: {
      onwarn(warning, warn) {
        // This is entirely client-rendered; dependency RSC directives are unnecessary.
        if (
          warning.code === "MODULE_LEVEL_DIRECTIVE" &&
          warning.message.includes("use client")
        )
          return;
        warn(warning);
      },
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${process.env.OPENHACK_DEV_API_PORT ?? 6969}`,
        changeOrigin: true,
      },
    },
  },
});
