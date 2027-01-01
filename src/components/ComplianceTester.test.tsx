import { afterEach, describe, expect, test } from "bun:test";
import { build } from "astro";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { testTemplates } from "../lib/compliance-tests";
import ComplianceTester from "./ComplianceTester";

const root = fileURLToPath(new URL("../../", import.meta.url));
const originalOpenAiApiKey = process.env.OPENAI_API_KEY;
const originalTelemetryDisabled = process.env.ASTRO_TELEMETRY_DISABLED;
const originalNodeEnv = process.env.NODE_ENV;

async function collectFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const fullPath = join(dir, entry.name);
      return entry.isDirectory() ? collectFiles(fullPath) : [fullPath];
    }),
  );
  return nested.flat();
}

function restoreEnv(
  key: "OPENAI_API_KEY" | "ASTRO_TELEMETRY_DISABLED" | "NODE_ENV",
  value: string | undefined,
) {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

afterEach(() => {
  restoreEnv("OPENAI_API_KEY", originalOpenAiApiKey);
  restoreEnv("ASTRO_TELEMETRY_DISABLED", originalTelemetryDisabled);
  restoreEnv("NODE_ENV", originalNodeEnv);
});

describe("ComplianceTester", () => {
  test("renders default non-secret configuration with an empty API key and disabled run button", () => {
    const html = renderToStaticMarkup(createElement(ComplianceTester));

    expect(html).toContain('value="https://api.openai.com/v1"');
    expect(html).toContain('value="gpt-4o-mini"');
    expect(html).toContain('value="Authorization"');
    expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*checked=""[^>]*>/);
    expect(html).toMatch(/<input[^>]*type="password"[^>]*value=""[^>]*>/);
    expect(html).toMatch(
      /<button[^>]*disabled=""[^>]*>Run Browser Tests<\/button>/,
    );

    const cliOnlyCount = testTemplates.filter((template) =>
      template.unsupportedReason?.({
        baseUrl: "https://api.openai.com/v1",
        apiKey: "",
        authHeaderName: "Authorization",
        useBearerPrefix: true,
        model: "gpt-4o-mini",
        runtime: "browser",
      }),
    ).length;
    const browserRunnableCount = testTemplates.length - cliOnlyCount;

    expect(html).toContain(`${browserRunnableCount} tests`);
    if (cliOnlyCount > 0) {
      expect(html).toContain(`${cliOnlyCount} tests`);
    }
  });

  test("never populates the API key input from process.env.OPENAI_API_KEY during SSR", () => {
    const secret = 'sk-ssr-secret-<"sentinel">&123';
    process.env.OPENAI_API_KEY = secret;

    const html = renderToStaticMarkup(createElement(ComplianceTester));

    expect(html).not.toContain(secret);
    expect(html).not.toContain("sk-ssr-secret-");
    expect(html).toMatch(/<input[^>]*type="password"[^>]*value=""[^>]*>/);
  });

  test("ignores an unexpected runtime defaultApiKey prop", () => {
    const leakedPropSecret = "sk-runtime-prop-secret-999";
    const UntypedComplianceTester = ComplianceTester as ComponentType<
      Record<string, unknown>
    >;

    const html = renderToStaticMarkup(
      createElement(UntypedComplianceTester, {
        defaultApiKey: leakedPropSecret,
      }),
    );

    expect(html).not.toContain(leakedPropSecret);
    expect(html).toMatch(/<input[^>]*type="password"[^>]*value=""[^>]*>/);
  });
});

describe("static /compliance build secret isolation", () => {
  async function runStaticBuild(setup: (envDir: string) => Promise<void>) {
    const temporary = await mkdtemp(
      join(tmpdir(), "openresponses-compliance-build-"),
    );
    const outDir = join(temporary, "dist");
    const cacheDir = join(temporary, "cache");
    const envDir = join(temporary, "env");
    await mkdir(envDir, { recursive: true });
    process.env.ASTRO_TELEMETRY_DISABLED = "1";

    try {
      await setup(envDir);
      await build({
        root,
        outDir,
        cacheDir,
        vite: { envDir, logLevel: "silent" },
        logLevel: "silent",
      });

      const complianceHtml = await readFile(
        join(outDir, "compliance", "index.html"),
        "utf8",
      );
      const builtFiles = await collectFiles(outDir);
      const textOutputs = await Promise.all(
        builtFiles
          .filter((filePath) =>
            /\.(html|js|mjs|cjs|json|css|txt|xml)$/i.test(filePath),
          )
          .map(async (filePath) => ({
            filePath,
            content: await readFile(filePath, "utf8"),
          })),
      );

      return { complianceHtml, textOutputs };
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }

  test("does not embed process.env.OPENAI_API_KEY into /compliance HTML or any static output", async () => {
    const sentinel = "sk-openresponses-proc-env-sentinel-8f3c2a1b";
    const { complianceHtml, textOutputs } = await runStaticBuild(async () => {
      process.env.OPENAI_API_KEY = sentinel;
    });

    expect(complianceHtml).toContain("Acceptance Tests");
    expect(complianceHtml).toContain("<astro-island");
    expect(complianceHtml).not.toContain("defaultApiKey");
    expect(complianceHtml).not.toContain(sentinel);
    expect(complianceHtml).toMatch(
      /<input[^>]*type="password"[^>]*value=""[^>]*>/,
    );

    const leakingFiles = textOutputs
      .filter(({ content }) => content.includes(sentinel))
      .map(({ filePath }) => filePath);
    expect(leakingFiles).toEqual([]);
  }, 60_000);

  test("does not embed OPENAI_API_KEY from a .env file into /compliance HTML or any static output", async () => {
    const sentinel = "sk-openresponses-dotenv-sentinel-7e2d1c9a";
    const { complianceHtml, textOutputs } = await runStaticBuild(
      async (envDir) => {
        delete process.env.OPENAI_API_KEY;
        await writeFile(
          join(envDir, ".env"),
          `OPENAI_API_KEY=${sentinel}\n`,
          "utf8",
        );
      },
    );

    expect(complianceHtml).toContain("Acceptance Tests");
    expect(complianceHtml).toContain("<astro-island");
    expect(complianceHtml).not.toContain("defaultApiKey");
    expect(complianceHtml).not.toContain(sentinel);
    expect(complianceHtml).toMatch(
      /<input[^>]*type="password"[^>]*value=""[^>]*>/,
    );

    const leakingFiles = textOutputs
      .filter(({ content }) => content.includes(sentinel))
      .map(({ filePath }) => filePath);
    expect(leakingFiles).toEqual([]);
  }, 60_000);
});
