import {Array, Boolean, Function, Number, Option, Predicate, pipe} from 'effect'

import type {View} from 'effect/ui'

import {destructiveConfirmation, sectionRows} from '@deslop/components/components'
import type {PaletteAction, PaneRead, ToolbarAction} from '@deslop/components/model'
import {accountNotice, problemScreen, shellProblem} from '@deslop/components/shell'
import {colors} from '@deslop/components/styles'
import {ListDetail} from '@deslop/components/web'
import {HardHeader} from '@deslop/components/web/header'
import {LogoTile} from '@deslop/components/web/tile'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import {artwork} from './artwork.gen.ts'
import {directoryItem, listRead, noteCommands, noteRead} from './screen.ts'

import {ComposeSheet, NoteReader, NoteReport, components} from '#notes/web.ts'
import type {WebHost, WebLeaf} from '#notes/web.ts'

// The logo opens every note.
function StashMark(h: WebHost, screen: StashScreen) {
	return screen
		.choose(h.button.attr('type', 'button'), 'click', Function.constant('all-notes'))
		.attr('aria-label', 'All notes')
		.children(h.img.attrs({alt: '', src: artwork.stash}), h.span.children('Stash'))
}

// The page: the problem the shell or an outage puts in its place under the same hard header, else the notes beside the open one.
export function StashPage(h: WebHost, screen: StashScreen) {
	const header = HardHeader(h, {figures: [], leading: StashMark(h, screen)})
	const problem = shellProblem(h, components, screen, header)
	if (problem !== undefined) return problem
	if (screen.failed) {
		return problemScreen(h, components, {header, retry: screen.retry, text: 'Couldn’t connect to Stash'})
	}
	const entries = Boolean.match(screen.queueEmpty || screen.queueNotice === 'no-match', {
		onFalse: () => Array.flatMap(screen.list.dates, day => day.rows),
		onTrue: Function.constUndefined
	})
	const read = noteRead(screen)
	const opened = screen.detail !== undefined && read === undefined && !screen.composing
	// The note's original link is a link in the header, so it opens in a new tab and can be copied; the rest are commands.
	const noteActions = Array.map(screen.detailActions, action => {
		if (action.menu === undefined) return action
		return {...action, menu: Array.filter(action.menu, item => item.id !== 'open-link')}
	})
	const sheet = Option.match(Option.fromUndefinedOr(screen.deletion), {
		onNone: () => {
			const compose = ComposeSheet(h, screen)
			return {
				...compose,
				body: Option.match(Option.fromUndefinedOr(screen.saveProblem), {
					onNone: () => [compose.body],
					onSome: report => [
						compose.body,
						components.paragraph(h, report, true),
						components.button(h, {label: 'Dismiss', press: screen.dismissSaveProblem})
					]
				}),
				dismiss: screen.dismiss,
				label: 'New note',
				open: screen.composing,
				pending: screen.pending
			}
		},
		onSome: request =>
			destructiveConfirmation<WebHost, WebLeaf>(h, components, {
				action: 'Delete',
				confirm: screen.confirmDelete,
				dismiss: screen.dismissDelete,
				label: `Delete ${request.name}?`,
				open: true,
				pending: screen.pending,
				pendingLabel: 'Deleting…'
			})
	})
	const paste = Array.findFirst(screen.queueActions, action => action.id === 'paste')
	// The sources the header has no glyph for, and compose with Paste in its menu.
	const actions = [
		...pipe(
			screen.queueActions,
			Array.filter(action => action.id === 'queue-options'),
			Array.map(action => ({...action, palette: false}))
		),
		...pipe(
			screen.queueActions,
			Array.findFirst(action => action.id === 'compose'),
			Option.map(action => ({
				...action,
				menu: [
					{...action, palette: true},
					...Option.toArray(Option.map(paste, item => ({...item, palette: screen.clipboardReady})))
				]
			})),
			Option.toArray
		)
	] satisfies readonly ToolbarAction[]
	return h.div.class('design-stash-workspace').children(
		ListDetail<never, never>(h, {
			backInWorkspaceBar: 'compact',
			defaultId: screen.detail?.id,
			detail: Option.match(Option.fromUndefinedOr(read), {
				onNone: () =>
					Option.getOrUndefined(
						Option.map(Option.fromUndefinedOr(screen.detail), note => ({
							commands: noteCommands(screen),
							content: NoteReader(h, screen, note),
							state: {state: 'ready'} satisfies PaneRead
						}))
					),
				onSome: state => ({state})
			}),
			header: cells =>
				HardHeader(h, {
					figures: [
						{
							label: 'Notes',
							value: Boolean.match(listRead(screen).state === 'ready', {
								onFalse: Function.constant('—'),
								onTrue: () => `${Number.sumAll(Array.map(screen.list.dates, day => day.rows.length))}`
							})
						}
					],
					filters: screen.filter(h.select.attr('aria-label', 'Tags'), 'change').children(
						h.option
							.attrs({
								selected: Boolean.match(screen.tag === undefined, {
									onFalse: Function.constUndefined,
									onTrue: Function.constant('')
								}),
								value: ''
							})
							.children('Tags'),
						Array.map(screen.tags, entry =>
							h.option
								.key(entry.tag)
								.attrs({
									selected: Boolean.match(screen.tag === entry.tag, {
										onFalse: Function.constUndefined,
										onTrue: Function.constant('')
									}),
									value: entry.tag
								})
								.children(entry.tag)
						)
					),
					// The logo opens every note, the glyphs narrow them to a source.
					leading: StashMark(h, screen),
					links: Boolean.match(opened, {
						onFalse: Array.empty,
						onTrue: () =>
							Array.map(Option.toArray(Option.fromUndefinedOr(screen.detail?.link)), href => ({
								href,
								label: 'Open link',
								symbol: 'link' as const
							}))
					}),
					range: {
						choose: screen.choose,
						items: Array.map(screen.sources, source => {
							if (Predicate.hasProperty(source, 'logo')) {
								return {checked: source.checked, id: source.id, label: source.label, source: artwork[source.logo]}
							}
							if (source.id === 'source-all') {
								return {checked: source.checked, id: source.id, label: source.label, symbol: 'square.stack'} as const
							}
							return {checked: source.checked, id: source.id, label: source.label, symbol: 'link'} as const
						}),
						label: 'Source'
					},
					search: cells.search,
					toggle: cells.toggle,
					// The open note's actions are cells of the header too.
					toolbar: {
						actions: [
							...(cells.toolbar?.actions ?? []),
							...Boolean.match(opened, {onFalse: Array.empty, onTrue: () => noteActions})
						],
						choose: screen.choose
					}
				}),
			list: {
				commands: Array.map(
					entries ?? [],
					entry =>
						({
							id: `note:${entry.item.id}`,
							label: entry.item.title,
							press: (element, event) => screen.selection.select(element, event, entry.item.id)
						}) satisfies PaletteAction
				),
				empty: Boolean.match(screen.queueNotice === 'no-match', {
					onFalse: () => components.empty(h, {line: 'Tap to paste a link', mark: artwork.stash, press: screen.paste}),
					onTrue: () =>
						h.div
							.class('design-directory-empty')
							.children(
								h.p.attr('role', 'status').children('No notes match'),
								components.button(h, {label: 'Clear filter', press: screen.clearFilters})
							)
				}),
				leading: components.image(h, {pixel: true, size: 22, source: artwork.stash}),
				// The notes by day, each with its source's logo on a tile.
				rows: Boolean.match(entries === undefined, {
					onFalse: () => (activeId?: string) =>
						Array.flatMap(screen.list.dates, day =>
							sectionRows<WebHost, WebLeaf, View.Content<never>>(
								h,
								components,
								day.key,
								day.title,
								Array.map(day.rows, entry =>
									components.row(h, {
										...directoryItem(screen, entry, activeId),
										cover: LogoTile(h, {
											pale: entry.kind === 'x',
											symbol: entry.symbol,
											tint: colors.secondary,
											...Option.match(Option.fromUndefinedOr(entry.logo), {
												onNone: Function.constant({}),
												onSome: source => ({source})
											})
										}),
										href: StashRoute.Home.href({search: {kind: screen.kind, note: entry.item.id, pane: 'detail'}}),
										select: screen.selection.select
									})
								)
							)
						),
					onTrue: Function.constUndefined
				}),
				state: listRead(screen),
				title: 'Stash',
				// The header's cells: the sources it has no glyph for, and compose with Paste in its menu.
				toolbar: {actions, choose: screen.choose}
			},
			listActionIcons: true,
			search: {
				clear: screen.clearSearch,
				input: screen.searchInput,
				label: 'Search saved words',
				value: screen.searchText
			},
			selection: screen.selection,
			sheet,
			stale: screen.savedQueue || screen.stale || screen.detail?.retry === SAVED_VIEW
		}),
		accountNotice(h, components, screen.accountSignOut.problem),
		screen.report !== undefined && NoteReport(h, screen)
	)
}
