import {Array, Option, String, pipe} from 'effect'

// The app a file sits in, and its path below the app's root.
const APP = /^.*\/(?:apps\/(?<app>[^/]+)|tools\/create\/app\/template)\/(?<path>.*)$/u

export function appFile(filename: string, unmigrated: readonly string[]) {
	return pipe(
		filename,
		String.replaceAll('\\', '/'),
		String.match(APP),
		Option.filter(found => !Array.contains(unmigrated, found.groups?.['app'] ?? '')),
		Option.flatMap(found => Option.fromUndefinedOr(found.groups?.['path']))
	)
}
