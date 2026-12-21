import {Array, Function, Option, Predicate} from 'effect'

import {couldNotLoad, noneFor, noneYetOf} from '@deslop/components/format'
import {text} from '@deslop/components/native/grouped'
import {Modifier} from '@deslop/components/native/modifiers'
import {linkRow, list, section, verdictRow} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {listMessage, searching} from '@deslop/components/native/states'
import {NO_SEPARATOR, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {shownItem} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {APP_TINTS, iphonePalettes} from '@deslop/components/tokens'

import type {StashScreen} from '#app'

import {noteRowId} from './screen.ts'

import {SEARCHING, SECTIONS} from '#home/shared.ts'
import type {TagName} from '#notes/contract.ts'
import {noteListRow, unsentRow} from '#notes/iphone.ts'
import {ALL, NOTES, TAGS, filterBy} from '#notes/screen.ts'

// The inset a grouped list gives each row inside its group, which the rail scrolls through.
const RAIL_INSET = 20

type Results = Option.Option.Value<StashScreen['home']['results']>

// What a search found: the tags the word being typed names, each a tap from filtering by it, then the notes it finds.
function searched(screen: StashScreen, theme: Theme, results: Results) {
	return [
		Array.isReadonlyArrayNonEmpty(results.tags) &&
			section<never>(
				system,
				'tags',
				TAGS,
				Array.map(results.tags, tag =>
					linkRow<never>(
						system,
						theme,
						{id: `tag:${tag}`, label: filterBy(tag), match: screen.matchText, name: `#${tag}`, opens: 'inside'},
						el => screen.applyTag(el, 'buttonPress', tag)
					)
				)
			),
		Array.isReadonlyArrayNonEmpty(results.rows) &&
			section<never>(
				system,
				'found',
				NOTES,
				Array.map(results.rows, note => noteListRow(screen, theme, note))
			),
		Predicate.isTagged(results.read, 'Loading') &&
			Array.isReadonlyArrayEmpty(results.rows) &&
			searching<never>(system, theme, SEARCHING),
		Predicate.isTagged(results.read, 'Failed') &&
			listMessage<never>(system, {
				cause: results.read.cause,
				symbol: STATE_SYMBOLS.failed,
				title: couldNotLoad(results.read.noun)
			}),
		Array.isReadonlyArrayEmpty(results.rows) &&
			Array.isReadonlyArrayEmpty(results.tags) &&
			Predicate.isTagged(results.read, 'Ready') &&
			listMessage<never>(system, {symbol: STATE_SYMBOLS.search, title: noneFor('notes', screen.searchText)})
	]
}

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

// The tags over the notes, the most used first, on one line that scrolls sideways under the thumb: `All`, then each a tap from narrowing the notes to it. It stands on the canvas, not in a group, so it reads as the list's control rather than a row.
function tagRail(screen: StashScreen, theme: Theme) {
	const rail = screen.home.rail
	if (Array.isReadonlyArrayEmpty(rail.tags)) return undefined
	return section<never>(system, 'rail', '', [
		system
			.Scroll<never>()
			.key('rail')
			.prop('axes', 'horizontal')
			.prop('showsIndicators', false)
			.prop('modifiers', [
				Modifier.cases.listRowBackground.make({color: iphonePalettes[theme.scheme].canvas}),
				NO_SEPARATOR,
				// The rail scrolls to the edges of the notes under it, its first tag on the title's edge.
				Modifier.cases.padding.make({leading: Option.some(-RAIL_INSET), trailing: Option.some(-RAIL_INSET)})
			])
			.children(
				system
					.Stack<never>()
					.prop('spacing', 8)
					.prop('modifiers', [Modifier.cases.padding.make({trailing: Option.some(RAIL_INSET)})])
					.children(
						railChip(screen, theme, {chosen: Option.isNone(rail.chosen), label: ALL, spoken: ALL, tag: Option.none()}),
						...Array.map(rail.tags, choice =>
							railChip(screen, theme, {
								chosen: Option.contains(rail.chosen, choice.tag),
								label: `#${choice.tag}`,
								spoken: filterBy(choice.tag),
								tag: Option.some(choice.tag)
							})
						)
					)
			)
	])
}

// The home's list, folded or beside the open note, on the system's grouped surfaces: the tag rail, what needs a look only while something does, then the shares still on their way and every note newest first; a search of words lists what it found below it. Beside the detail, the note it shows is selected before any tap.
export function saved(screen: StashScreen, theme: Theme, layout: ColumnLayout) {
	const look = [
		...Array.map(screen.home.look.notes, note => noteListRow(screen, theme, note, {look: true})),
		...Array.map(screen.home.look.shares, share => unsentRow(screen, theme, share))
	]
	const rows = [
		...Array.map(screen.home.sending, share => unsentRow(screen, theme, share)),
		...Array.map(screen.home.rows, note => noteListRow(screen, theme, note))
	]
	return list<never>(system, {
		grouped: true,
		key: 'home',
		rows: [
			tagRail(screen, theme),
			!screen.home.verdict.ok &&
				section<never>(system, 'verdict', '', [
					verdictRow<never>(system, theme, {
						expanded: screen.home.lookOpen,
						toggle: el => screen.toggleLook(el, 'buttonPress'),
						verdict: screen.home.verdict
					}),
					...(screen.home.lookOpen ? look : [])
				]),
			...Option.match(screen.home.results, {
				onNone: () => [
					// None yet only when Stash holds nothing at all: notes that all need a look sit under the verdict.
					Array.isReadonlyArrayEmpty(screen.home.notes) && Array.isReadonlyArrayEmpty(screen.home.sending)
						? listMessage<never>(system, {
								cause: 'Share a link or photo to Stash from any app.',
								symbol: SECTIONS[0].symbol,
								title: noneYetOf('notes')
							})
						: section<never>(system, 'notes', '', rows)
				],
				onSome: results => searched(screen, theme, results)
			})
		],
		selection: {
			id: shownItem({
				beside: layout.beside,
				chosen: screen.selection.id,
				opensOn: Option.map(screen.article, shown => noteRowId(shown.note.id))
			}),
			select: screen.chosen
		}
	})
}
