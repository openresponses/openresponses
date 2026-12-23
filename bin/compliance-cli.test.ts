import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

function run(...args: string[]) {
  const cli = fileURLToPath(new URL("./compliance-test.ts", import.meta.url));
  return Bun.spawnSync([process.execPath, cli, ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
}

test("rejects an unknown option instead of ignoring a misspelled filter", () => {
  const result = run("--fitler", "basic-response");
  expect(result.exitCode).toBe(1);
  expect(result.stderr.toString()).toContain("Unknown option");
});

test.each([["--filter"], ["-f", "--json"], ["--model", "-v"]])(
  "reports a missing value for %s before starting the runner",
  (...args) => {
    const result = run(...args);
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain(`Missing value for ${args[0]}`);
  },
);

test("accepts documented options and shows help without running tests", () => {
  const result = run("-f", "basic-response", "--json", "--help");
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toContain("Usage:");
});
