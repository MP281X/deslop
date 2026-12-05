import {Array, Boolean, Function, Option, Predicate, pipe} from 'effect'

import {destructiveConfirmation} from '@deslop/components/components'
import {paneChildren} from '@deslop/components/model'
import type {SheetOptions, ToolbarAction} from '@deslop/components/model'
import {updateBar} from '@deslop/components/native'
import {DetailScroll} from '@deslop/components/native/detail-scroll'
import {hosted, systemConfirmation, systemRow} from '@deslop/components/native/expo-ui'
import {noteSplit, unavailable} from '@deslop/components/native/navigation'
import {recycled} from '@deslop/components/native/recycled'
import {pulledList} from '@deslop/components/native/refresh'
import {NativeField} from '@deslop/components/native/search-binding'
import {nativeStyles} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {accountNotice, problemScreen, shellProblem} from '@deslop/components/shell'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {systemColor} from '@deslop/components/system-colors'

import type {StashScreen} from '#app'

import {artwork} from './artwork.gen.ts'
import {directoryItem, listRead, noteRead} from './screen.ts'

import {handoff, readingSkeleton, readingState} from '#media/iphone.ts'
import {ComposeSheet, NoteReader, NoteReport, components, documentView, system} from '#notes/iphone.ts'
import type {PhoneHost, PhoneLeaf} from '#notes/iphone.ts'
import {tagMenu, tagPills} from '#tags/iphone.ts'

const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}
// The slider's glyph for the sources that have no logo.
const SYMBOLS = {'source-all': 'square.stack.fill', 'source-web': 'globe'}

// The page: the problem the shell or an outage puts in its place, else the notes beside the open one, with the rail.
export function StashPhone(h: PhoneHost, screen: StashScreen, scheme: Scheme) {
	return DetailScroll(h, {
		key: 'reading-place',
		view: memory => {
			const ui = components(scheme)
			const palette = palettes[scheme]
			const problem = shellProblem(h, ui, screen)
			if (problem !== undefined) return problem
			if (screen.failed) {
				return problemScreen(h, ui, {retry: screen.retry, text: 'Couldn’t connect to Stash'})
			}
			const showNoteProgress = !screen.hideInitialPlaceholder || screen.interactiveNote
			const read = noteRead(screen)
			const list = listRead(screen)
			const sheet: SheetOptions<PhoneLeaf> = Option.match(Option.fromUndefinedOr(screen.deletion), {
				onNone: () => {
					const compose = ComposeSheet(h, screen)
					return {
						...compose,
						body: Option.match(Option.fromUndefinedOr(screen.saveProblem), {
							onNone: () => [compose.body],
							onSome: report => [
								compose.body,
								ui.paragraph(h, report, true),
								ui.button(h, {label: 'Dismiss', press: screen.dismissSaveProblem})
							]
						}),
						dismiss: screen.dismiss,
						label: 'New note',
						open: screen.composing,
						pending: screen.pending
					}
				},
				onSome: request =>
					destructiveConfirmation(h, ui, {
						action: 'Delete',
						confirm: screen.confirmDelete,
						dismiss: screen.dismissDelete,
						label: `Delete ${request.name}?`,
						pending: screen.pending,
						pendingLabel: 'Deleting…'
					})
			})
			const editor = Boolean.match(sheet.open && sheet.confirmation === undefined, {
				onFalse: Function.constUndefined,
				onTrue: () => sheet
			})
			// The notes by day, each a source's logo on the neutral tile and the note's title.
			const noteRows = recycled(
				h,
				system,
				Array.flatMap(screen.list.dates, day => [
					{heading: day.title, id: day.key},
					...Array.map(day.rows, entry => ({...entry, id: entry.item.id}))
				]),
				row => row.id,
				row => {
					if (Predicate.hasProperty(row, 'heading')) {
						return system
							.Text<never>()
							.prop('text', row.heading)
							.prop('modifiers', [
								{$type: 'accessibilityAddTraits', traits: ['isHeader']},
								{$type: 'font', size: 13, weight: 'semibold'},
								SECONDARY,
								{$type: 'listRowSeparator', visibility: 'hidden'}
							])
					}
					return systemRow(
						h,
						system,
						system
							.Stack<never>()
							.prop('spacing', 12)
							.prop('modifiers', [{$type: 'listRowSeparator', visibility: 'hidden'}])
							.children(
								LogoTile<never>(system, {
									pale: row.kind === 'x',
									scheme,
									symbol: row.symbol,
									tint: palette.secondary,
									...Option.match(Option.fromUndefinedOr(row.logo), {
										onNone: Function.constant({}),
										onSome: source => ({source})
									})
								}),
								system
									.Text<never>()
									.prop('text', row.item.title)
									.prop('modifiers', [
										{$type: 'font', size: 15},
										{$type: 'lineLimit', limit: 2},
										{$type: 'frame', alignment: 'leading', maxWidth: 10_000}
									])
							),
						directoryItem(screen, row, screen.selection.id ?? screen.detail?.id),
						true,
						undefined,
						undefined,
						row.item.title
					)
				},
				window => window.prop('estimatedItemSize', 52)
			)
			const noMatch = readingState(system, 'tray', 'No notes match', screen.clearFilters, 'Clear filter')
			const pane = NativeField(h, {
				key: 'search-field',
				view: field => {
					const prompt = 'Search saved words'
					const selection = Array.fromOption(Option.fromUndefinedOr(screen.selection.id))
					const rows = [
						list.state === 'loading' &&
							(screen.searching || !screen.hideInitialPlaceholder) &&
							system.Progress<never>(),
						(list.state === 'stale' || list.state === 'failed') && unavailable(system, list.text, 'Retry', list.retry),
						screen.queueEmpty &&
							hosted(
								h,
								system,
								h.view.children(
									paneChildren(ui.empty(h, {line: 'Tap to paste a link', mark: artwork.stash, press: screen.paste}))
								)
							)
					]
					const detail = Boolean.match(editor !== undefined, {
						onFalse: () => {
							if (read?.state === 'loading') return showNoteProgress && readingSkeleton(system, palette.control)
							if (read?.state === 'failed') {
								return readingState(system, 'doc.badge.exclamationmark', read.text, read.retry)
							}
							if (screen.detail === undefined) return readingState(system, 'doc.text', 'Select a note')
							return documentView
								.column()
								.prop('modifiers', [{$type: 'textSelection', value: true}, ...handoff(screen)])
								.children(NoteReader(h, screen, memory, screen.detail, showNoteProgress))
						},
						onTrue: () =>
							system
								.Column<never>()
								.prop('alignment', 'leading')
								.prop('modifiers', [
									{$type: 'padding', all: 16},
									{$type: 'frame', alignment: 'topLeading', maxHeight: 10_000, maxWidth: 10_000}
								])
								.children(paneChildren(editor?.body))
					})
					return h.view.style({flex: 1}).children(
						noteSplit(
							h,
							system,
							screen.selection,
							(openDirectory: boolean) => {
								if (!openDirectory) {
									return pulledList(h, system, {
										children: [
											tagPills(scheme, screen),
											...rows,
											screen.queueNotice === 'no-match' &&
												unavailable(system, 'No notes match', 'Clear filter', screen.clearFilters),
											noteRows
										],
										key: 'directory',
										modifiers: field.modifiers('Stash', prompt),
										press: screen.pull,
										pulling: screen.pulling,
										search: {field, input: screen.searchInput, value: screen.searchText},
										selection
									})
								}
								return screen
									.searchInput(
										system
											.Column<never>()
											.prop('spacing', 0)
											.prop('modifiers', field.modifiers('Stash', prompt, true, screen.searchText)),
										'searchInput'
									)
									.children(
										Boolean.match(screen.queueNotice === 'no-match', {
											onFalse: () =>
												pulledList(h, system, {
													children: [...rows, noteRows],
													key: 'directory',
													modifiers: [
														{$type: 'listStyle', style: 'plain'},
														{$type: 'tint', tint: {color: palette.secondary, type: 'color'}}
													],
													press: screen.pull,
													pulling: screen.pulling,
													selection: Array.fromNullishOr(screen.selection.id ?? screen.detail?.id)
												}),
											onTrue: () => noMatch
										}),
										tagMenu(screen)
									)
							},
							detail,
							{
								accent: systemColor(scheme, 3),
								detail:
									editor?.toolbar ??
									Boolean.match(screen.detail !== undefined && read === undefined, {
										onFalse: Function.constUndefined,
										onTrue: () => ({actions: screen.detailActions, choose: screen.choose})
									}),
								detailTitle:
									editor?.label ??
									Boolean.match(screen.detail !== undefined && !screen.detail.denied, {
										onFalse: Function.constUndefined,
										onTrue: () => screen.detail?.title
									}),
								duoArtwork: artwork.stash,
								list: {
									actions: Array.map(screen.queueActions, action => {
										if (action.id !== 'queue-options') return action
										return {...action, label: 'More', symbol: 'ellipsis'} satisfies ToolbarAction
									}),
									choose: screen.choose
								},
								// The Stash icon opens every note, the glyph slider narrows them to a source.
								rail: {
									// The rail reports the label of the stop picked; the source's id is what the screen chooses by.
									choose: (element, event, identify) =>
										screen.choose(element, event, payload => {
											const stop = identify(payload)
											return pipe(
												screen.sources,
												Array.findFirst(source => source.label === stop),
												Option.match({onNone: Function.constant(stop), onSome: source => source.id})
											)
										}),
									glyphs: Array.map(screen.sources, source => {
										if (Predicate.hasProperty(source, 'logo')) return artwork[source.logo]
										return SYMBOLS[source.id]
									}),
									icon: {id: 'all-notes', label: 'All notes', source: artwork.stash},
									selected: pipe(
										screen.sources,
										Array.findFirstIndex(source => source.checked),
										Option.getOrElse(Function.constant(-1))
									),
									stops: Array.map(screen.sources, source => source.label)
								},
								showDetail: editor !== undefined
							}
						),
						systemConfirmation(system, sheet)
					)
				}
			})
			return h.view
				.style(nativeStyles(scheme).frame)
				.children(
					pane,
					accountNotice(h, ui, screen.accountSignOut.problem),
					updateBar(h, system),
					NoteReport(h, screen, ui, palette.surface)
				)
		}
	})
}
