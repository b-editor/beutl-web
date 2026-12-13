import { defineConfig } from "vite";
import vinext from "vinext";
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  resolve: {
    alias: [
      // Cloudflare Workers disallow runtime WebAssembly.Module() compilation;
      // use Prisma's edge/workerd entry which imports the .wasm module statically.
      { find: /^@prisma\/client$/, replacement: "@prisma/client/edge" },
    ],
  },
  plugins: [
    vinext({
      react: { compiler: true },
    }),
    cloudflare({
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
    }),
  ],
});
