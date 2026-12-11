import {Array, Option, Schema, pipe} from 'effect'

import {countOf} from '@deslop/components/format'
import type {SFSymbol} from '@deslop/components/model'
import {text} from '@deslop/components/native/grouped'
import {SECONDARY, Modifier} from '@deslop/components/native/modifiers'
import {list, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import type {Scheme} from '@deslop/components/styles'

import type {StashScreen} from '#app'

import {TagSymbol, tagSymbolOf} from '#notes/contract.ts'
import type {TagName} from '#notes/contract.ts'
import {noteLink} from '#notes/iphone.ts'
import {absenceConfirmed} from '#rules/screen.ts'
import type {ruleSections} from '#rules/screen.ts'

const SEPARATOR_LEADING = Modifier.cases.alignmentGuide.make({guide: 'listRowSeparatorLeading', value: 0})

// A rule as one uniform row: its heading, what it says, and a quiet source line; tapping opens its primary cited note.
function rules(
	screen: StashScreen,
	place: {readonly key: string; readonly title: string},
	lines: ReturnType<typeof ruleSections>['added']
) {
	return (
		Array.isReadonlyArrayNonEmpty(lines) &&
		section<never>(
			system,
			place.key,
			place.title,
			Array.map(lines, line => {
				const source = Array.head(line.cited)
				const citedLine = pipe(
					line.cited,
					Array.map(note => note.title),
					Array.join(' · ')
				)
				const body = system
					.Column<never>()
					.prop('alignment', 'leading')
					.prop('spacing', 3)
					.prop('modifiers', [
						Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)}),
						Modifier.cases.contentShape.make({shape: 'rectangle'})
					])
					.children(
						text(line.title, [
							Modifier.cases.font.make({textStyle: Option.some('headline')}),
							Modifier.cases.lineLimit.make({limit: 1})
						]),
						text(line.rule, [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY]),
						citedLine !== '' &&
							system
								.Text<never>()
								.prop('text', citedLine)
								.prop('modifiers', [
									Modifier.cases.font.make({textStyle: Option.some('caption')}),
									SECONDARY,
									Modifier.cases.lineLimit.make({limit: 1})
								])
					)
				return Option.match(source, {
					onNone: () =>
						system.Group<never>().key(`${place.key}:${line.key}`).prop('modifiers', [SEPARATOR_LEADING]).children(body),
					onSome: primary =>
						screen.openNote(
							system
								.Button<never>()
								.key(`${place.key}:${line.key}`)
								.prop('modifiers', [
									Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}}),
									SEPARATOR_LEADING
								])
								.children(body),
							'buttonPress',
							primary.id
						)
				})
			})
		)
	)
}

// The detail's one empty state, said only once the notes are read, as on the web; until then it waits, or says their read failed with Retry.
function unavailableColumn(screen: StashScreen, options: Parameters<typeof unavailable<never>>[1]) {
	return {
		content: () => unavailable<never>(system, options),
		noun: 'Notes',
		read: absenceConfirmed(screen.shownRead) ? READY : screen.shownRead,
		title: ''
	} satisfies ColumnOptions<never>
}

// The detail beside or over the list: the tag chosen, else the one the rules changed in last, its rules added and rewritten over the range, then the rest of its page.
export function detail(screen: StashScreen, scheme: Scheme): ColumnOptions<never> {
	return Option.match(screen.detail, {
		onNone: () =>
			unavailableColumn(screen, {
				cause: 'Rules appear once Stash tags a saved link.',
				symbol: 'text.book.closed',
				title: 'No Rules Yet'
			}),
		onSome: found => {
			const tag = found.tag
			// A tag in the route that no note carries.
			if (Array.isReadonlyArrayEmpty(found.notes) && Option.isSome(screen.selection.id)) {
				return unavailableColumn(screen, {
					cause: 'No saved note carries this tag.',
					symbol: 'questionmark.folder',
					title: 'Not Found'
				})
			}
			return {
				content: () =>
					list<never>(system, {
						key: `rules:${tag}`,
						rows: [
							rules(screen, {key: 'added', title: 'Added'}, found.added),
							rules(screen, {key: 'changed', title: 'Changed'}, found.changed),
							rules(screen, {key: 'rest', title: 'Rules'}, found.rest),
							Array.isReadonlyArrayNonEmpty(found.notes) &&
								section<never>(
									system,
									'notes',
									'Notes',
									Array.map(found.notes, note => noteLink(screen, scheme, note, `note:${note.id}`))
								)
						]
					}),
				noun: 'Rules',
				read: screen.pageRead,
				subtitle: countOf(found.notes.length, 'note', 'notes'),
				title: tag
			}
		}
	})
}

// The symbol a tag's row wears: the one the organizer stored when it is one the app draws, else the stable mark for its name.
export function tagSymbol(tag: TagName, stored: Option.Option<string>): SFSymbol {
	return pipe(
		stored,
		Option.filter(found => Schema.is(TagSymbol)(found)),
		Option.getOrElse(() => tagSymbolOf(tag))
	) satisfies SFSymbol
}

// A tag's mark, drawn as the system draws a symbol in a tile.
export function tagMark(scheme: Scheme, symbol: SFSymbol, tint: string) {
	return LogoTile<never>(system, {scheme, symbol, tint})
}
