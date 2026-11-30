import {Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {BrowserHost, Html} from '@effect/ui/html'

import {Effect, Layer, Number, Option, pipe} from 'effect'

import {FetchHttpClient, HttpClient, HttpClientResponse} from 'effect/http'

import type {PaneLeaf, Press} from '@deslop/components/model'
import {hues} from '@deslop/components/styles'
import {styles, webStyle} from '@deslop/components/web'
import {webComponents} from '@deslop/components/web/components'
import {mountPage} from '@deslop/components/web/page'
import {AuthError, signInUrl} from '@deslop/runtime/shared/auth'
import {leaveForSignIn} from '@deslop/runtime/web/client'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {AuthApp} from '#app'
import {RecoverSignIn, ReturnTo, SignOut, StartSignIn, AuthRoute, layerAuth} from '#reads'
import {Workspace} from '#view'
import type {AuthUi, LineRole} from '#view'

import {marks} from '#identity/view.ts'
import type {Avatar} from '#people/screen.ts'
import {avatarStyle} from '#people/view.ts'
import {returnTarget} from '#sign-ins/shared.ts'
import icon from '#web/icon.svg'

const MARK_STYLE = {flexShrink: '0', height: '20px', objectFit: 'contain', width: '20px'}

function Picture<M>(h: Html.H<M>, avatar: Avatar, size: number) {
	return h.span
		.attr('aria-hidden', 'true')
		.style({
			...webStyle(avatarStyle(size)),
			...webStyle(styles.title),
			fontSize: `${Number.round(size * 0.4, 0)}px`,
			fontWeight: '700'
		})
		.children(
			Option.match(Option.fromUndefinedOr(avatar.url), {
				onNone: () => avatar.initial,
				onSome: url =>
					h.img
						.style({height: '100%', inset: '0', objectFit: 'cover', position: 'absolute', width: '100%'})
						.attrs({alt: '', referrerpolicy: 'no-referrer', src: url})
			})
		)
}

function Line<M>(h: Html.H<M>, text: string, role: LineRole) {
	return h.p.attr('role', role).style(webStyle(styles.line)).children(text)
}

// The GitHub sign-in is a button that carries the GitHub mark.
function SignIn<M>(h: Html.H<M>, options: {label: string; press: Press}) {
	return options
		.press(h.button.class('design-control design-button').attr('type', 'button'), 'click')
		.style({...webStyle(styles.control), color: styles.title.color, gap: '8px'})
		.children(h.img.style(MARK_STYLE).attrs({alt: '', src: marks.github}), options.label)
}

const drawing: AuthUi<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
	...webComponents<never>({hue: hues.auth}),
	avatar: Picture,
	line: Line,
	mark: icon,
	signIn: SignIn
}

const App = AuthApp(Html.vocabulary, (h, screen) => Workspace(h, screen, drawing))

// Auth is its own sign-in: the page goes to GitHub for the app that sent it here, and signing out reloads the page.
const layerActions = Layer.provide(
	Layer.mergeAll(
		StartSignIn.toLayer(args =>
			leaveForSignIn(() => location.assign(`/sign-in?${new URLSearchParams({next: args.next ?? location.origin})}`))
		),
		RecoverSignIn.toLayer(() => Effect.sync(() => location.replace(signInUrl(location.href)))),
		ReturnTo.toLayer(request =>
			Effect.sync(() => {
				Option.map(returnTarget(request.next, location.origin, location.protocol === 'http:'), target =>
					location.assign(target)
				)
			})
		),
		SignOut.toLayer(
			Effect.map(
				HttpClient.HttpClient,
				client => () =>
					pipe(
						client.post(new URL('/sign-out', location.origin)),
						Effect.flatMap(HttpClientResponse.filterStatusOk),
						Effect.mapError(cause =>
							AuthError.make({cause, error: 'temporarily_unavailable', message: 'Couldn’t sign out'})
						),
						Effect.tap(() => Effect.sync(() => location.replace('/'))),
						Effect.as(false)
					)
			)
		)
	),
	FetchHttpClient.layer
)

const layerPage = pipe(layerAuth, Layer.merge(layerActions), Layer.provideMerge(layerWebShell('auth')))

mountPage(AuthRoute, root => Layer.provide(BrowserHost.mount(App, Router.props(AuthRoute), root), layerPage))
