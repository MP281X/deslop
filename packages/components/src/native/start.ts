import {Array, Function, Option, String, pipe} from 'effect'

// Where a launch opens: a tapped notification goes over a restart into a newer version, which goes over a link.
export function startPath(
	from: {
		readonly left: Option.Option<string>
		readonly link: Option.Option<string>
		readonly tapped: Option.Option<string>
	},
	answers: (path: string) => boolean
) {
	return pipe(
		Array.getSomes([from.tapped, from.left, from.link]),
		Array.findFirst(path => String.startsWith(path, '/') && answers(path)),
		Option.getOrElse(Function.constant('/'))
	)
}
