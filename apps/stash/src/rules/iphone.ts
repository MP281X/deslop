import {Array, Option, Schema, pipe} from 'effect'

import {countOf} from '@deslop/components/format'
import type {SFSymbol} from '@deslop/components/model'
import {text} from '@deslop/components/native/grouped'
import {SECONDARY, Modifier} from '@deslop/components/native/modifiers'
import {list, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import type {Scheme} from '@deslop/components/tokens'

import type {StashScreen} from '#app'

import {TagSymbol, tagSymbolOf} from '#notes/contract.ts'
import type {TagName} from '#notes/contract.ts'
import {noteLink, sourceIcon} from '#notes/iphone.ts'
import {absenceConfirmed} from '#rules/screen.ts'
import type {ruleSections} from '#rules/screen.ts'

const SEPARATOR_LEADING = Modifier.cases.alignmentGuide.make({guide: 'listRowSeparatorLeading', value: 0})

// Keep each source independently tappable in a list row, with the destination named for VoiceOver.
function citation(screen: StashScreen, theme: Theme, note: ReturnType<typeof ruleSections>['notes'][number]) {
	const linked = Option.isSome(note.link)
	const label = system
		.Stack<never>()
		.prop('spacing', 8)
		.prop('modifiers', [
			Modifier.cases.padding.make({bottom: Option.some(10), top: Option.some(10)}),
			Modifier.cases.contentShape.make({shape: 'rectangle'})
		])
		.children(
			sourceIcon(theme.scheme, note),
			text(note.title, [
				Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
				...(theme.large ? [] : [Modifier.cases.lineLimit.make({limit: 2})]),
				SECONDARY
			]),
			system.Spacer<never>().prop('minLength', 0),
			linked &&
				system
					.Image<never>()
					.prop('systemName', 'arrow.up.right')
					.prop('modifiers', [
						Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('semibold')}),
						SECONDARY,
						Modifier.cases.accessibilityHidden.make({hidden: true})
					])
		)
	if (!linked) return label.key(note.id)
	return screen.openNote(
		system
			.Button<never>()
			.key(note.id)
			.prop('modifiers', [
				Modifier.cases.buttonStyle.make({style: 'plain'}),
				Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}}),
				Modifier.cases.accessibilityLabel.make({label: `Open ${note.title} on ${note.mark.label}`})
			])
			.children(label),
		'buttonPress',
		note.id
	)
}

// A rule as one uniform row: its heading, what it says, and under it each note it cites as its own link.
function rules(
	screen: StashScreen,
	theme: Theme,
	place: {readonly key: string; readonly title: string},
	lines: ReturnType<typeof ruleSections>['added']
) {
	return (
		Array.isReadonlyArrayNonEmpty(lines) &&
		section<never>(
			system,
			place.key,
			place.title,
			Array.map(lines, line =>
				system
					.Column<never>()
					.key(`${place.key}:${line.key}`)
					.prop('alignment', 'leading')
					.prop('spacing', 3)
					.prop('modifiers', [
						Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)}),
						SEPARATOR_LEADING
					])
					.children(
						text(line.title, [Modifier.cases.font.make({textStyle: Option.some('headline')})]),
						text(line.rule, [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY]),
						...Array.map(line.cited, note => citation(screen, theme, note))
					)
			)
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
export function detail(screen: StashScreen, theme: Theme): ColumnOptions<never> {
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
							rules(screen, theme, {key: 'added', title: 'Added'}, found.added),
							rules(screen, theme, {key: 'changed', title: 'Changed'}, found.changed),
							rules(screen, theme, {key: 'rest', title: 'Rules'}, found.rest),
							Array.isReadonlyArrayNonEmpty(found.notes) &&
								section<never>(
									system,
									'notes',
									'Notes',
									Array.map(found.notes, note => noteLink(screen, theme, note, `note:${note.id}`))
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
