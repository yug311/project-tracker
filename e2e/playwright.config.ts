import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  timeout: 30_000,
  use: {
    baseURL: "http://localhost:5173",
    trace: "on-first-retry",
  },
  webServer: [
    {
      command: "npm run dev",
      cwd: "../api",
      url: "http://localhost:3000/health",
      reuseExistingServer: true,
    },
    {
      command: "npm run dev",
      cwd: "../web",
      url: "http://localhost:5173",
      reuseExistingServer: true,
    },
  ],
});