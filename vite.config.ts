import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync } from "node:fs";

/**
 * Version de l'application et identifiant de cette construction. Ils sont inscrits dans le code et
 * dans dist/version.json : la version web compare les deux pour savoir qu'une plus récente est en ligne
 * (voir src/update/web.ts).
 */
const VERSION: string = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version;
const BUILD = `${VERSION}-${Date.now().toString(36)}`;

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "nautila-version",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "version.json",
          source: JSON.stringify({ version: VERSION, build: BUILD }),
        });
      },
    },
  ],
  define: { __APP_VERSION__: JSON.stringify(VERSION), __APP_BUILD__: JSON.stringify(BUILD) },
  // Le paquet SQLite charge son .wasm par URL relative : ne pas le pré-bundler.
  optimizeDeps: { exclude: ["@sqlite.org/sqlite-wasm"] },
  worker: { format: "es" },
  // render.html : rendu imprimé des pages pour l'outil render_page du serveur (src/render/render.ts).
  build: { rollupOptions: { input: { main: "index.html", render: "render.html" } } },
  clearScreen: false,
  server: { port: 5173, strictPort: true, watch: { ignored: ["**/.claude/**", "**/src-tauri/**"] } },
  test: { environment: "node", exclude: ["**/node_modules/**", "**/dist/**", ".claude/**", "src-tauri/**"] },
});
