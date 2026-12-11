import { defineConfig } from "vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import viteTsConfigPaths from "vite-tsconfig-paths";
import tailwindcss from "@tailwindcss/vite";
import { nitro } from "nitro/vite";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { PUBLIC_SOURCE_MAP_GLOBS, sourceMapLeakGuardPlugin } from "./src/utils/source-map-cleanup";

const config = defineConfig({
  build: {
    sourcemap: "hidden", // Source map generation must be turned on ("hidden", true, etc.)
  },
  plugins: [
    devtools(),
    nitro(),
    // this is the plugin that enables path aliases
    viteTsConfigPaths({
      projects: ["./tsconfig.json"],
    }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
    sentryVitePlugin({
      org: "sv-u4",
      project: "javascript-tanstackstart-react",
      authToken: process.env.SENTRY_AUTH_TOKEN,
      // The release name (SENTRY_RELEASE) is still used to group and upload
      // source maps, but it must not be injected into the public bundles:
      // that injection changed every chunk's bytes and content-hashed
      // filename whenever SENTRY_RELEASE changed.
      release: {
        inject: false,
      },
      // The plugin's build telemetry is unrelated to source-map upload and
      // would only add external traffic during local/CI builds.
      telemetry: false,
      sourcemaps: {
        // Delete the uploaded maps from both preset public output roots.
        // The previous globs only matched `.output/public` (via the
        // dot-dir `*/**/public` pattern) and never matched
        // `.vercel/output/static` because glob skips the dot-directory
        // `.vercel` when descending with `./**`.
        filesToDeleteAfterUpload: [...PUBLIC_SOURCE_MAP_GLOBS],
      },
    }),
    // Unconditional backstop: standalone `.map` files are removed from the
    // public static roots after the Sentry upload hooks have consumed them.
    // This also covers builds without SENTRY_AUTH_TOKEN / upload settings.
    sourceMapLeakGuardPlugin(),
  ],
});

export default config;
