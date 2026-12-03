import 'react-native/Libraries/Core/setUpXHR'

import {Native, NativeApp} from '@effect/ui-native'

import {Boolean, Effect, Function, Layer, Number, Option} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {Router} from 'effect/ui'
import type {View} from 'effect/ui'

import {ListDetail} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {expoUi, hosted, neutralTint} from '@deslop/components/native/expo-ui'
import {systemText} from '@deslop/components/native/recycled'
import {NativeTheme, nativeStyle, nativeStyles} from '@deslop/components/native/theme'
import {colors, hues, palettes} from '@deslop/components/styles'
import {Authenticate} from '@deslop/runtime/client/shell'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {AuthApp} from '#app'
import {AuthRoute, isHome, ReturnTo, StartSignIn, layerAuth} from '#reads'
import {Workspace} from '#view'
import type {AuthUi} from '#view'

import {layerAlerts} from '#alerts/screen.ts'
import {marks} from '#identity/view.ts'
import {directoryOptions} from '#people/view.ts'
import {sessionDevice, sessionsHeading} from '#sessions/view.ts'

const system = expoUi(expoUiPackage.version)

const App = AuthApp(Native.vocabulary, (h, screen) =>
	NativeTheme(h, scheme => {
		const styles = nativeStyles(scheme)
		const foreground = {$type: 'foregroundStyle', style: {color: styles.body.color, type: 'color'}}
		const components = nativeComponents<never>({hue: hues.auth, scheme, system})
		const drawing: AuthUi<Native.H<never>, ReturnType<typeof components.view>, View.Content<never>> = {
			...components,
			avatar: (_host, avatar, size, waiting) => {
				// A person's picture is round, the shape of their GitHub avatar.
				const shape = nativeStyle(scheme, {
					alignItems: 'center',
					backgroundColor: colors.control,
					borderRadius: size / 2,
					display: 'flex',
					flexShrink: 0,
					height: size,
					justifyContent: 'center',
					overflow: 'hidden',
					position: 'relative',
					width: size
				} as const)
				const portrait = system
					.Group<never>()
					.prop('modifiers', [
						{$type: 'frame', height: size, width: size},
						{$type: 'background', style: {color: shape.backgroundColor, type: 'color'}},
						{$type: 'clipShape', shape: 'circle'}
					])
					.children(
						Option.match(Option.fromUndefinedOr(avatar.url), {
							onNone: () =>
								system
									.Text<never>()
									.prop('text', avatar.initial)
									.prop('modifiers', [{$type: 'font', size: Number.round(size * 0.4, 0), weight: 'bold'}, foreground]),
							onSome: url => system.sourceImage<never>(url, [{$type: 'aspectRatio', contentMode: 'fill'}])
						})
					)
				return system
					.Host<never>()
					.style(shape)
					.children(
						Boolean.match(waiting === true, {
							onFalse: () => portrait,
							onTrue: () =>
								system
									.Overlay<never>()
									.prop('alignment', 'bottomTrailing')
									.children(
										portrait,
										system
											.Image<never>()
											.prop('systemName', 'circle.fill')
											.prop('modifiers', [
												{$type: 'font', size: 7},
												{$type: 'foregroundStyle', style: {color: palettes[scheme].warning, type: 'color'}},
												{$type: 'padding', bottom: 3, trailing: 3},
												{$type: 'accessibilityHidden', hidden: true}
											])
									)
						})
					)
			},
			device: (host, id, session, current, draw, compact) =>
				sessionDevice(
					host,
					system,
					{
						...session,
						color: Boolean.match(current, {
							onFalse: () => palettes[scheme].secondary,
							onTrue: () => palettes[scheme].accent.auth
						}),
						current,
						danger: palettes[scheme].error,
						id,
						secondary: palettes[scheme].secondary
					},
					(el, event) => screen.endSession(el, event, id),
					Boolean.match(compact, {onFalse: Function.constUndefined, onTrue: () => draw})
				),
			headline: (host, options) =>
				system
					.Host<never>()
					.prop('matchContentsVertical', true)
					.children(
						system.Stack<never>().children(
							system.Spacer<never>(),
							system
								.Column<never>()
								.prop('spacing', 5)
								.children(
									options.lead !== undefined && hosted(host, system, options.lead),
									systemText<never>(system, options.title, 'title2'),
									options.line !== undefined && systemText<never>(system, options.line, 'subheadline')
								),
							system.Spacer<never>()
						)
					),
			hideColdPerson: screen.hideInitialPlaceholder,
			line: (host, text) => host.text.style(nativeStyles(scheme).line).children(text),
			listDetail: (host, options) => {
				const settings = {
					accent: palettes[scheme].accent.auth,
					hideInitialPlaceholder: screen.hideInitialPlaceholder,
					scrollRows: true
				}
				if (screen.kind !== 'directory' || screen.id === undefined) {
					return ListDetail<never, never>(host, options, scheme, system, settings)
				}
				const entries = screen.groups[0]?.entries
				const empty = entries?.[0]
				const directory = directoryOptions(host, screen, drawing, true)
				return ListDetail<never, never>(host, options, scheme, system, {
					...settings,
					duoArtwork: marks.auth,
					duoListContent: {rows: directory.list.rows},
					...(directory.detail?.content !== undefined && {duoDetailContent: directory.detail.content}),
					duoToolbar: {
						...screen.toolbar,
						actions: [
							{
								id: Boolean.match(screen.waitingOnly, {
									onFalse: Function.constant('waiting'),
									onTrue: Function.constant('all')
								}),
								label: 'Waiting for approval',
								selected: screen.waitingOnly,
								symbol: 'line.3.horizontal.decrease'
							}
						]
					},
					...(screen.waitingOnly &&
						!screen.loading &&
						screen.groups.length === 1 &&
						entries?.length === 1 &&
						empty?.kind === 'empty' &&
						empty.filtered === true && {
							duoListEmpty: system
								.Unavailable<never>()
								.prop('title', empty.text)
								.prop('systemImage', 'line.3.horizontal.decrease')
								.children(
									system
										.Slot<never>()
										.prop('name', 'actions')
										.children(
											screen.toolbar.choose(
												system
													.Button<never>()
													.prop('label', 'Show all people')
													.prop('modifiers', [{$type: 'buttonStyle', style: 'glass'}, neutralTint]),
												'buttonPress',
												Function.constant('all')
											)
										)
								)
						})
				})
			},
			mark: undefined,
			requestAction: (_host, action, press) =>
				system
					.Host<never>()
					.prop('matchContentsHorizontal', true)
					.prop('matchContentsVertical', true)
					.children(
						press(
							system
								.Button<never>()
								.prop('label', action.label)
								.prop('systemImage', action.symbol)
								.prop('modifiers', [
									{$type: 'buttonStyle', style: 'glass'},
									{$type: 'labelStyle', style: 'iconOnly'},
									{$type: 'accessibilityLabel', label: action.label},
									{$type: 'disabled', disabled: action.disabled === true},
									neutralTint
								]),
							'buttonPress'
						)
					),
			sessionsHeading: () => sessionsHeading(system, palettes[scheme].secondary),
			// The GitHub sign-in is a button that carries the GitHub mark.
			signIn: (_host, options) =>
				system
					.Host<never>()
					.prop('matchContentsVertical', true)
					.children(
						options
							.press(system.Button<never>(), 'buttonPress')
							.prop('modifiers', [
								{$type: 'buttonStyle', style: 'plain'},
								{$type: 'accessibilityLabel', label: options.label}
							])
							.children(
								system
									.Stack<never>()
									.prop('spacing', 8)
									.prop('modifiers', [
										foreground,
										{$type: 'padding', leading: styles.control.paddingInline, trailing: styles.control.paddingInline},
										{$type: 'frame', maxWidth: 10_000, minHeight: styles.control.minHeight},
										{
											$type: 'background',
											cornerRadius: styles.control.borderRadius,
											shape: 'roundedRectangle',
											style: {color: styles.control.backgroundColor, type: 'color'}
										}
									])
									.children(
										system.sourceImage<never>(marks.github, [{$type: 'frame', height: 20, width: 20}], true),
										system
											.Text<never>()
											.prop('text', options.label)
											.prop('modifiers', [{$type: 'font', size: styles.body.fontSize}])
									)
							)
					)
		}
		return Workspace(h, screen, drawing)
	})
)

// Auth keeps its own sign-in button; the shell owns the iPhone session.
const layerActions = Layer.provideMerge(
	Layer.mergeAll(
		layerAlerts,
		StartSignIn.toLayer(Effect.map(Authenticate, authenticate => () => Effect.asVoid(authenticate({})))),
		ReturnTo.toLayer(() => Effect.void)
	),
	layerAuth
)

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(AuthRoute)),
		Layer.provideMerge(
			layerActions,
			layerIPhoneShell({
				keepView: true,
				name: 'auth',
				replace: person => isHome(person) && person.search.person !== undefined,
				route: AuthRoute
			})
		)
	)
)
