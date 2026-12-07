import {Effect, Function, Layer, Option, Stream} from 'effect'

import {Router} from 'effect/ui'
import {BrowserHost, Html} from 'effect/ui/html'

import {mountPage} from '@deslop/components/web/page'
import {observe} from '@deslop/runtime/client/atom'
import {Shell} from '@deslop/runtime/client/shell'
import {leaveForSignIn} from '@deslop/runtime/web/client'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {App as AuthShell} from '#app'
import {ReturnTo, StartSignIn, AuthRoute, layerAuth} from '#reads'

import {withSignOut} from '#identity/screen.ts'
import {Workspace} from '#identity/web.ts'
import {returnTarget} from '#sign-ins/shared.ts'

const App = AuthShell(Html.vocabulary, (h, screen) =>
	Workspace(h, withSignOut(screen, {retryUnconfirmedSignOut: true}))
)

// Auth starts directly at GitHub for the app that sent it here.
const layerActions = Layer.mergeAll(
	StartSignIn.toLayer(args =>
		Effect.asVoid(
			leaveForSignIn(() =>
				location.assign(`/sign-in?${new URLSearchParams({next: Option.getOrElse(args.next, () => location.origin)})}`)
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
	// On confirmed sign-out Auth returns to its home page; an unconfirmed end stays put with the shell's notice.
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

const layerPage = layerAuth.pipe(
	Layer.merge(layerActions),
	Layer.provideMerge(layerWebShell('auth', {signIn: 'manual', snapshots: ['/']}))
)

mountPage(AuthRoute, root => Layer.provide(BrowserHost.mount(App, Router.props(AuthRoute), root), layerPage))
