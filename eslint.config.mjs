import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FlatCompat } from "@eslint/eslintrc";

const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

const config = [
  { ignores: [".next/**", "dist/**", "node_modules/**", "build/**", "desktop/dist/**", "desktop/release/**", "desktop/node_modules/**", "storage/**", "test-results/**", "next-env.d.ts"] },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "off", // API payloads in client views are loosely typed
      "@next/next/no-img-element": "off",
      "react/no-unescaped-entities": "off", // React escapes text content; apostrophes in copy are safe // thumbnails are private, signed and already sized
      "@typescript-eslint/no-unused-expressions": ["error", { allowShortCircuit: true, allowTernary: true }],
    },
  },
  // Electron's build hook is CommonJS by design.
  { files: ["desktop/after-pack.cjs"], rules: { "@typescript-eslint/no-require-imports": "off" } },
];

export default config;
