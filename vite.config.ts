import { defineConfig } from "vite-plus";
import path from "node:path";

// Vite の alias は「完全一致」か「キー + '/' で始まる」ときにマッチするため、
// バレル (index.ts) を指すエントリだけではサブパス import が
// packages/<name>/src/index.ts/<subpath> という存在しないパスに書き換わる。
// パッケージごとにバレル用とサブパス用の 2 エントリを用意する。
function workspacePackage(name: string) {
  const src = path.resolve(__dirname, "packages", name, "src");
  return [
    {
      find: new RegExp(`^@beutl/${name}$`),
      replacement: path.join(src, "index.ts"),
    },
    { find: new RegExp(`^@beutl/${name}/`), replacement: `${src}/` },
  ];
}

// next/* は vinext のシムへ解決する。tests/ から見ても同じ実体に解決させる。
const vinextShimsDir = path.resolve(__dirname, "apps/web/node_modules/vinext/dist/shims");

export default defineConfig({
  // Next preserves JSX for its compiler. Component contract tests need Vite to
  // lower it before import analysis instead of inheriting that setting.
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    // Preserve the Vitest 4 mock-history behavior after upgrading to Vitest 5.
    clearMocks: false,
    // A test that reaches a public host fails: see the file for why a refused
    // request alone would not show.
    setupFiles: ["tests/stubs/no-public-fetch.ts"],
  },
  resolve: {
    alias: [
      // The production fetch handler is virtualized by vinext at build time.
      // Entry tests mock only that handler while exercising the actual
      // checked-in Web/API dispatch.
      {
        find: /^vinext\/server\/fetch-handler$/,
        replacement: path.resolve(__dirname, "tests/stubs/vinext-fetch-handler.ts"),
      },
      { find: /^@\//, replacement: `${path.resolve(__dirname, "apps/web/src")}/` },
      // @beutl/ui の exports は ./use-toast を src/hooks/ 配下へ向けており、
      // 下の構造的なサブパス解決 (src/<subpath>) では一致しない。
      {
        find: /^@beutl\/ui\/use-toast$/,
        replacement: path.resolve(__dirname, "packages/ui/src/hooks/use-toast.ts"),
      },
      ...workspacePackage("api"),
      ...workspacePackage("core"),
      ...workspacePackage("db"),
      ...workspacePackage("email"),
      ...workspacePackage("i18n"),
      // @beutl/next / @beutl/ui はバレルを持たずサブパスのみを公開する。
      {
        find: /^@beutl\/next\//,
        replacement: `${path.resolve(__dirname, "packages/next/src")}/`,
      },
      {
        find: /^@beutl\/ui\//,
        replacement: `${path.resolve(__dirname, "packages/ui/src")}/`,
      },
      // next/* は vinext のシムへ解決する。tests/ から vi.mock("next/cache")
      // と書いたときも、アクションが import する実体と同じファイルに解決させる。
      // replacement は文字列のまま alias に渡り、String.replace の置換パターンとして
      // "$1" にキャプチャが入る。
      {
        find: /^next\/(cache|headers|navigation|server|link|image)$/,
        replacement: `${vinextShimsDir}/$1.js`,
      },
      // server-only は Next.js 専用パッケージ。契約テストは node 環境で実行するため
      // 空モジュールに解決する。
      {
        find: "server-only",
        replacement: path.resolve(__dirname, "tests/stubs/server-only.ts"),
      },
    ],
  },
  // `vp lint` checks the whole workspace with this one config. Vite+ ignores
  // nested lint configs, so package-specific rules go in `overrides`, whose
  // globs are relative to this file.
  lint: {
    plugins: ["nextjs", "typescript", "react", "import", "jsx-a11y"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    categories: {
      correctness: "off",
    },
    env: {
      builtin: true,
      browser: true,
      node: true,
    },
    // gitignore-style patterns, rooted at this directory.
    ignorePatterns: [
      ".next/",
      ".vinext/",
      ".wrangler/",
      "apps/*/dist/",
      "apps/*/out/",
      "apps/*/build/",
      "next-env.d.ts",
      "worker-configuration.d.ts",
    ],
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      "no-array-constructor": "error",
      "no-unused-expressions": "warn",
      "no-unused-vars": "warn",
      "nextjs/google-font-display": "warn",
      "nextjs/google-font-preconnect": "warn",
      "nextjs/next-script-for-ga": "warn",
      "nextjs/no-async-client-component": "warn",
      "nextjs/no-before-interactive-script-outside-document": "warn",
      "nextjs/no-css-tags": "warn",
      "nextjs/no-head-element": "warn",
      "nextjs/no-html-link-for-pages": "error",
      "nextjs/no-img-element": "warn",
      "nextjs/no-page-custom-font": "warn",
      "nextjs/no-styled-jsx-in-document": "warn",
      "nextjs/no-sync-scripts": "error",
      "nextjs/no-title-in-document-head": "warn",
      "nextjs/no-typos": "warn",
      "nextjs/no-unwanted-polyfillio": "warn",
      "nextjs/inline-script-id": "error",
      "nextjs/no-assign-module-variable": "error",
      "nextjs/no-document-import-in-page": "error",
      "nextjs/no-duplicate-head": "error",
      "nextjs/no-head-import-in-document": "error",
      "nextjs/no-script-component-in-head": "error",
      "react/purity": "warn",
      "react/refs": "warn",
      "react/set-state-in-effect": "warn",
      "react/preserve-manual-memoization": "warn",
      "react/static-components": "warn",
      "typescript/ban-ts-comment": "error",
      "typescript/no-duplicate-enum-values": "error",
      "typescript/no-empty-object-type": "error",
      "typescript/no-explicit-any": "error",
      "typescript/no-extra-non-null-assertion": "error",
      "typescript/no-misused-new": "error",
      "typescript/no-namespace": "error",
      "typescript/no-non-null-asserted-optional-chain": "error",
      "typescript/no-require-imports": "error",
      "typescript/no-this-alias": "error",
      "typescript/no-unnecessary-type-constraint": "error",
      "typescript/no-unsafe-declaration-merging": "error",
      "typescript/no-unsafe-function-type": "error",
      "typescript/no-wrapper-object-types": "error",
      "typescript/prefer-as-const": "error",
      "typescript/prefer-namespace-keyword": "error",
      "typescript/triple-slash-reference": "error",
      "react/display-name": "error",
      "react/jsx-key": "error",
      "react/jsx-no-comment-textnodes": "error",
      "react/jsx-no-duplicate-props": "error",
      "react/jsx-no-target-blank": "off",
      "react/jsx-no-undef": "error",
      "react/no-children-prop": "error",
      "react/no-danger-with-children": "error",
      "react/no-direct-mutation-state": "error",
      "react/no-find-dom-node": "error",
      "react/no-is-mounted": "error",
      "react/no-render-return-value": "error",
      "react/no-string-refs": "error",
      "react/no-unescaped-entities": "error",
      "react/no-unknown-property": "off",
      "react/no-unsafe": "off",
      "react/react-in-jsx-scope": "off",
      "import/no-anonymous-default-export": "warn",
      "jsx-a11y/alt-text": [
        "warn",
        {
          elements: ["img"],
          img: ["Image"],
        },
      ],
      "jsx-a11y/aria-props": "warn",
      "jsx-a11y/aria-proptypes": "warn",
      "jsx-a11y/aria-unsupported-elements": "warn",
      "jsx-a11y/role-has-required-aria-props": "warn",
      "jsx-a11y/role-supports-aria-props": "warn",
      "react/rules-of-hooks": "error",
      "react/exhaustive-deps": "warn",
      "react/use-memo": "error",
      "react/incompatible-library": "warn",
      "react/immutability": "error",
      "react/globals": "error",
      "react/error-boundaries": "error",
      "react/set-state-in-render": "error",
      "react/unsupported-syntax": "warn",
    },
    overrides: [
      {
        files: ["**/*.ts", "**/*.tsx", "**/*.mts", "**/*.cts"],
        rules: {
          "constructor-super": "off",
          "getter-return": "off",
          "no-class-assign": "off",
          "no-const-assign": "off",
          "no-dupe-class-members": "off",
          "no-dupe-keys": "off",
          "no-func-assign": "off",
          "no-import-assign": "off",
          "no-new-native-nonconstructor": "off",
          "no-obj-calls": "off",
          "no-redeclare": "off",
          "no-setter-return": "off",
          "no-this-before-super": "off",
          "no-unreachable": "off",
          "no-unsafe-negation": "off",
          "no-var": "error",
          "no-with": "off",
          "prefer-const": "error",
          "prefer-rest-params": "error",
          "prefer-spread": "error",
        },
      },
      {
        // Tests cast mocks and fixtures freely, and register Vitest hooks
        // through helpers named use* (useFixedAiRateCards) that are not React
        // hooks.
        files: ["tests/**"],
        rules: {
          "typescript/no-explicit-any": "off",
          "react/rules-of-hooks": "off",
        },
      },
      {
        // These parse untrusted JSON or XML, or cast a Prisma delegate, and
        // check each field by hand. They were written before lint covered
        // packages/; remove a file from this list once its input is typed.
        files: [
          "packages/api/src/git/lfs.ts",
          "packages/api/src/git/media-worker.ts",
          "packages/api/src/git/repo-durable-object.ts",
          "packages/api/src/git/s3-object-store.ts",
          "packages/db/src/package-checkout-attempt.ts",
        ],
        rules: {
          "typescript/no-explicit-any": "off",
        },
      },
      {
        files: ["apps/web/**"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              paths: [
                {
                  name: "@/prisma",
                  message:
                    "Access the database through @/lib/db functions instead of importing @/prisma directly.",
                },
              ],
            },
          ],
        },
      },
      {
        files: [
          "apps/web/src/lib/db/**",
          "apps/web/src/lib/better-auth.ts",
          "apps/web/src/lib/store-utils.ts",
          "apps/web/src/lib/storage.ts",
          "apps/web/src/lib/app-release.ts",
          "apps/web/src/lib/api/packages-db.ts",
        ],
        rules: {
          "no-restricted-imports": "off",
        },
      },
      {
        files: ["apps/admin/**"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: ["@/prisma", "./prisma", "../prisma", "@prisma/*"],
                  message:
                    "Get the Prisma client from @beutl/db (getDb) instead of importing Prisma directly.",
                },
              ],
            },
          ],
        },
      },
      {
        files: ["apps/admin/src/prisma.ts", "apps/admin/src/instrumentation.ts"],
        rules: {
          "no-restricted-imports": "off",
        },
      },
      {
        // vinext apps run their own Vite 8 toolchain directly (vite dev / vite build).
        files: ["apps/*/vite.config.ts"],
        rules: {
          "vite-plus/prefer-vite-plus-imports": "off",
        },
      },
    ],
  },
  // Oxfmt's defaults (print width 100, double quotes, semicolons, trailing
  // commas). It also skips what .gitignore lists.
  fmt: {
    ignorePatterns: [
      // pnpm, Prisma and `wrangler types` write these. Formatting them would be
      // undone the next time they are written.
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "packages/db/prisma/migrations/**",
      "apps/*/worker-configuration.d.ts",
    ],
    overrides: [
      {
        // Readers of JSONC differ on trailing commas (wrangler accepts them,
        // jsonc-parser's default rejects them), so leave them out.
        files: ["**/*.jsonc"],
        options: { trailingComma: "none" },
      },
    ],
  },
});
