// Written from apps/*/package.json by tools/create/src/app-catalog.ts; `vp create app` and `deslop-lint manifests --fix` rewrite it.

// Every app: each has a server.
export const APP_NAMES = ['deploy', 'gateway', 'opm', 'portfolio', 'purcit-in-osteria', 'scope', 'stash', 'trips'] as const

// The apps with a web page: a `src/web` folder.
export const WEB_APPS = ['deploy', 'gateway', 'opm', 'portfolio', 'purcit-in-osteria', 'scope', 'stash', 'trips'] as const

// The apps whose iPhone app signs in through Gateway: `config.iphone.signIn` in their manifest.
export const SIGN_IN_APPS = ['deploy', 'gateway', 'opm', 'scope', 'stash', 'trips'] as const

// Each app's name as a person reads it: `config.title` in its manifest.
export const APP_TITLES = {'deploy': 'Deploy', 'gateway': 'Gateway', 'opm': 'OPM', 'portfolio': 'Portfolio', 'purcit-in-osteria': 'El Purcît in Ostarie', 'scope': 'Scope', 'stash': 'Stash', 'trips': 'Trips'} as const satisfies Record<(typeof APP_NAMES)[number], string>

// Each app's port: `config.port` in its manifest. On a host without a domain the apps share the host, one port each.
export const APP_PORTS = {'deploy': 5102, 'gateway': 5103, 'opm': 5104, 'portfolio': 5105, 'purcit-in-osteria': 5110, 'scope': 5106, 'stash': 5108, 'trips': 5109} as const satisfies Record<(typeof APP_NAMES)[number], number>
