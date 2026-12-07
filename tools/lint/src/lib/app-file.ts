import {Option, String, pipe} from 'effect'

// The app a file sits in, and its path below the app's root.
const APP = /^.*\/(?:apps\/(?<app>[^/]+)|tools\/create\/app\/template)\/(?<path>.*)$/u

export function appFile(filename: string) {
	return pipe(
		filename,
		String.replaceAll('\\', '/'),
		String.match(APP),
		Option.flatMap(found => Option.fromUndefinedOr(found.groups?.['path']))
	)
}

// A file of an app's source, by its path below the app's root.
export function appSource(filename: string) {
	return Option.getOrUndefined(Option.filter(appFile(filename), String.startsWith('src/')))
}
