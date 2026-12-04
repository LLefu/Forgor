import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  define: { __DEV_VAULT__: JSON.stringify("") },
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "./src") },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // builtinThemes.test.ts reads index.css as text (?raw); otherwise Vitest hands CSS over empty.
    css: { include: [/index\.css/] },
  },
});
