import {Boolean, Function, Option} from 'effect'

import type {View} from 'effect/ui'

import type {ToolbarOptions} from '@deslop/components/model'
import {problemScreen} from '@deslop/components/shell'
import {ListDetail} from '@deslop/components/web'
import type {HeaderCells} from '@deslop/components/web'
import {HardHeader} from '@deslop/components/web/header'

import type {AuthScreen} from '#app'

import {accessProblem} from './screen.ts'
import {marks} from './shared.ts'

import {AuthHome} from '#home/web.ts'
import {peopleCommands} from '#people/screen.ts'
import {Cover, DenySheet, PeopleRows, PersonContent, PersonHeading} from '#people/web.ts'
import {EndingSheet, ui} from '#sessions/web.ts'
import type {WebHost, WebLeaf} from '#sessions/web.ts'

// The one hard header of every screen but the home: Auth's mark, the way back to the home once someone is in, what the screen holds, and the account's menu with Sign out where it is allowed.
function Header(h: WebHost, toolbar?: ToolbarOptions, cells?: HeaderCells<View.Input<never>>) {
	const mark = h.button.attr('type', 'button').attr('aria-label', 'Requests')
	return HardHeader(h, {
		figures: [],
		leading: Option.match(Option.fromUndefinedOr(toolbar), {
			onNone: () => mark.disabled(true),
			onSome: options => options.choose(mark, 'click', Function.constant('requests'))
		}).children(h.img.attrs({alt: '', 'data-pixel': '', src: marks.auth}), h.span.children('Auth')),
		returnsHome: true,
		...(cells !== undefined && {search: cells.search, toggle: cells.toggle}),
		...(toolbar !== undefined && {toolbar})
	})
}

export function Workspace(h: WebHost, screen: AuthScreen) {
	if (screen.kind === 'not-found') {
		return problemScreen<WebHost, WebLeaf, View.Content<never>>(h, ui, {
			back: screen.back,
			header: Header(h),
			text: 'Page not found'
		})
	}
	// Where someone who is not in yet starts: sign in, wait for an admin, or read why they were refused. The header stays, and the wait shows progress.
	if (screen.kind === 'access') {
		return problemScreen<WebHost, WebLeaf, View.Content<never>>(h, ui, {
			...accessProblem(screen),
			header: Header(h, screen.toolbar)
		})
	}
	if (screen.home.shown) return AuthHome(h, screen)
	// A member's whole screen: their own browser sessions.
	if (screen.kind === 'sessions') {
		return ListDetail<never, never>(h, {
			header: cells => Header(h, screen.toolbar, cells),
			list: {
				rows: () => PersonContent(h, screen, screen.detail),
				state: {state: 'ready'},
				title: 'Auth',
				toolbar: screen.toolbar,
				...(screen.detail.person !== undefined && {
					top: ui.headline(h, {
						lead: Cover(h, screen.detail.person.mark, 56),
						line: screen.detail.person.item.line,
						title: screen.detail.person.item.title
					})
				})
			},
			selection: screen.selection,
			sheet: EndingSheet(h, screen)
		})
	}
	// An admin's is the people beside the person.
	return ListDetail<never, never>(h, {
		defaultId: screen.id,
		detail: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(screen.detail), found => ({
				content: PersonContent(h, screen, found),
				heading: PersonHeading(h, found.person),
				state: {state: 'ready'} as const,
				toolbar: {actions: screen.detailToolbar, choose: screen.toolbar.choose}
			}))
		),
		header: cells => Header(h, screen.toolbar, cells),
		list: {
			commands: peopleCommands(screen.groups, screen.selection.select),
			rows: () => PeopleRows(h, screen),
			state: Boolean.match(screen.loading, {
				onFalse: () => ({state: 'ready'}) as const,
				onTrue: () => ({state: 'loading'}) as const
			}),
			title: 'Auth',
			toolbar: screen.toolbar
		},
		selection: screen.selection,
		sheet: Boolean.match(screen.deny?.prompt !== undefined, {
			onFalse: () => EndingSheet(h, screen),
			onTrue: () => DenySheet(h, screen)
		})
	})
}
