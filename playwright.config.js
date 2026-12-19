import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/browser",
  workers: 1,
  timeout: 45000,
  use: {
    baseURL: "http://127.0.0.1:5184",
    viewport: { width: 1200, height: 800 },
    launchOptions: {
      executablePath: process.env.MAPTORY_CHROMIUM || undefined,
      args: [
        "--enable-unsafe-swiftshader",
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--no-sandbox",
      ],
    },
  },
  webServer: {
    command: "npm run dev -- --port 5184 --strictPort",
    env: { VITE_MAPTORY_INITIAL: "/tests/fixtures/sample-rail.maptory.json" },
    url: "http://127.0.0.1:5184",
    reuseExistingServer: false,
  },
});
