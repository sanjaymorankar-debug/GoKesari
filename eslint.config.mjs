import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // docs/ux-audit-2026-11 (Part D): icons use the size scale (16 / 20 / 24 / 32, 48 / 64 / 96 for
  // illustrations) through <Icon size>, never a raw width / height. A warning for now: <Icon> already
  // snaps an off-scale number to the scale, and the existing call sites move over as they are touched.
  {
    files: ["src/**/*.tsx"],
    ignores: ["src/components/board/icons.tsx", "src/components/empty-illustrations.tsx"],
    rules: {
      "no-restricted-syntax": [
        "warn",
        {
          selector:
            "JSXOpeningElement[name.name='Icon'] > JSXAttribute[name.name='size'] > JSXExpressionContainer > Literal:not([value=16]):not([value=20]):not([value=24]):not([value=32]):not([value=48]):not([value=64]):not([value=96])",
          message: "Icon sizes: 16, 20, 24 or 32 (48 / 64 / 96 for illustrations) — docs/ux-audit-2026-11.",
        },
        {
          selector: "JSXOpeningElement[name.name='svg'] > JSXAttribute[name.name=/^(width|height)$/]",
          message: "Use <Icon size> from @/components/board/icons instead of a raw <svg width/height> — docs/ux-audit-2026-11.",
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // The Android/iOS app: a separate Expo project with its own lint and typecheck.
    "mobile/**",
  ]),
]);

export default eslintConfig;
