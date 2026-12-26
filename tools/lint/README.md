# @deslop/lint

Strict Oxlint, Effect and TypeScript preset for Vite+.

```bash
vp add -D @deslop/lint@latest vite-plus@1.12.0 @effect/tsgo@latest tsrs@7.1.0
```

Set `"type": "module"` in `package.json` and match `tsrs` to Vite+'s bundled version so the patch applies.

```ts
// vite.config.ts
import {defineConfig} from 'vite-plus'

import {lint} from '@deslop/lint'

export default defineConfig({lint: {extends: [lint]}})
```

```jsonc
// package.json / tsconfig.json
{"scripts": {"prepare": "effect-tsgo patch --no-typescript --tsrs --oxlint"}}
{"extends": "@deslop/lint/tsconfig.json"}
```

Run `vp check --fix`, review, then `vp check`. Apply `--fix-suggestions` only to reviewed cases: Effect code actions can change inference or imports. Append repo selectors to `lint.rules['@deslop/lint/no-restricted-syntax']` rather than replacing it.
