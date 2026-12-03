import {Boolean, Effect, Function, Layer, Option, Schema, Stream, pipe} from 'effect'

import {Component, Router, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'
import {BrowserHost, Html} from 'effect/ui/html'

import {chipImageSize} from '@deslop/components/components'
import type {ChipOptions} from '@deslop/components/components'
import type {PaneLeaf, Press} from '@deslop/components/model'
import {colors, hues, styles} from '@deslop/components/styles'
import {Icon, ListDetail, workbenchStyles, webStyle} from '@deslop/components/web'
import {readLayouts, webComponents} from '@deslop/components/web/components'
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
import {sessionDescription} from '#sessions/screen.ts'
import {returnTarget} from '#sign-ins/shared.ts'
import icon from '#web/icon.svg'

function mark<M>(h: Html.H<M>, source: string, size: number) {
	return h.span
		.class('design-mask')
		.attr('aria-hidden', 'true')
		.style({'--mark': `url("${source}")`, '--size': `${size}px`})
}

const components = webComponents<never>({hue: hues.auth})

const drawing: Omit<AuthUi<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>>, 'device'> = {
	...components,
	avatar(h, avatar, size, waiting) {
		return h.span
			.attr('aria-hidden', 'true')
			.class('design-avatar')
			.style({'--size': `${size}px`})
			.children(
				Option.match(Option.fromUndefinedOr(avatar.url), {
					onNone: () => avatar.initial,
					onSome: url =>
						h.img

							.attrs({alt: '', referrerpolicy: 'no-referrer', src: url})
				}),
				waiting === true &&
					components.text(
						h,
						{...styles.dot, backgroundColor: colors.warning, bottom: 3, position: 'absolute', right: 3},
						''
					)
			)
	},
	chip(h: Html.H<never>, options: ChipOptions) {
		if (options.image === undefined) return components.chip(h, options)
		const size = options.size ?? 36
		return h.span
			.attr('aria-hidden', 'true')
			.class('design-brand-chip')
			.style({'--size': `${size}px`})
			.children(mark(h, options.image.source, chipImageSize(size, options.image.pixel)))
	},
	line<M>(h: Html.H<M>, text: string, role: LineRole) {
		return h.p.attr('role', role).style(webStyle(workbenchStyles.line)).children(text)
	},
	mark: icon,
	requestAction(h, action, press) {
		return press(
			h.button
				.key(action.id)
				.class('design-control design-icon-control')
				.attrs({'aria-label': action.label, title: action.label, type: 'button'})
				.disabled(action.disabled === true),
			'click'
		).children(
			h.span
				.class('design-avatar')
				.style({'--size': '24px'})
				.children(Icon(h, action.symbol, 14))
		)
	},
	// The GitHub sign-in is a button that carries the GitHub mark.
	signIn<M>(h: Html.H<M>, options: {label: string; press: Press}) {
		return options
			.press(h.button.class('design-control design-button').attr('type', 'button'), 'click')
			.style(webStyle(workbenchStyles.control))
			.children(mark(h, marks.github, 20), options.label)
	}
}

const SessionAction = UiSchema.TaggedEnum({Ask: {}, Cancel: {}})
const Prompt = Component.define({
	message: SessionAction,
	model: Schema.Boolean,
	name: 'EndWebSession',
	restore: false
}).make({
	init: Function.constFalse,
	parts: (p, asking) => ({
		ask: p.part((el, event: string) => el.on(event, SessionAction.Ask())),
		asking,
		cancel: p.part((el, event: string) => el.on(event, SessionAction.Cancel()))
	}),
	update: {Ask: $ => $.set(true), Cancel: $ => $.set(false)}
})

const App = AuthApp(
	Html.vocabulary,
	(h, screen) =>
		Workspace<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>>(
			h,
			screen,
			{
				...drawing,
				device: (host, id, session, current, draw) => {
					const row = draw()
					if (current) return row
					return Prompt(host, {
						key: id,
						view: prompt =>
							host.div.children(
								components.rowWithAction(
									host,
									id,
									row,
									prompt
										.ask(
											host.button
												.class('design-control design-icon-control')
												.attrs({
													'aria-label': `End session: ${sessionDescription(session, current)}`,
													title: 'End session',
													type: 'button'
												}),
											'click'
										)
										.children(Icon(host, 'xmark', 14))
								),
								prompt.asking &&
									components.message(host, `End session? ${sessionDescription(session, current)}`, [
										components.button(host, {label: 'Cancel', press: prompt.cancel}),
										components.button(host, {
											destructive: true,
											label: 'End session',
											press: (el, event) => screen.endSession(prompt.cancel(el, event), event, id)
										})
									])
							)
					})
				},
				...readLayouts<never>(screen.stale),
				listDetail: (host, options) =>
					ListDetail(host, {
						...options,
						stale: screen.stale,
						workspaceBar: Boolean.match(screen.kind === 'directory', {
							onFalse: Function.constFalse,
							onTrue: Function.constant('always' as const)
						})
					})
			},
			true
		),
	{retryUnconfirmedSignOut: true}
)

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
