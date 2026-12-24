import {Effect, FiberSet, Function, Layer, Option, Predicate, String, Struct, pipe} from 'effect'

import {Router} from 'effect/ui'
import {Linking} from 'react-native'

// Where a link opens and what to do once it has: an app's own link can mean more than a path.
export type IPhoneLink = {readonly followed: Effect.Effect<void>; readonly path: string}

export function iphoneRouter(
	routes: Router.Routes,
	appOrigin: string,
	scheme: string,
	options: {
		link?: (url: string) => Option.Option<IPhoneLink>
		replace?: (location: Router.Location) => boolean
		subscribe?: (go: (path: string) => void) => {remove: () => void}
	} = {}
) {
	function linkOf(url: string) {
		const custom = options.link?.(url)
		if (Predicate.isNotUndefined(custom) && Option.isSome(custom)) return custom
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
			function go(route: {readonly _tag: string}) {
				return (options.replace?.(router.location()) ?? true) ? router.replace(route) : router.push(route)
			}
			const subscribe = options.subscribe
			if (Predicate.isNotUndefined(subscribe)) {
				yield* Effect.acquireRelease(
					Effect.sync(() =>
						subscribe(path => {
							const route = Option.getOrUndefined(routes.parse(path))
							if (Predicate.isNotUndefined(route)) runLink(go(route))
						})
					),
					subscription => Effect.sync(() => subscription.remove())
				)
			}
			yield* Effect.acquireRelease(
				Effect.sync(() =>
					Linking.addEventListener('url', event => {
						const link = Option.getOrUndefined(Option.flatMap(Option.fromNullishOr(event.url), linkOf))
						if (Predicate.isUndefined(link)) return
						const route = Option.getOrUndefined(routes.parse(link.path))
						if (Predicate.isUndefined(route)) return
						runLink(Effect.andThen(go(route), link.followed))
					})
				),
				subscription => Effect.sync(() => subscription.remove())
			)
		})
	)
	return Layer.unwrap(
		Effect.gen(function* () {
			const initial = Option.flatMap(Option.fromNullishOr(yield* Effect.promise(() => Linking.getInitialURL())), linkOf)
			if (Option.isSome(initial)) yield* initial.value.followed
			return Layer.provideMerge(
				follow,
				Router.memory({
					routes,
					url: pipe(initial, Option.map(Struct.get('path')), Option.getOrElse(Function.constant('/')))
				})
			)
		})
	)
}
