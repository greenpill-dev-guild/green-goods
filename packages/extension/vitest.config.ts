import { defineConfig } from "vitest/config";

// Node-only unit tests for the spike's pure modules and for the g0 rig's own decisions, which run
// against a synthetic browser. Browser behavior (WebGPU, WebMCP, the
// extension lifecycle) is measured by the g0 rig against Brave Beta, not by this suite.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "g0/**/*.test.mjs"],
    testTimeout: 20000,
  },
});
