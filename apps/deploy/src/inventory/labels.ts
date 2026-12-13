import {Array, Function, Option, String, pipe} from 'effect'

import {ProcessLabel} from './contract.ts'

// /proc/<pid>/exe gives the executable independently of the command line or rewritten process title.
export function executableLabel(path: Option.Option<string>) {
	const executable = pipe(
		path,
		Option.map(String.replace(/ \(deleted\)$/u, '')),
		Option.flatMap(value => Array.last(String.split(value, '/'))),
		Option.filter(String.isNonEmpty),
		Option.getOrElse(Function.constant('Process'))
	)
	return ProcessLabel.make({detail: '', name: executable === 'vite-plus' ? 'vp' : executable})
}
