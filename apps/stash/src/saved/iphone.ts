import {Array, Function, Option, Struct, pipe} from 'effect'

import {noneFor, noneYetOf} from '@deslop/components/format'
import {text} from '@deslop/components/native/grouped'
import {Modifier} from '@deslop/components/native/modifiers'
import {verdictRow} from '@deslop/components/native/pane'
import {rowList} from '@deslop/components/native/rows'
import type {ColumnLayout} from '@deslop/components/native/split'
import {listMessage, searching} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead, paneProblem, shownItem} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {APP_TINTS, iphonePalettes} from '@deslop/components/tokens'

import type {StashScreen} from '#app'

import {noteRowId} from './screen.ts'

import {SEARCHING, SECTIONS} from '#home/shared.ts'
import type {TagName} from '#notes/contract.ts'
import {noteListRow, unsentRow} from '#notes/iphone.ts'
import {ALL, NOTES, TAGS, filterBy} from '#notes/screen.ts'

// How far past the groups' edge the tag rail reaches, the inset groups' margin, so its tags run to the column's edge.
const RAIL_BLEED = 20

// One tag of the rail: a glass capsule, the one shown filled with Stash's tint. A tap narrows the notes to it, or with none shows them all.
function railChip(
	screen: StashScreen,
	theme: Theme,
	choice: {
		readonly chosen: boolean
		readonly label: string
		readonly spoken: string
		readonly tag: Option.Option<TagName>
	}
) {
	return screen.filter(
		system
			.Button<never>()
			.key(Option.match(choice.tag, {onNone: Function.constant('all'), onSome: tag => `tag:${tag}`}))
			.prop('modifiers', [
				Modifier.cases.buttonStyle.make({style: choice.chosen ? 'glassProminent' : 'glass'}),
				...(choice.chosen ? [Modifier.cases.tint.make({tint: APP_TINTS.stash[theme.scheme]})] : []),
				Modifier.cases.accessibilityLabel.make({label: choice.spoken}),
				Modifier.cases.accessibilityAddTraits.make({traits: choice.chosen ? ['isSelected'] : []})
			])
			.children(
				text(choice.label, [
					Modifier.cases.font.make({textStyle: Option.some('subheadline'), weight: Option.some('medium')}),
					Modifier.cases.foregroundStyle.make({
						style: choice.chosen ? iphonePalettes[theme.scheme].canvas : iphonePalettes[theme.scheme].ink
					}),
					Modifier.cases.lineLimit.make({limit: 1})
				])
			),
		'buttonPress',
		choice.tag
	)
}

// The tags over the notes, the most used first, on one line that scrolls sideways under the thumb: `All`, then each a tap from narrowing the notes to it. It stands on the canvas, never a row, so no group's rounded corner clips it: it reaches past the groups' edges to the column's, its tags running off the edge as they scroll, its first tag on the title's edge.
function tagRail(screen: StashScreen, theme: Theme) {
	const rail = screen.home.rail
	if (Array.isReadonlyArrayEmpty(rail.tags)) return []
	return [
		{
			bare: true,
			content: system
				.Scroll<never>()
				.key('rail')
				.prop('axes', 'horizontal')
				.prop('showsIndicators', false)
				.prop('modifiers', [
					// Past the group margin on each side.
					Modifier.cases.padding.make({
						bottom: Option.some(8),
						leading: Option.some(-RAIL_BLEED),
						trailing: Option.some(-RAIL_BLEED)
					})
				])
				.children(
					system
						.Stack<never>()
						.prop('spacing', 8)
						.prop('modifiers', [
							Modifier.cases.padding.make({leading: Option.some(RAIL_BLEED), trailing: Option.some(RAIL_BLEED)})
						])
						.children(
							railChip(screen, theme, {
								chosen: Option.isNone(rail.chosen),
								label: ALL,
								spoken: ALL,
								tag: Option.none()
							}),
							...Array.map(rail.tags, choice =>
								railChip(screen, theme, {
									chosen: Option.contains(rail.chosen, choice.tag),
									label: `#${choice.tag}`,
									spoken: filterBy(choice.tag),
									tag: Option.some(choice.tag)
								})
							)
						)
				),
			id: 'rail'
		}
	]
}

// The home's list, folded or beside the open note, on the system's grouped surfaces: the tag rail, what needs a look only while something does, then the shares still on their way and every note newest first; a search of words lists what it found below it. Beside the detail, the note it shows is selected before any tap.
export function saved(screen: StashScreen, theme: Theme, layout: ColumnLayout) {
	const home = screen.home
	const look = [
		...Array.map(home.look.notes, note => noteListRow(screen, note, {look: true})),
		...Array.map(home.look.shares, unsentRow)
	]
	return rowList<never>({
		accent: APP_TINTS.stash[theme.scheme],
		choose: screen.rowChoice,
		key: 'home',
		lost: screen.lostPicture,
		open: screen.chosen,
		sections: [
			...tagRail(screen, theme),
			...(home.verdict.ok
				? []
				: [
						{
							content: verdictRow<never>(system, theme, {
								expanded: home.lookOpen,
								toggle: el => screen.toggleLook(el, 'buttonPress'),
								verdict: home.verdict
							}),
							id: 'verdict',
							rows: Array.filter(look, () => home.lookOpen)
						}
					]),
			...Option.match(home.results, {
				onNone: () => [
					// None yet only when Stash holds nothing at all: notes that all need a look sit under the verdict.
					Array.isReadonlyArrayEmpty(home.notes) && Array.isReadonlyArrayEmpty(home.sending)
						? {
								content: listMessage<never>(system, {
									cause: 'Share a link or photo to Stash from any app.',
									symbol: SECTIONS[0].symbol,
									title: noneYetOf('notes')
								}),
								id: 'none'
							}
						: {
								id: 'notes',
								rows: [
									...Array.map(home.sending, unsentRow),
									...Array.map(home.rows, note => noteListRow(screen, note))
								]
							}
				],
				// The tags the word being typed names, each a tap from filtering by it, then the notes it finds.
				onSome: results => [
					{
						id: 'tags',
						rows: Array.map(results.tags, tag => ({
							found: pipe(
								screen.matchText(`#${tag}`),
								Array.filter(Struct.get('match')),
								Array.map(Struct.get('text'))
							),
							id: `tag:${tag}`,
							label: filterBy(tag),
							title: `#${tag}`
						})),
						title: TAGS
					},
					{id: 'found', rows: Array.map(results.rows, note => noteListRow(screen, note)), title: NOTES},
					...Option.match(paneProblem(results.read), {
						onNone: () => {
							if (!Array.isReadonlyArrayEmpty(results.rows)) return []
							if (PaneRead.is('Loading')(results.read)) {
								return [{content: searching<never>(system, theme, SEARCHING), id: 'searching'}]
							}
							if (Array.isReadonlyArrayNonEmpty(results.tags)) return []
							return [
								{
									content: listMessage<never>(system, {
										symbol: STATE_SYMBOLS.search,
										title: noneFor('notes', screen.searchText)
									}),
									id: 'none'
								}
							]
						},
						onSome: problem => [
							{
								content: listMessage<never>(system, {
									cause: problem.cause,
									symbol: STATE_SYMBOLS.failed,
									title: problem.title
								}),
								id: 'failed'
							}
						]
					})
				]
			})
		],
		selected: Option.getOrUndefined(
			shownItem({
				beside: layout.beside,
				chosen: screen.selection.id,
				opensOn: Option.map(screen.article, shown => noteRowId(shown.note.id))
			})
		),
		theme,
		wants: screen.wantPictures
	})
}
