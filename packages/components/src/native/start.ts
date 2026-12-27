import {Array, Function, Option, Struct, pipe} from 'effect'

// Where the app was left, by a restart into a newer version or by the person.
export type LeftPlace = {readonly path: string; readonly restarted: boolean}

// Where a launch opens: a tapped notification goes over a restart, which goes over a link, which goes over the place the person left.
export function startPath(
	from: {
		readonly left: Option.Option<LeftPlace>
		readonly link: Option.Option<string>
		readonly tapped: Option.Option<string>
	},
	answers: (path: string) => boolean
) {
	const left = Option.map(from.left, Struct.get('path'))
	const restarted = Option.exists(from.left, Struct.get('restarted'))
	return pipe(
		Array.getSomes([from.tapped, ...(restarted ? [left, from.link] : [from.link, left])]),
		Array.findFirst(answers),
		Option.getOrElse(Function.constant('/'))
	)
}
