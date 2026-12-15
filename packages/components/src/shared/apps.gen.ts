// Written from apps/*/package.json by tools/create/src/app-catalog.ts; `vp create app` and `deslop-lint manifests --fix` rewrite it.

// Every app under apps/.
export const APP_NAMES = ['auth', 'deploy', 'gateway', 'opm', 'portfolio', 'purcit-in-osteria', 'scope', 'stash', 'trips'] as const

// The apps whose iPhone app signs in through Auth: `config.iphone.auth` in their manifest.
export const SIGN_IN_APPS = ['auth', 'deploy', 'gateway', 'opm', 'scope', 'stash', 'trips'] as const

// Each app's name as a person reads it: `config.web.title` in its manifest.
export const APP_TITLES = {'auth': 'Auth', 'deploy': 'Deploy', 'gateway': 'Gateway', 'opm': 'OPM', 'portfolio': 'Portfolio', 'purcit-in-osteria': 'El Purcît in Ostarie', 'scope': 'Scope', 'stash': 'Stash', 'trips': 'Trips'} as const satisfies Record<(typeof APP_NAMES)[number], string>
