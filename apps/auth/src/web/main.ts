import {Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {BrowserHost, Html} from '@effect/ui/html'

import {Effect, Function, Layer, Number, Option, Stream, pipe} from 'effect'

import {chipImageSize} from '@deslop/components/components'
import type {ChipOptions} from '@deslop/components/components'
import type {PaneLeaf, Press} from '@deslop/components/model'
import {hues} from '@deslop/components/styles'
import {styles, webStyle} from '@deslop/components/web'
import {webComponents} from '@deslop/components/web/components'
import {mountPage} from '@deslop/components/web/page'
import {observe} from '@deslop/runtime/client/atom'
import {Shell} from '@deslop/runtime/client/shell'
import {leaveForSignIn} from '@deslop/runtime/web/client'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {AuthApp} from '#app'
import {ReturnTo, StartSignIn, AuthRoute, layerAuth} from '#reads'
import {Workspace} from '#view'
import type {AuthUi, LineRole} from '#view'

import {marks} from '#identity/view.ts'
import type {Avatar} from '#people/screen.ts'
import {avatarStyle} from '#people/view.ts'
import {returnTarget} from '#sign-ins/shared.ts'
import icon from '#web/icon.svg'

function markStyle(source: string, size: number) {
	return {
		backgroundColor: 'currentColor',
		flexShrink: '0',
		height: `${size}px`,
		mask: `url("${source}") center / contain no-repeat`,
		width: `${size}px`
	}
}

const components = webComponents<never>({hue: hues.auth})

function Chip(h: Html.H<never>, options: ChipOptions) {
	if (options.image === undefined) return components.chip(h, options)
	const size = options.size ?? 36
	return h.span
		.attr('aria-hidden', 'true')
		.style(
			webStyle({
				...styles.chip,
				borderRadius: Number.round(size / 4, 0),
				color: styles.title.color,
				height: size,
				width: size
			})
		)
		.children(h.span.style(markStyle(options.image.source, chipImageSize(size, options.image.pixel))))
}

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
		.children(h.span.style(markStyle(marks.github, 20)).attr('aria-hidden', 'true'), options.label)
}

const drawing: AuthUi<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
	...components,
	avatar: Picture,
	chip: Chip,
	line: Line,
	mark: icon,
	signIn: SignIn
}

const App = AuthApp(Html.vocabulary, (h, screen) => Workspace(h, screen, drawing), {retryUnconfirmedSignOut: true})

// Auth starts directly at GitHub for the app that sent it here.
const layerActions = Layer.mergeAll(
	StartSignIn.toLayer(args =>
		Effect.asVoid(
			leaveForSignIn(() => location.assign(`/sign-in?${new URLSearchParams({next: args.next ?? location.origin})}`))
		)
	),
	ReturnTo.toLayer(request =>
		Effect.sync(() => {
			Option.map(returnTarget(request.next, location.origin, location.protocol === 'http:'), target =>
				location.assign(target)
			)
		})
	),
	// On confirmed sign-out Auth returns to its home page; an unconfirmed end stays put with the shell's notice.
	Layer.effectDiscard(
		Effect.gen(function* () {
			yield* pipe(
				observe((yield* Shell).outcome, outcome => Option.exists(outcome, result => result.remote === 'confirmed')),
				Stream.filter(Function.identity),
				Stream.runForEach(() => Effect.sync(() => location.replace('/'))),
				Effect.forkScoped
			)
		})
	)
)

const layerPage = pipe(
	layerAuth,
	Layer.merge(layerActions),
	Layer.provideMerge(layerWebShell('auth', {autoSignIn: false, snapshots: ['/']}))
)

mountPage(AuthRoute, root => Layer.provide(BrowserHost.mount(App, Router.props(AuthRoute), root), layerPage))
