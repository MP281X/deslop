import {Array, Function, Option, String, pipe} from 'effect'

import {ProcessLabel} from './contract.ts'

// /proc/<pid>/exe gives the executable independently of the command line or rewritten process title.
export function executableLabel(path: Option.Option<string>) {
	const executable = pipe(
		path,
		Option.map(String.replace(/ \(deleted\)$/u, '')),
		Option.map(String.replace(/\/claude\/versions\/[0-9]+\.[0-9]+\.[0-9]+$/u, '/claude')),
		Option.flatMap(value => Array.last(String.split(value, '/'))),
		Option.filter(name => Option.isSome(String.match(name, /^(?![0-9a-f]{12,}$)[a-z0-9_.+-]{1,64}$/iu))),
		Option.getOrElse(Function.constant('Process'))
	)
	return ProcessLabel.make({detail: '', name: executable === 'vite-plus' ? 'vp' : executable})
}
