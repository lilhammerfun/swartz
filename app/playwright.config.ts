/** Run the deployed static pages against browser-local API fixtures. */
import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:17842";

export default defineConfig({
  testDir: "./e2e",
  outputDir: "../output/playwright",
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    locale: "en-US",
    serviceWorkers: "block",
  },
  webServer: {
    command: "python3 -m http.server 17842 --bind 127.0.0.1 --directory out",
    url: baseURL + "/chat/",
  },
});
