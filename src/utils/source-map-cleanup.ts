import { readdir, rm } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import type { Plugin } from "vite";

/**
 * Public output directories that are served to browsers by Nitro/Vercel.
 *
 * - `pnpm build` runs the Vercel preset and emits the client bundle into
 *   `.vercel/output/static`.
 * - `pnpm build:local` runs the default Node server preset and emits the
 *   client bundle into `.output/public`.
 *
 * Source maps are build-time diagnostics for Sentry only. Vite generates
 * them with `build.sourcemap: "hidden"` and the Sentry plugin uploads them;
 * they must never remain as standalone files inside these public roots.
 */
export const PUBLIC_SOURCE_MAP_DIRS = [".vercel/output/static", ".output/public"] as const;

/**
 * Glob patterns (relative to the repository root) used by the Sentry
 * Vite plugin's `sourcemaps.filesToDeleteAfterUpload` option.
 *
 * The plugin's original globs only matched `.output/public`: the broad
 * dot-prefixed glob does not descend into the hidden `.vercel` directory,
 * and the Vercel public directory is named `static`, not `public`.
 */
export const PUBLIC_SOURCE_MAP_GLOBS: readonly string[] = PUBLIC_SOURCE_MAP_DIRS.map(
  (dir) => `${dir}/**/*.map`
);

/**
 * Recursively list every `*.map` file under `root`.
 *
 * A missing directory (for example the preset that was not selected in the
 * current build) is treated as "no maps".
 */
export async function collectSourceMapFiles(root: string): Promise<string[]> {
  const mapFiles: string[] = [];

  async function walk(dir: string): Promise<void> {
    let entries: import("node:fs").Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(".map")) {
        mapFiles.push(fullPath);
      }
    }
  }

  await walk(root);
  return mapFiles.sort();
}

/**
 * Delete every standalone source map under `root` and return the paths that
 * were removed. JS/CSS and all other assets are left untouched.
 */
export async function purgeSourceMaps(root: string): Promise<string[]> {
  const mapFiles = await collectSourceMapFiles(root);
  await Promise.all(mapFiles.map((file) => rm(file, { force: true })));
  return mapFiles;
}

/**
 * Remove standalone source maps from every configured public output root.
 * Missing directories are ignored.
 */
export async function removePublicSourceMaps(
  dirs: readonly string[] = PUBLIC_SOURCE_MAP_DIRS,
  baseDir: string = process.cwd()
): Promise<void> {
  const absoluteDirs = dirs.map((dir) => (isAbsolute(dir) ? dir : resolve(baseDir, dir)));
  await Promise.all(absoluteDirs.map((dir) => purgeSourceMaps(dir)));
}

/**
 * Vite plugin that is the unconditional backstop for "source maps never
 * ship as public static assets".
 *
 * Its `closeBundle` hook runs after Rollup's `writeBundle` hooks have
 * settled, which includes the Sentry plugin's source-map upload. It therefore
 * removes the maps only after they have been consumed for upload, and it runs
 * even when Sentry upload is not configured (for example when
 * `SENTRY_AUTH_TOKEN` is unset).
 */
export function sourceMapLeakGuardPlugin(
  dirs: readonly string[] = PUBLIC_SOURCE_MAP_DIRS,
  baseDir: string = process.cwd()
): Plugin {
  return {
    name: "prompt-builder:source-map-leak-guard",
    apply: "build",
    closeBundle() {
      return removePublicSourceMaps(dirs, baseDir);
    },
  };
}
