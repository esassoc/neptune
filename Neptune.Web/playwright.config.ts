import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests (`npm run e2e`). They drive the real app in headless Chromium, with every call the app makes
 * to the API or to another server answered by a stub (e2e/support), so they need no API, no database and no
 * sign-in.
 *
 * The app is served over plain HTTP on its own port, away from the ports `npm start` and the devcontainer use,
 * so a test run doesn't need the development certificate and doesn't disturb a running stack.
 */
const PORT = 8219;
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
    testDir: "./e2e",
    outputDir: "./e2e/test-results",
    fullyParallel: true,
    forbidOnly: !!process.env["CI"],
    retries: process.env["CI"] ? 1 : 0,
    reporter: [["list"]],
    timeout: 60_000,
    expect: { timeout: 15_000 },
    use: {
        baseURL: BASE_URL,
        trace: "retain-on-failure",
        screenshot: "only-on-failure",
    },
    projects: [
        {
            name: "chromium",
            use: {
                ...devices["Desktop Chrome"],
                viewport: { width: 1440, height: 900 },
                launchOptions: {
                    // The maps draw with WebGL 2, and a headless browser has no GPU, so Chromium has to use its
                    // software renderer. Playwright's own Chromium does that already (1.65 on Windows passes
                    // without this); it is said here so the maps don't depend on that default staying.
                    args: ["--enable-unsafe-swiftshader"],
                },
            },
        },
    ],
    webServer: {
        command: `npx ng serve --host localhost --port ${PORT}`,
        url: BASE_URL,
        // A dev server already on this port (a run a moment ago, say) is used as it is.
        reuseExistingServer: !process.env["CI"],
        // The first build of the app takes a couple of minutes on a cold cache.
        timeout: 300_000,
        stdout: "ignore",
        stderr: "pipe",
    },
});
