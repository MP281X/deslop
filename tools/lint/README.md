# @deslop/lint

```bash
vp add -D @deslop/lint@latest vite-plus@1.11.1 @effect/tsgo@latest tsrs@7.1.0-rc.5
```

The preset and its plugins are ES modules, so the consuming `package.json` sets `"type": "module"`; the shared tsconfig expects `@types/node` and Vite+'s client types. Use Vite+ 1.11 with `@effect/tsgo` 0.79 or newer. Match `tsrs` to the version Vite+ bundles so the patch applies to the compiler that runs lint.

```ts
// vite.config.ts
import {defineConfig} from 'vite-plus'

import {lint} from '@deslop/lint'

export default defineConfig({lint: {extends: [lint]}})
```

```jsonc
// package.json
{"scripts": {"prepare": "effect-tsgo patch --no-typescript --tsrs --oxlint"}}
```

```jsonc
// tsconfig.json
{"extends": "@deslop/lint/tsconfig.json"}
```

Run `vp check --fix`, review the diff, then run `vp check` for formatting, lint, TypeScript and Effect diagnostics. Oxlint owns rule severities, file overrides and exceptions. The shared tsconfig sets Effect analysis options and disables the compiler’s second copy of the diagnostics.

Production code uses `effecttsgo/schema-sync`. Tests use `effecttsgo/schema-sync-in-effect` so constructing a fixture outside a generator can fail synchronously. An exception names one rule and gives a concrete reason. Stale exceptions fail the check.

```ts
export type Width = typeof Width.Type
// oxlint-disable-next-line effecttsgo/schema-number -- SwiftUI uses Infinity to fill the parent.
export const Width = Schema.Number
```

Effect reads `effectFn`, `extendedKeyDetection` and `pipeableMinArgCount` from tsconfig. The Oxlint plugin rejects these settings as rule options. Effect code actions exposed through `--fix-suggestions` can change inference or introduce conflicting imports, so apply them only to reviewed cases.

The typed pipe check starts at three calls. The syntax rule also checks nested data-first dual calls on plain data. Review evaluation order and inferred types before changing chains.

The barrel list omits `@effect/ui-native` because its kit barrel reaches React Native from shared web screens.

Add file ignores in `lint.ignorePatterns`, and append repository-specific selectors to the preset's `lint.rules['@deslop/lint/no-restricted-syntax']` rather than replacing it.

Under the shared compiler's `exactOptionalPropertyTypes`, omit an absent optional property, or pass an `Option` through when absence is part of the value. Use explicit `| undefined` only for third-party contracts that require it.
