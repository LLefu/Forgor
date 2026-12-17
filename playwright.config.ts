import { defineConfig } from "@playwright/test";

/**
 * End-to-end tests run the real UI in Chromium against the in-memory
 * platform (sql.js + in-memory vault), the same code paths as the desktop
 * app minus the Tauri file system.
 */
// E2E_PORT lets several checkouts run their e2e at once (each its own Vite server).
const port = Number(process.env.E2E_PORT) || 1430;

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  use: {
    baseURL: `http://localhost:${port}`,
    viewport: { width: 1400, height: 880 },
  },
  webServer: {
    command: `node node_modules/vite/bin/vite.js --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: true,
    // The Crinkle game's name and data address: the defaults (never ~/.tauri/forgor-game.json).
    env: { FORGOR_GAME_NAME: "", FORGOR_GAME_API: "" },
  },
});
