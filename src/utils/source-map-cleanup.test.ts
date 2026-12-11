import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PUBLIC_SOURCE_MAP_DIRS,
  PUBLIC_SOURCE_MAP_GLOBS,
  collectSourceMapFiles,
  purgeSourceMaps,
  removePublicSourceMaps,
  sourceMapLeakGuardPlugin,
} from "./source-map-cleanup";

const VITE_CONFIG_PATH = join(import.meta.dirname, "../../vite.config.ts");

async function createFixtureRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "prompt-builder-map-guard-"));
  const files = [
    ".vercel/output/static/assets/main-div8RK34.js",
    ".vercel/output/static/assets/main-div8RK34.js.map",
    ".vercel/output/static/assets/WizardPreview-CC9BgpdI.js",
    ".vercel/output/static/assets/WizardPreview-CC9BgpdI.js.map",
    ".vercel/output/static/assets/styles-D8wCJzoD.css",
    ".vercel/output/static/assets/styles-D8wCJzoD.css.map",
    ".vercel/output/static/assets/nested/deep-chunk.js.map",
    ".output/public/assets/main-div8RK34.js",
    ".output/public/assets/main-div8RK34.js.map",
    ".output/public/assets/WizardPreview-CC9BgpdI.js",
    ".output/public/assets/WizardPreview-CC9BgpdI.js.map",
    ".output/public/assets/styles-D8wCJzoD.css",
  ];

  for (const file of files) {
    const fullPath = join(root, file);
    await mkdir(join(fullPath, ".."), { recursive: true });
    await writeFile(fullPath, file.endsWith(".map") ? '{"version":3}' : "asset");
  }

  return root;
}

describe("source-map-cleanup", () => {
  let fixtureRoot: string;

  beforeEach(async () => {
    fixtureRoot = await createFixtureRoot();
  });

  afterEach(async () => {
    await rm(fixtureRoot, { recursive: true, force: true });
  });

  it("declares both preset public roots and their map globs", () => {
    expect(PUBLIC_SOURCE_MAP_DIRS).toEqual([".vercel/output/static", ".output/public"]);
    expect(PUBLIC_SOURCE_MAP_GLOBS).toEqual([
      ".vercel/output/static/**/*.map",
      ".output/public/**/*.map",
    ]);
  });

  it("collects nested map files only", async () => {
    const vercelStatic = join(fixtureRoot, ".vercel/output/static");
    const maps = await collectSourceMapFiles(vercelStatic);

    expect(maps.map((file) => file.replace(fixtureRoot + "/", ""))).toEqual([
      ".vercel/output/static/assets/WizardPreview-CC9BgpdI.js.map",
      ".vercel/output/static/assets/main-div8RK34.js.map",
      ".vercel/output/static/assets/nested/deep-chunk.js.map",
      ".vercel/output/static/assets/styles-D8wCJzoD.css.map",
    ]);
  });

  it("returns an empty list for a missing output directory", async () => {
    await expect(collectSourceMapFiles(join(fixtureRoot, "does/not/exist"))).resolves.toEqual([]);
  });

  it("purges maps but keeps delivered scripts and styles", async () => {
    const vercelStatic = join(fixtureRoot, ".vercel/output/static");
    const removed = await purgeSourceMaps(vercelStatic);

    expect(removed).toHaveLength(4);
    expect(await collectSourceMapFiles(vercelStatic)).toEqual([]);

    await expect(readFile(join(vercelStatic, "assets/main-div8RK34.js"), "utf8")).resolves.toBe(
      "asset"
    );
    await expect(
      readFile(join(vercelStatic, "assets/WizardPreview-CC9BgpdI.js"), "utf8")
    ).resolves.toBe("asset");
    await expect(readFile(join(vercelStatic, "assets/styles-D8wCJzoD.css"), "utf8")).resolves.toBe(
      "asset"
    );
  });

  it("guard plugin removes maps from every configured public root in closeBundle", async () => {
    const plugin = sourceMapLeakGuardPlugin(PUBLIC_SOURCE_MAP_DIRS, fixtureRoot);

    expect(plugin.name).toBe("prompt-builder:source-map-leak-guard");
    expect(plugin.apply).toBe("build");
    expect(typeof plugin.closeBundle).toBe("function");

    // Exercise the actual Rollup/Vite hook shape (a callable hook).
    const closeBundle = plugin.closeBundle as unknown as () => Promise<void>;
    await closeBundle();

    await expect(
      collectSourceMapFiles(join(fixtureRoot, ".vercel/output/static"))
    ).resolves.toEqual([]);
    await expect(collectSourceMapFiles(join(fixtureRoot, ".output/public"))).resolves.toEqual([]);

    // The homepage entry and the on-demand WizardPreview chunk survive.
    const publicAssets = join(fixtureRoot, ".output/public/assets");
    await expect(readFile(join(publicAssets, "main-div8RK34.js"), "utf8")).resolves.toBe("asset");
    await expect(readFile(join(publicAssets, "WizardPreview-CC9BgpdI.js"), "utf8")).resolves.toBe(
      "asset"
    );
  });

  it("removePublicSourceMaps is idempotent when run again without maps", async () => {
    await removePublicSourceMaps(PUBLIC_SOURCE_MAP_DIRS, fixtureRoot);
    await expect(
      removePublicSourceMaps(PUBLIC_SOURCE_MAP_DIRS, fixtureRoot)
    ).resolves.toBeUndefined();
  });
});

describe("vite.config Sentry source-map wiring", () => {
  it("disables release injection so SENTRY_RELEASE cannot change public chunk bytes", async () => {
    const configSource = await readFile(VITE_CONFIG_PATH, "utf8");
    expect(configSource).toMatch(/release:\s*\{[^}]*inject:\s*false[^}]*\}/);
  });

  it("routes Sentry map deletion at both public output roots", async () => {
    const configSource = await readFile(VITE_CONFIG_PATH, "utf8");
    expect(configSource).toContain("PUBLIC_SOURCE_MAP_GLOBS");
    expect(configSource).toMatch(
      /filesToDeleteAfterUpload:\s*\[\s*\.\.\.PUBLIC_SOURCE_MAP_GLOBS\s*\]/
    );
  });

  it("registers the unconditional source-map leak guard plugin", async () => {
    const configSource = await readFile(VITE_CONFIG_PATH, "utf8");
    expect(configSource).toContain("sourceMapLeakGuardPlugin()");
  });

  it("keeps hidden source maps enabled for Sentry uploads", async () => {
    const configSource = await readFile(VITE_CONFIG_PATH, "utf8");
    expect(configSource).toMatch(/sourcemap:\s*"hidden"/);
  });
});
