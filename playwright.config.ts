import { defineConfig } from "@playwright/test";

const hosted = process.env.CAREDOC_BROWSER_ORIGIN;
if (hosted) {
  const origin = new URL(hosted);
  if (origin.protocol !== "https:" || !/^caredoc-ai(?:-[a-z0-9-]+)?\.vercel\.app$|^caredoc-[a-z0-9-]+-abdul-rehman19\.vercel\.app$/i.test(origin.hostname)) {
    throw new Error("The hosted browser test requires an HTTPS CareDoc-AI Vercel origin.");
  }
}

const baseURL = hosted ?? "http://127.0.0.1:3199";
export default defineConfig({
  testDir: "./tests/e2e",
  use: { baseURL },
  webServer: hosted ? undefined : {
    command: "npm run start -- --hostname 127.0.0.1 --port 3199",
    url: baseURL,
  },
});
