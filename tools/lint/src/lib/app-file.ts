import {Array, Boolean, Option, String, pipe} from 'effect'

// The app a file sits in, and its path below the app's root.
const APP = /^.*\/(?:apps\/([^/]+)|tools\/create\/app\/template)\/(.*)$/u

export function appFile(filename: string, unmigrated: readonly string[]) {
	return pipe(
		filename,
		String.replaceAll('\\', '/'),
		String.match(APP),
		Option.filter(found =>
			pipe(
				found,
				Array.get(1),
				Option.exists(name => Array.contains(unmigrated, name)),
				Boolean.not
			)
		),
		Option.flatMap(Array.get(2))
	)
}
