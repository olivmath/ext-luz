import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    reporters: "default",
    coverage: {
      reporter: ["text", "html"],
      include: ["src/**/*.ts"],
      exclude: [
        "src/extension.ts",
        "src/treeView.ts",
        "src/forge/runner.ts",
        "src/forge/discovery.ts",
        "src/forge/binary.ts",
        "src/log.ts",
        "src/session.ts",
        "src/testStatus.ts",
        "src/professor/createClass.ts",
        "src/professor/diff.ts",
        "src/professor/panel.ts",
        "src/professor/profClass.ts",
        "src/professor/statusBar.ts",
        "src/student/attention.ts",
        "src/student/clone.ts",
        "src/student/submit.ts",
      ],
    },
  },
});
