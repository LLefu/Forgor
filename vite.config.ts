import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import process from "node:process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";

const host = process.env.TAURI_DEV_HOST;

// The Creatures game's name and data address (src/plugins/creatures/name.ts), kept out of the
// public repo: from the environment (GitHub secrets in release.yml; Playwright sets them empty),
// else ~/.tauri/forgor-game.json ({ "FORGOR_GAME_NAME": "…", "FORGOR_GAME_API": "…" }).
const gameFile = path.join(homedir(), ".tauri", "forgor-game.json");
const gameLocal: Record<string, unknown> = existsSync(gameFile) ? JSON.parse(readFileSync(gameFile, "utf8")) : {};
const game = (key: string) => String(process.env[key] ?? gameLocal[key] ?? "");

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  plugins: [react(), tailwindcss()],
  // Milkdown Crepe uses Vue internally; these silence its build-flag warning.
  define: {
    __VUE_OPTIONS_API__: "false",
    __VUE_PROD_DEVTOOLS__: "false",
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false",
    // `tauri dev` keeps its notes in the repo (never in release builds).
    __DEV_VAULT__: JSON.stringify(command === "serve" ? path.resolve(import.meta.dirname, "dev-vault") : ""),
    __GAME_NAME__: JSON.stringify(game("FORGOR_GAME_NAME")),
    __GAME_API__: JSON.stringify(game("FORGOR_GAME_API")),
  },
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "./src") },
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    // 3. tell Vite to ignore watching `src-tauri`
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    // Desktop app loads from disk; bundle size is not a concern.
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      input: {
        main: path.resolve(import.meta.dirname, "index.html"),
      },
    },
  },
}));
