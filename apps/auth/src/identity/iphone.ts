import type {Native} from '@effect/ui-native'

import {Option, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import type {View} from 'effect/ui'

import type {ToolbarOptions} from '@deslop/components/model'
import {ListDetail, updateBar} from '@deslop/components/native'
import {expoUi} from '@deslop/components/native/expo-ui'
import {placedToolbar, signOutOf, withProfile, withoutAccount} from '@deslop/components/native/navigation'
import {pulling} from '@deslop/components/native/refresh'
import {problemScreen} from '@deslop/components/shell'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {AuthScreen} from '#app'

import {accessProblem} from './screen.ts'
import {marks} from './shared.ts'

import {AuthBoard} from '#home/iphone.ts'
import {DenySheet, Leading, PeopleRows, PersonContent, PersonHeadline, Request} from '#people/iphone.ts'
import {withoutColdPlaceholders} from '#people/screen.ts'
import {EndingSheet, drawingOf} from '#sessions/iphone.ts'
import type {Drawing, PhoneHost, PhoneLeaf, PhoneUi} from '#sessions/iphone.ts'

const system = expoUi(expoUiPackage.version)

// The screens that hold no list keep the app's chrome: the bottom bar with the account's menu, Sign out among it where it is allowed.
function framed(drawing: Drawing, toolbar: Option.Option<ToolbarOptions>) {
	const accent = palettes[drawing.scheme].accent.auth
	return {
		...drawing.ui,
		layout: (host, options) =>
			withProfile<never>(host, drawing.system, signOutOf(toolbar), profile =>
				host.view.style({flex: 1}).children(
					drawing.system
						.Host<never>()
						.prop('colorScheme', drawing.scheme)
						.prop('seedColor', accent)
						.style({flex: 1})
						.children(
							drawing.system
								.Navigation<never>()
								.children(
									placedToolbar(
										drawing.system,
										drawing.system
											.RNHost<never>()
											.children(host.view.style({flex: 1}).prop('collapsable', false).children(options.content)),
										{profile, toolbar: withoutAccount(toolbar)}
									)
								)
						),
					updateBar(host, drawing.system)
				)
			)
	} satisfies PhoneUi
}

export function Workspace(h: Native.H<never>, screen: AuthScreen, scheme: Scheme): View.Content<never> {
	const drawing = drawingOf(h, scheme, system)
	if (screen.kind === 'not-found') {
		return problemScreen<PhoneHost, PhoneLeaf, View.Content<never>>(h, framed(drawing, Option.none()), {
			back: screen.back,
			text: 'Page not found'
		})
	}
	// Where someone who is not in yet starts: sign in, wait for an admin, or read why they were refused. The chrome stays, and the wait shows progress.
	if (screen.kind === 'access') {
		return problemScreen<PhoneHost, PhoneLeaf, View.Content<never>>(
			h,
			framed(drawing, Option.some(screen.toolbar)),
			accessProblem(screen)
		)
	}
	// The home is a person's requests over time; the people and sessions list is behind the rail's icon.
	if (screen.home.shown) return AuthBoard(h, {scheme, screen, system})
	const settings = {
		accent: palettes[scheme].accent.auth,
		// The icon opens the home again, as it opened this list from it.
		duoRail: {choose: screen.toolbar.choose, icon: {id: 'requests', label: 'Requests', source: marks.auth}},
		hideInitialPlaceholder: screen.hideInitialPlaceholder,
		refresh: pulling(screen.pull, {busy: screen.pulling})
	}
	// A member's whole screen is their own browser sessions.
	if (screen.kind === 'sessions') {
		return ListDetail<never, never>(
			h,
			{
				list: {
					rows: () => PersonContent(drawing, drawing.list, screen, screen.detail),
					state: {state: 'ready'},
					title: 'Auth',
					toolbar: screen.toolbar,
					top: PersonHeadline(drawing, screen.detail.person)
				},
				selection: screen.selection,
				sheet: Option.getOrUndefined(EndingSheet(drawing, screen))
			},
			scheme,
			{...settings, source: system}
		)
	}
	// An admin's is the people beside the person.
	const content = pipe(
		screen.detail,
		Option.map(found =>
			PersonContent(
				drawing,
				drawing.ui,
				screen,
				withoutColdPlaceholders(found, {cold: screen.hideInitialPlaceholder && screen.loading})
			)
		),
		Option.getOrUndefined
	)
	const options = {
		defaultId: Option.isNone(screen.detail) ? Option.getOrUndefined(screen.id) : undefined,
		detail: Option.match(screen.detail, {
			onNone: () => {
				if (!screen.loading || Option.isNone(screen.selection.id)) return undefined
				return {state: {state: 'loading'}} as const
			},
			onSome: found => ({
				content,
				// The iPhone titles a detail by its person.
				heading: pipe(
					found.person,
					Option.map(person => ({
						leading: Leading(drawing, person.mark, 40),
						subtitle: person.item.line,
						title: person.item.title
					})),
					Option.getOrUndefined
				),
				state: {state: 'ready'} as const,
				toolbar: {actions: screen.detailToolbar, choose: screen.toolbar.choose}
			})
		}),
		list: {
			rows: () => PeopleRows(drawing, screen),
			state: {state: screen.loading ? ('loading' as const) : ('ready' as const)},
			title: 'Auth',
			toolbar: screen.toolbar,
			top: Request(drawing, screen)
		},
		selection: screen.selection,
		sheet: pipe(
			DenySheet(drawing, screen),
			Option.orElse(() => EndingSheet(drawing, screen)),
			Option.getOrUndefined
		)
	} as const
	if (Option.isNone(screen.id)) return ListDetail<never, never>(h, options, scheme, {...settings, source: system})
	return ListDetail<never, never>(h, options, scheme, {
		...settings,
		duoArtwork: marks.auth,
		duoListContent: {rows: options.list.rows},
		...(content !== undefined && {duoDetailContent: content}),
		source: system
	})
}
