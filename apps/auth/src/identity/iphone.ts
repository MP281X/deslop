import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import type {View} from 'effect/ui'

import {ListDetail} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {expoUi, neutralTint} from '@deslop/components/native/expo-ui'
import {pulling} from '@deslop/components/native/refresh'
import {nativeStyles} from '@deslop/components/native/theme'
import {problemScreen} from '@deslop/components/shell'
import {hues, palettes, styles} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {AuthScreen} from '#app'

import {marks} from './shared.ts'

import {AuthBoard} from '#home/iphone.ts'
import {DenySheet, DetailRows, Leading, Line, PeopleRows, Request} from '#people/iphone.ts'
import type {Drawing} from '#people/iphone.ts'
import {withoutColdPlaceholders} from '#people/screen.ts'

// What fills the screen when there is no list to show: one centred column.
const CENTERED = {
	...styles.frame,
	alignItems: 'center',
	flexDirection: 'column',
	gap: 8,
	justifyContent: 'center',
	padding: 20
} as const

const system = expoUi(expoUiPackage.version)

export function Workspace(h: Native.H<never>, screen: AuthScreen, scheme: Scheme): View.Content<never> {
	const ui = nativeComponents<never>({hue: hues.auth, scheme, system})
	const drawing = {h, scheme, system} satisfies Drawing
	if (screen.kind === 'not-found') return problemScreen(h, ui, {back: screen.back, text: 'Page not found'})
	// Where someone who is not in yet starts: sign in, wait for an admin, or read why they were refused.
	if (screen.kind === 'access') {
		const line = nativeStyles(scheme).line
		return ui.layout(h, {
			content: ui.view(h, {style: CENTERED}, [
				...Boolean.match(screen.state === 'waiting', {
					onFalse: Array.empty,
					onTrue: () => [h.text.style(line).children('Waiting for an admin')]
				}),
				...Boolean.match(screen.state === 'sign-in' && screen.startingSignIn, {
					onFalse: Array.empty,
					onTrue: () => [h.text.style(line).children('Signing in…')]
				}),
				...Boolean.match(screen.state === 'sign-in' && !screen.startingSignIn, {
					onFalse: Array.empty,
					// The GitHub sign-in is a button that carries the GitHub mark.
					onTrue: () => [
						system
							.Host<never>()
							.prop('matchContentsVertical', true)
							.children(
								screen
									.signIn(system.Button<never>(), 'buttonPress')
									.prop('modifiers', [
										{$type: 'buttonStyle', style: 'plain'},
										{$type: 'accessibilityLabel', label: 'Continue with GitHub'}
									])
									.children(
										system
											.Stack<never>()
											.prop('spacing', 8)
											.prop('modifiers', [
												{$type: 'foregroundStyle', style: {color: nativeStyles(scheme).body.color, type: 'color'}},
												{
													$type: 'padding',
													leading: styles.control.paddingInline,
													trailing: styles.control.paddingInline
												},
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
													.prop('text', 'Continue with GitHub')
													.prop('modifiers', [{$type: 'font', size: styles.body.fontSize}])
											)
									)
							)
					]
				}),
				...Array.fromOption(
					Option.map(Option.fromUndefinedOr(screen.error), text => h.text.style(line).children(text))
				),
				...Array.map(screen.entries, entry => Line(drawing, screen.reload, entry))
			]),
			// A toolbar with nothing to press takes no room.
			toolbar: Boolean.match(Array.isReadonlyArrayNonEmpty(screen.toolbar.actions), {
				onFalse: Function.constUndefined,
				onTrue: () => screen.toolbar
			})
		})
	}
	// The home is a person's requests over time; the people and sessions list is behind the rail's icon.
	if (screen.home.shown) return AuthBoard(h, {scheme, screen, system})
	const settings = {
		accent: palettes[scheme].accent.auth,
		// The icon opens the home again, as it opened this list from it.
		duoRail: {choose: screen.toolbar.choose, icon: {id: 'requests', label: 'Requests', source: marks.auth}},
		hideInitialPlaceholder: screen.hideInitialPlaceholder,
		refresh: pulling(screen.pull, screen.pulling),
		scrollRows: true
	}
	// A member's whole screen is their own browser sessions.
	if (screen.kind === 'sessions') {
		return ListDetail<never, never>(
			h,
			{
				list: {
					rows: () => DetailRows(drawing, screen, screen.detail, true),
					state: {state: 'ready'},
					title: 'Auth',
					toolbar: screen.toolbar
				},
				selection: screen.selection
			},
			scheme,
			system,
			settings
		)
	}
	// An admin's is the people beside the person.
	const detail = Option.fromUndefinedOr(screen.detail)
	const content = Option.getOrUndefined(
		Option.map(detail, found =>
			DetailRows(
				drawing,
				screen,
				withoutColdPlaceholders(found, screen.hideInitialPlaceholder && screen.loading),
				false
			)
		)
	)
	const options = {
		defaultId: Boolean.match(Option.isNone(detail), {onFalse: Function.constUndefined, onTrue: () => screen.id}),
		detail: Option.match(detail, {
			onNone: () => {
				if (!screen.loading || screen.selection.id === undefined) return undefined
				return {state: {state: 'loading'}} as const
			},
			onSome: found => ({
				content,
				// The iPhone titles a detail by its person.
				heading: Option.getOrUndefined(
					Option.map(Option.fromUndefinedOr(found.person), person => ({
						leading: Leading(drawing, person.mark, 40),
						subtitle: person.item.line,
						title: person.item.title
					}))
				),
				state: {state: 'ready'} as const,
				toolbar: {actions: screen.detailToolbar, choose: screen.toolbar.choose}
			})
		}),
		list: {
			rows: (_active: unknown, _wide: unknown, roomy: boolean) => PeopleRows(drawing, screen, roomy),
			state: {
				state: Boolean.match(screen.loading, {
					onFalse: Function.constant('ready' as const),
					onTrue: Function.constant('loading' as const)
				})
			},
			title: 'Auth',
			toolbar: screen.toolbar,
			top: Request(drawing, screen)
		},
		selection: screen.selection,
		sheet: DenySheet(drawing, screen)
	} as const
	if (screen.id === undefined) return ListDetail<never, never>(h, options, scheme, system, settings)
	const entries = screen.groups[0]?.entries
	const empty = entries?.[0]
	return ListDetail<never, never>(h, options, scheme, system, {
		...settings,
		duoArtwork: marks.auth,
		duoListContent: {rows: options.list.rows},
		...(content !== undefined && {duoDetailContent: content}),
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
}
