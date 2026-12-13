import { defineConfig } from "vite";
import vinext from "vinext";
import { cloudflare } from "@cloudflare/vite-plugin";
import { kvDataAdapter } from "@vinext/cloudflare/cache/kv-data-adapter";

// workerd copies the Worker bundle onto the V8 heap (128 MB limit), and a
// single character above U+00FF forces V8 to store the whole file as UTF-16.
// Minifying with ASCII charset keeps every server chunk within one-byte Latin-1.
const oneByteServerBuild = {
  minify: true,
  rolldownOptions: {
    output: {
      charset: "ascii" as const,
    },
  },
};

export default defineConfig({
  resolve: {
    alias: [
      // Cloudflare Workers disallow runtime WebAssembly.Module() compilation;
      // use Prisma's edge/workerd entry which imports the .wasm module statically.
      { find: /^@prisma\/client$/, replacement: "@prisma/client/edge" },
    ],
  },
  environments: {
    rsc: { build: oneByteServerBuild },
    ssr: { build: oneByteServerBuild },
  },
  plugins: [
    vinext({
      react: { compiler: true },
      cache: { data: kvDataAdapter() },
    }),
    cloudflare({
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
    }),
  ],
});
