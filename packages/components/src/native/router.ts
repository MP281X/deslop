import {Boolean, Effect, FiberSet, Function, Layer, Option, String, pipe} from 'effect'

import {Router} from 'effect/ui'
import Linking from 'react-native/Libraries/Linking/Linking'

// Where a link opens and what to do once it has: an app's own link can mean more than a path.
export type IPhoneLink = {readonly followed: Effect.Effect<void>; readonly path: string}

export function iphoneRouter(
	routes: Router.Routes,
	appOrigin: string,
	scheme: string,
	options: {
		link?: (url: string) => Option.Option<IPhoneLink>
		replace?: (location: Router.Location) => boolean
		validateInitial?: boolean
	} = {}
) {
	function linkOf(url: string) {
		const custom = options.link?.(url)
		if (custom !== undefined && Option.isSome(custom)) return custom
		for (const prefix of [`${scheme}://`, appOrigin]) {
			if (String.startsWith(url, `${prefix}/`)) {
				return Option.some({followed: Effect.void, path: String.slice(url, prefix.length)} satisfies IPhoneLink)
			}
		}
		return Option.none()
	}
	// This Effect UI release has no iOS Router host. Feed the shared Router the OS's warm links.
	const follow = Layer.effectDiscard(
		Effect.gen(function* () {
			const router = yield* Router.Router
			// Each followed link runs in the layer's scope, so closing the app interrupts it.
			const runLink = yield* FiberSet.makeRuntime()
			yield* Effect.acquireRelease(
				Effect.sync(() =>
					Linking.addEventListener('url', event => {
						const link = Option.getOrUndefined(Option.flatMap(Option.fromNullishOr(event.url), linkOf))
						if (link === undefined) return
						const route = Option.getOrUndefined(routes.parse(link.path))
						if (route === undefined) return
						runLink(
							pipe(
								options.replace?.(router.location()) ?? true,
								Boolean.match({onFalse: () => router.push(route), onTrue: () => router.replace(route)}),
								Effect.andThen(link.followed)
							)
						)
					})
				),
				subscription => Effect.sync(() => subscription.remove())
			)
		})
	)
	return Layer.unwrap(
		Effect.gen(function* () {
			const initial = Option.flatMap(Option.fromNullishOr(yield* Effect.promise(() => Linking.getInitialURL())), linkOf)
			yield* Option.match(initial, {onNone: () => Effect.void, onSome: link => link.followed})
			return Layer.provideMerge(
				follow,
				Router.memory({
					routes,
					url: pipe(
						initial,
						Option.map(link => link.path),
						Option.filter(path => options.validateInitial !== true || Option.isSome(routes.parse(path))),
						Option.getOrElse(Function.constant('/'))
					)
				})
			)
		})
	)
}
