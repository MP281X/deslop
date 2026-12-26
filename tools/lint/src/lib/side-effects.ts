import {Array, Option, Record, String, pipe} from 'effect'

export const PHONE_ENTRY = './src/native/app.ts'

// The one kind of folder an app lives in, and the template new ones start from.
export const APP_FOLDER = '(?:apps/[^/]+|tools/create/app/template)'

// Only these source files can start work when loaded, by the folder they start; an app has those of its parts. The style sheets and the native setup have narrower exceptions.
const ENTRIES = {
	[APP_FOLDER]: ['iphone/main', 'server', 'web/main'],
	'apps/signal': ['sculpt/foundry', 'sculpt/garden', 'sculpt/harbour', 'sculpt/knight'],
	'tools/build': ['iphone', 'release', 'server'],
	'tools/create': ['app.cli'],
	'tools/lint': ['main.cli']
}

export const ENTRY_POINT = pipe(
	Record.toEntries(ENTRIES),
	Array.map(entry => `${entry[0]}/src/(?:${Array.join(entry[1], '|')})\\.ts`),
	Array.join('|')
)

export function appWorkspace(folder: string) {
	return Option.isSome(String.match(folder, new RegExp(`^${APP_FOLDER}$`, 'u')))
}

export function entryPoints(folder: string) {
	return pipe(
		Record.toEntries(ENTRIES),
		Array.findFirst(entry => Option.isSome(String.match(folder, new RegExp(`^${entry[0]}$`, 'u')))),
		Option.match({onNone: Array.empty, onSome: entry => Array.map(entry[1], file => `./src/${file}.ts`)})
	)
}
