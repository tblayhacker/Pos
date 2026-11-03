import { defineConfig } from "vitest/config";

/** Run from the project root; does not import the server or access a database. */
export default defineConfig({
  test: {
    environment: "node",
    include: ["client/src/account/**/*.test.ts"],
  },
});
