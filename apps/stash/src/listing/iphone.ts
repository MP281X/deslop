import {Array, Boolean, Function, Match, Option, Predicate, pipe} from 'effect'

import {destructiveConfirmation} from '@deslop/components/components'
import type {ToolbarAction} from '@deslop/components/model'
import {overlay, updateBar} from '@deslop/components/native'
import {DetailScroll} from '@deslop/components/native/detail-scroll'
import {neutralTint, systemRow} from '@deslop/components/native/expo-ui'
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

import {handoff, readingProgress, readingState} from '#media/iphone.ts'
import {ComposeSheet, NoteReader, NoteReport, components, system} from '#notes/iphone.ts'
import type {PhoneHost} from '#notes/iphone.ts'
import {tagMenu} from '#tags/iphone.ts'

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
			const sheet = Option.match(Option.fromUndefinedOr(screen.deletion), {
				onNone: () => ComposeSheet(h, screen),
				onSome: request =>
					destructiveConfirmation(h, ui, {
						action: 'Delete',
						confirm: screen.confirmDelete,
						dismiss: screen.dismissDelete,
						label: `Delete ${request.name}?`,
						open: true,
						pending: screen.pending,
						pendingLabel: 'Deleting…'
					})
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
			const pane = NativeField(h, {
				key: 'search-field',
				view: field => {
					const prompt = 'Search saved words'
					const selection = Array.fromOption(Option.fromUndefinedOr(screen.selection.id))
					const rows = [
						list.state === 'loading' &&
							(screen.searching || !screen.hideInitialPlaceholder) &&
							system.Progress<never>(),
						list.state === 'failed' && unavailable(system, list.text, 'Retry', list.retry),
						// The notes on screen are an earlier copy: a line in the list with the way to refresh, not a screen of its own.
						list.state === 'stale' &&
							system
								.Stack<never>()
								.prop('spacing', 8)
								.children(
									system.Image<never>().prop('systemName', 'exclamationmark.triangle').prop('modifiers', [SECONDARY]),
									system
										.Text<never>()
										.prop('text', list.text)
										.prop('modifiers', [{$type: 'font', textStyle: 'footnote'}, SECONDARY]),
									system.Spacer<never>(),
									list.retry(
										system
											.Button<never>()
											.prop('label', 'Retry')
											.prop('modifiers', [{$type: 'buttonStyle', style: 'borderless'}, neutralTint]),
										'buttonPress'
									)
								),
						// What the screen is doing for the person while Paste reads and sends.
						screen.progress !== undefined &&
							!screen.composing &&
							system
								.Stack<never>()
								.prop('spacing', 8)
								.children(
									system.Progress<never>(),
									system
										.Text<never>()
										.prop('text', screen.progress)
										.prop('modifiers', [{$type: 'font', textStyle: 'footnote'}, SECONDARY])
								),
						screen.queueEmpty && unavailable(system, 'Nothing saved yet', 'Paste', screen.paste)
					]
					const detail = pipe(
						Match.value(read),
						Match.when({state: 'loading'}, () => showNoteProgress && readingProgress(system)),
						Match.when({state: 'failed'}, failed =>
							readingState(system, 'doc.badge.exclamationmark', failed.text, failed.retry)
						),
						Match.orElse(() =>
							Option.match(Option.fromUndefinedOr(screen.detail), {
								onNone: () => readingState(system, 'doc.text', 'Select a note'),
								onSome: note =>
									system
										.Column<never>()
										.prop('alignment', 'leading')
										.prop('modifiers', [{$type: 'textSelection', value: true}, ...handoff(screen)])
										.children(NoteReader(h, screen, memory, note, showNoteProgress))
							})
						)
					)
					return h.view.style({flex: 1}).children(
						noteSplit(
							h,
							system,
							screen.selection,
							(openDirectory: boolean) => {
								const notes = pulledList(h, system, {
									children: [
										...rows,
										screen.queueNotice === 'no-match' &&
											unavailable(system, 'No notes match', 'Clear filter', screen.clearFilters),
										noteRows
									],
									key: 'directory',
									modifiers: [
										...field.modifiers('Stash', prompt, openDirectory),
										...Boolean.match(openDirectory, {
											onFalse: Array.empty,
											onTrue: () => [{$type: 'tint', tint: {color: palette.secondary, type: 'color'}}]
										})
									],
									press: screen.pull,
									pulling: screen.pulling,
									search: {field, input: screen.searchInput, value: screen.searchText},
									selection: Boolean.match(openDirectory, {
										onFalse: () => selection,
										onTrue: () => Array.fromNullishOr(screen.selection.id ?? screen.detail?.id)
									})
								})
								return system.Column<never>().prop('spacing', 0).children(notes, tagMenu(screen))
							},
							detail,
							{
								accent: systemColor(scheme, 3),
								detail: Boolean.match(screen.detail !== undefined && read === undefined, {
									onFalse: Function.constUndefined,
									onTrue: () => ({actions: screen.detailActions, choose: screen.choose})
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
									icon: {id: 'all-notes', label: 'All notes', source: artwork.stash},
									selected: pipe(
										screen.sources,
										Array.findFirstIndex(source => source.checked),
										Option.getOrElse(Function.constant(-1))
									),
									stops: Array.map(screen.sources, source => {
										if (Predicate.hasProperty(source, 'logo')) return {glyph: artwork[source.logo], label: source.label}
										return {glyph: SYMBOLS[source.id], label: source.label}
									})
								}
							}
						)
					)
				}
			})
			return h.view
				.style(nativeStyles(scheme).frame)
				.children(
					pane,
					accountNotice(h, ui, screen.accountSignOut.problem),
					updateBar(h, system),
					overlay(h, system, sheet, systemColor(scheme, 3)),
					NoteReport(screen)
				)
		}
	})
}
