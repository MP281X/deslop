import {Array, Boolean, Function, Number, Option, Predicate} from 'effect'

import type {View} from 'effect/ui'

import {destructiveConfirmation, sectionRows} from '@deslop/components/components'
import type {PaletteAction, PaneRead} from '@deslop/components/model'
import {accountNotice, problemScreen, shellProblem} from '@deslop/components/shell'
import {colors} from '@deslop/components/styles'
import {ListDetail} from '@deslop/components/web'
import {ArticleActions} from '@deslop/components/web/components'
import {HardFrame, HardHeader, HardRange} from '@deslop/components/web/header'
import {LogoTile} from '@deslop/components/web/tile'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'

import type {StashScreen} from '#app'

import {artwork} from './artwork.gen.ts'
import {directoryItem, listRead, noteCommands, noteRead} from './screen.ts'

import {ComposeSheet, NoteReader, NoteReport, components} from '#notes/web.ts'
import type {WebHost, WebLeaf} from '#notes/web.ts'

// The page: the problem the shell or an outage puts in its place, else the notes beside the open one under the hard header.
export function StashPage(h: WebHost, screen: StashScreen) {
	const problem = shellProblem(h, components, screen)
	if (problem !== undefined) return problem
	if (screen.failed) return problemScreen(h, components, {retry: screen.retry, text: 'Couldn’t connect to Stash'})
	const entries = Boolean.match(screen.queueEmpty || screen.queueNotice === 'no-match', {
		onFalse: () => Array.flatMap(screen.list.dates, day => day.rows),
		onTrue: Function.constUndefined
	})
	const read = noteRead(screen)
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
				pending: screen.pending,
				pendingLabel: 'Deleting…'
			})
	})
	return HardFrame(
		h,
		// The logo opens every note, the glyphs narrow them to a source.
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
			leading: screen
				.choose(h.button.attr('type', 'button'), 'click', Function.constant('all-notes'))
				.attr('aria-label', 'All notes')
				.children(h.img.attrs({alt: '', src: artwork.stash}), h.span.children('Stash')),
			trailing: HardRange(
				h,
				'Source',
				Array.map(screen.sources, source => {
					if (Predicate.hasProperty(source, 'logo')) {
						return {checked: source.checked, id: source.id, label: source.label, source: artwork[source.logo]}
					}
					if (source.id === 'source-all') {
						return {checked: source.checked, id: source.id, label: source.label, symbol: 'square.stack'} as const
					}
					return {checked: source.checked, id: source.id, label: source.label, symbol: 'link'} as const
				}),
				screen.choose
			)
		}),
		h.div.class('design-stash-workspace').children(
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
				detailFooter: Boolean.match(screen.composing || screen.detail === undefined || screen.detail.denied, {
					onFalse: () => ArticleActions(h, screen.detailActions, screen.choose),
					onTrue: Function.constUndefined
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
											select: screen.selection.select
										})
									)
								)
							),
						onTrue: Function.constUndefined
					}),
					state: listRead(screen),
					title: 'Stash',
					// Paste and compose, and the menu of the sources the header has no glyph for.
					toolbar: {
						actions: Array.flatMap(screen.queueActions, action => {
							if (action.id !== 'queue-options') {
								if (screen.composing) return []
								return [
									{...action, palette: action.id === 'compose' || (action.id === 'paste' && screen.clipboardReady)}
								]
							}
							return [{...action, palette: false}]
						}),
						choose: screen.choose
					}
				},
				listActionIcons: true,
				listFooter: h.div.class('design-directory-foot').children(
					h.div.class('design-directory-filters').children(
						screen.filter(h.select.attr('aria-label', 'Tags'), 'change').children(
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
						)
					)
				),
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
	)
}
