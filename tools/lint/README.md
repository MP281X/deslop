# @deslop/lint

```bash
vp add -D @deslop/lint@latest vite-plus@latest @effect/tsgo@latest tsrs@7.1.0-rc.1
```

The preset and its plugins are ES modules, so the consuming `package.json` sets `"type": "module"`; the shared tsconfig expects `@types/node` and Vite+'s client types. Use Vite+ 1.10 with `@effect/tsgo` 0.78 or newer. Match `tsrs` to the version Vite+ bundles so the patch applies to the compiler that runs lint.

```ts
// vite.config.ts
import {defineConfig} from 'vite-plus'

import {lint} from '@deslop/lint'

export default defineConfig({lint: {extends: [lint]}})
```

```jsonc
// package.json
{
	"scripts": {
		"prepare": "effect-tsgo patch --no-typescript --tsrs --oxlint",
		"check": "effect-tsgo --tsrs-lint vp lint --type-aware --type-check",
		"fix": "effect-tsgo --tsrs-lint vp lint --fix --type-aware --type-check"
	}
}
```

```jsonc
// tsconfig.json
{"extends": "@deslop/lint/tsconfig.json"}
```

The shared tsconfig sets Effect severities for both the patched editor and `--type-check`. Leave the corresponding Oxlint rules disabled so each finding appears once. Only Oxlint runs the file-scoped `schema-sync` check outside tests. The compiler checks synchronous schema calls in Effect generators everywhere. The compiler checks chains of three or more calls on pipeable values. The syntax rule also checks nested data-first dual calls on plain data. Review the evaluation order of later arguments before flattening a chain.

Use `// @effect-diagnostics-next-line schemaNumber:off -- <reason>` for a local Effect exception. The compiler reports stale directives. Keep ordinary lint exceptions in the `oxlint-disable-next-line` format.

The barrel list omits `@effect/ui-native` because its kit barrel reaches React Native from shared web screens.

Add ignores and repository-specific selectors to the preset's `lint.rules['@deslop/lint/no-restricted-syntax']`, not in place of it.

Under the shared compiler's `exactOptionalPropertyTypes`, omit an absent optional property, or pass an `Option` through when absence is part of the value. Use explicit `| undefined` only for third-party contracts that require it.
