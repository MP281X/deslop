import {Effect, Function, Layer, Option, Stream} from 'effect'

import {Router} from 'effect/ui'

import {mountPage, mountWeb} from '@deslop/components/web/page'
import {observe} from '@deslop/runtime/client/atom'
import {Shell} from '@deslop/runtime/client/shell'
import {returnTarget} from '@deslop/runtime/shared/identity'
import {leaveForSignIn} from '@deslop/runtime/web/client'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {App} from '#app'
import {ReturnTo, StartSignIn, GatewayRoute, layerGateway} from '#reads'

import {withSignOut} from '#identity/screen.ts'
import {Workspace} from '#identity/web.ts'

// Gateway starts sign-in through its own runtime route and accepts only trusted return URLs.
const layerActions = Layer.mergeAll(
	StartSignIn.toLayer(args =>
		Effect.asVoid(
			leaveForSignIn(() =>
				location.assign(
					`/auth/sign-in?${new URLSearchParams({
						next: Option.getOrElse(args.next, () => {
							const here = new URL(location.href)
							here.searchParams.delete('error')
							return here.href
						})
					})}`
				)
			)
		)
	),
	ReturnTo.toLayer(request =>
		Effect.sync(() => {
			Option.map(
				returnTarget(request.next, location.origin, location.protocol === 'http:' ? 'local' : 'public'),
				target => location.assign(target)
			)
		})
	),
	// On confirmed sign-out Gateway returns to its home page; an unconfirmed end stays put with the shell's notice.
	Layer.effectDiscard(
		Effect.gen(function* () {
			yield* observe((yield* Shell).outcome, outcome =>
				Option.exists(outcome, result => result.remote === 'confirmed')
			).pipe(
				Stream.filter(Function.identity),
				Stream.runForEach(() => Effect.sync(() => location.replace('/'))),
				Effect.forkScoped
			)
		})
	)
)

const layerPage = layerGateway.pipe(
	Layer.merge(layerActions),
	Layer.provideMerge(layerWebShell('gateway', {signIn: 'manual', snapshots: ['/']}))
)

mountPage(GatewayRoute, root =>
	Layer.provide(
		mountWeb(
			elements => App(elements, (h, screen) => Workspace(h, withSignOut(screen))),
			Router.props(GatewayRoute),
			root
		),
		layerPage
	)
)
