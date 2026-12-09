import {Array, Option, Result, String, pipe} from 'effect'

export type NamedRoute = {readonly method: string; readonly path: string}

function segments(path: string) {
	return pipe(path, String.split(/[?#]/u), Array.headNonEmpty, String.split('/'), Array.filter(String.isNonEmpty))
}

type Match = {readonly score: number; readonly wildcard: boolean}

// The template of a request's route: the most specific match wins, and a catch-all names nothing.
export function routeName(routes: readonly NamedRoute[], method: string, url: string) {
	const request = segments(url)
	return pipe(
		routes,
		Array.filterMap(route => {
			if (route.method !== '*' && route.method !== method && !(method === 'HEAD' && route.method === 'GET')) {
				return Result.failVoid
			}
			if (route.path === '*') return Result.failVoid
			const template = segments(route.path)
			return pipe(
				// How many literal segments the template and the request share; `:name` matches any one segment and a trailing `*` the rest.
				Array.reduce(template, Option.some<Match>({score: 0, wildcard: false}), (found, part, index) =>
					Option.flatMap(found, current => {
						if (current.wildcard) return Option.some(current)
						if (part === '*') {
							return index === template.length - 1 ? Option.some({...current, wildcard: true}) : Option.none()
						}
						const asked = request[index]
						if (asked === undefined) return Option.none()
						if (String.startsWith(part, ':')) return Option.some(current)
						return part === asked ? Option.some({...current, score: current.score + 1}) : Option.none()
					})
				),
				Option.filter(current => current.wildcard || request.length === template.length),
				Option.map(current => current.score),
				Option.match({onNone: () => Result.failVoid, onSome: score => Result.succeed({route, score})})
			)
		}),
		Array.reduce(Option.none<{route: NamedRoute; score: number}>(), (best, found) =>
			Option.match(best, {
				onNone: () => Option.some(found),
				onSome: kept => Option.some(found.score > kept.score ? found : kept)
			})
		),
		Option.match({onNone: () => method, onSome: found => `${method} ${found.route.path}`})
	)
}
