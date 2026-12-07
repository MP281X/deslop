import {Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import type {ToolbarOptions} from '@deslop/components/model'
import {problemScreen} from '@deslop/components/shell'
import {HardHeader} from '@deslop/components/web/header'
import {ListDetail} from '@deslop/components/web/list-detail'
import type {HeaderCellsOptions} from '@deslop/components/web/workspace'

import type {AuthScreen} from '#app'

import {accessProblem} from './screen.ts'
import {marks} from './shared.ts'

import {AuthHome} from '#home/web.ts'
import {Cover, DenySheet, PeopleRows, PersonContent, PersonHeading} from '#people/web.ts'
import {EndingSheet, ui} from '#sessions/web.ts'
import type {WebHost, WebLeaf} from '#sessions/web.ts'

// The one hard header of every screen but the home: Auth's mark, the way back to the home once someone is in, what the screen holds, and the account's menu with Sign out where it is allowed.
function Header(
	h: WebHost,
	options: {readonly cells?: HeaderCellsOptions<View.Input<never>>; readonly toolbar?: ToolbarOptions}
) {
	const mark = h.button.attr('type', 'button').attr('aria-label', 'Requests')
	return HardHeader(h, {
		figures: [],
		leading: Option.match(Option.fromUndefinedOr(options.toolbar), {
			onNone: () => mark.disabled(true),
			onSome: toolbar => toolbar.choose(mark, 'click', () => Option.some('requests'))
		}).children(h.img.attrs({alt: '', 'data-pixel': '', src: marks.auth}), h.span.children('Auth')),
		returnsHome: true,
		...(options.cells !== undefined && {search: options.cells.search, toggle: options.cells.toggle}),
		...(options.toolbar !== undefined && {toolbar: options.toolbar})
	})
}

export function Workspace(h: WebHost, screen: AuthScreen) {
	if (screen.kind === 'not-found') {
		return problemScreen<WebHost, WebLeaf, View.Content<never>>(h, ui, {
			back: screen.back,
			header: Header(h, {}),
			text: 'Page not found'
		})
	}
	// Where someone who is not in yet starts: sign in, wait for an admin, or read why they were refused. The header stays, and the wait shows progress.
	if (screen.kind === 'access') {
		return problemScreen<WebHost, WebLeaf, View.Content<never>>(h, ui, {
			...accessProblem(screen),
			header: Header(h, {toolbar: screen.toolbar})
		})
	}
	if (screen.home.shown) return AuthHome(h, screen)
	// A member's whole screen: their own browser sessions.
	if (screen.kind === 'sessions') {
		return ListDetail<never, never>(h, {
			header: cells => Header(h, {cells, toolbar: screen.toolbar}),
			list: {
				rows: () => PersonContent(h, screen, screen.detail),
				state: {state: 'ready'},
				title: 'Auth',
				toolbar: screen.toolbar,
				...Option.match(screen.detail.person, {
					onNone: () => ({}),
					onSome: person => ({
						top: ui.headline(h, {lead: Cover(h, person.mark, 56), line: person.item.line, title: person.item.title})
					})
				})
			},
			selection: screen.selection,
			sheet: EndingSheet(h, screen)
		})
	}
	// An admin's is the people beside the person.
	return ListDetail<never, never>(h, {
		defaultId: Option.getOrUndefined(screen.id),
		detail: pipe(
			screen.detail,
			Option.map(found => ({
				content: PersonContent(h, screen, found),
				heading: PersonHeading(h, found.person),
				state: {state: 'ready'} as const,
				toolbar: {actions: screen.detailToolbar, choose: screen.toolbar.choose}
			})),
			Option.getOrUndefined
		),
		header: cells => Header(h, {cells, toolbar: screen.toolbar}),
		list: {
			rows: () => PeopleRows(h, screen),
			state: screen.loading ? ({state: 'loading'} as const) : ({state: 'ready'} as const),
			title: 'Auth',
			toolbar: screen.toolbar
		},
		selection: screen.selection,
		sheet: Option.match(DenySheet(h, screen), {onNone: () => EndingSheet(h, screen), onSome: Function.identity})
	})
}
