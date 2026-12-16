// Written from apps/*/package.json by tools/create/src/app-catalog.ts; `vp create app` and `deslop-lint manifests --fix` rewrite it.

// Service names include backends that emit telemetry without shipping a user interface.
export const SERVICE_NAMES = ['auth', 'deploy', 'gateway', 'opm', 'portfolio', 'scope', 'stash', 'trips'] as const

// Apps with a web client and an iPhone target.
export const APP_NAMES = ['deploy', 'gateway', 'opm', 'portfolio', 'scope', 'stash', 'trips'] as const

// The apps whose iPhone app signs in through Auth: `config.iphone.auth` in their manifest.
export const SIGN_IN_APPS = ['deploy', 'gateway', 'opm', 'scope', 'stash', 'trips'] as const

// Each app's name as a person reads it: `config.web.title` in its manifest.
export const APP_TITLES = {'deploy': 'Deploy', 'gateway': 'Gateway', 'opm': 'OPM', 'portfolio': 'Portfolio', 'scope': 'Scope', 'stash': 'Stash', 'trips': 'Trips'} as const satisfies Record<(typeof APP_NAMES)[number], string>
