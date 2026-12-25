import {Array, Effect, FiberSet, Function, Layer, Option, Predicate, String, Struct, pipe} from 'effect'

import {Router} from 'effect/ui'
import {Linking} from 'react-native'

export function iphoneRouter(
	routes: Router.Routes,
	appOrigin: string,
	scheme: string,
	options: {
		// Where it left off: opened before any link the app was launched by, or only without one.
		place?: Effect.Effect<Option.Option<{readonly path: string; readonly restarted: boolean}>>
		replace?: (location: Router.Location) => boolean
		subscribe?: (go: (path: string) => void) => {remove: () => void}
	} = {}
) {
	// The path of the app's own link, by its scheme or its web address.
	function pathOf(url: string) {
		return pipe(
			[`${scheme}://`, appOrigin],
			Array.findFirst(prefix => String.startsWith(url, `${prefix}/`)),
			Option.map(prefix => String.slice(url, prefix.length))
		)
	}
	// This Effect UI release has no iOS Router host. Feed the shared Router the OS's warm links.
	const follow = Layer.effectDiscard(
		Effect.gen(function* () {
			const router = yield* Router.Router
			// Each followed link runs in the layer's scope, so closing the app interrupts it.
			const runLink = yield* FiberSet.makeRuntime()
			function open(path: string) {
				Option.map(routes.parse(path), route =>
					runLink((options.replace?.(router.location()) ?? true) ? router.replace(route) : router.push(route))
				)
			}
			const subscribe = options.subscribe
			if (Predicate.isNotUndefined(subscribe)) {
				yield* Effect.acquireRelease(
					Effect.sync(() => subscribe(open)),
					subscription => Effect.sync(() => subscription.remove())
				)
			}
			yield* Effect.acquireRelease(
				Effect.sync(() =>
					Linking.addEventListener('url', event => {
						Option.map(pathOf(event.url), open)
					})
				),
				subscription => Effect.sync(() => subscription.remove())
			)
		})
	)
	return Layer.unwrap(
		Effect.gen(function* () {
			const left = Option.filter(yield* options.place ?? Effect.succeedNone, place =>
				Option.isSome(routes.parse(place.path))
			)
			const path = Option.map(left, Struct.get('path'))
			const initial = Option.exists(left, Struct.get('restarted'))
				? path
				: pipe(
						Option.fromNullishOr(yield* Effect.promise(() => Linking.getInitialURL())),
						Option.flatMap(pathOf),
						Option.orElse(Function.constant(path))
					)
			return Layer.provideMerge(follow, Router.memory({routes, url: Option.getOrElse(initial, Function.constant('/'))}))
		})
	)
}
