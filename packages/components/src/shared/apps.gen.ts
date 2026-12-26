// Written from apps/*/package.json by tools/create/src/app-catalog.ts; `vp create app` and `deslop-lint manifests --fix` rewrite it.

// Every app: each has a server.
export const APP_NAMES = ['deploy', 'gateway', 'opm', 'portfolio', 'purcit-in-ostarie', 'scope', 'signal', 'stash', 'trips'] as const
export type AppName = (typeof APP_NAMES)[number]

// The apps with an iPhone app, which signs in through Gateway: a `src/iphone` folder.
export const SIGN_IN_APPS = ['deploy', 'gateway', 'opm', 'scope', 'stash', 'trips'] as const

// Each app's name as a person reads it: `config.title` in its manifest.
export const APP_TITLES = {'deploy': 'Deploy', 'gateway': 'Gateway', 'opm': 'OPM', 'portfolio': 'Portfolio', 'purcit-in-ostarie': 'El Purcît in Ostarie', 'scope': 'Scope', 'signal': 'Signal', 'stash': 'Stash', 'trips': 'Trips'} as const satisfies Record<AppName, string>

// The starter art goes away as soon as the app gets its own icon.
export const STARTER_ICONS = {} as const
export const STARTER_MARKS = {} as const
export const STARTER_TINTS = {} as const
