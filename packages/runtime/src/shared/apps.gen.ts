// Written from apps/*/package.json by tools/create/src/app-catalog.ts; `vp create app` and `deslop-lint manifests --fix` rewrite it.

// Every app under apps/.
export const APP_NAMES = ['auth', 'deploy', 'gateway', 'opm', 'portfolio', 'scope', 'stash', 'trips'] as const

// The apps whose iPhone app signs in through Auth: `config.iphone.auth` in their manifest.
export const SIGN_IN_APPS = ['auth', 'deploy', 'gateway', 'opm', 'scope', 'stash', 'trips'] as const
