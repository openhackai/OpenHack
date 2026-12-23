import { defineConfig } from "vite";
import { resolve } from "node:path";

const i18nRuntime = resolve(import.meta.dirname, "web/src/i18n/jsx-runtime.ts");
const i18nDevRuntime = resolve(import.meta.dirname, "web/src/i18n/jsx-dev-runtime.ts");

export default defineConfig({
  root: "web",
  plugins: [{
    name: "openhack-i18n-jsx",
    enforce: "pre",
    resolveId(source, importer) {
      // Let the wrapper files resolve React's real JSX runtime through normal Vite resolution.
      if (importer && (importer.includes("/web/src/i18n/jsx-runtime") || importer.includes("/web/src/i18n/jsx-dev-runtime"))) return null;
      if (source === "react/jsx-runtime") return i18nRuntime;
      if (source === "react/jsx-dev-runtime") return i18nDevRuntime;
      return null;
    },
  }],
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
