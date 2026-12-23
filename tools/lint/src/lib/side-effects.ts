import {String} from 'effect'

export const PHONE_ENTRY = './src/native/app.ts'

export function appWorkspace(folder: string) {
	return String.startsWith(folder, 'apps/') || folder === 'tools/create/app/template'
}

// Only these source files can start work when loaded; an app has those of its parts. The bundles and the native setup have narrower exceptions.
export function entryPoints(folder: string) {
	if (appWorkspace(folder)) return ['./src/iphone/main.ts', './src/server.ts', './src/web/main.ts']
	if (folder === 'tools/build') return ['./src/iphone.ts', './src/release.ts', './src/server.ts']
	if (folder === 'tools/create') return ['./src/app.cli.ts', './src/package.cli.ts']
	if (folder === 'tools/lint') return ['./src/main.cli.ts']
	return []
}
