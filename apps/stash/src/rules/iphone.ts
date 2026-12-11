import {Array, Option, Schema, String, pipe} from 'effect'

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
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import type {StashScreen} from '#app'

import type {noteRow} from '#home/screen.ts'
import {TagSymbol, tagSymbolOf} from '#notes/contract.ts'
import type {TagName} from '#notes/contract.ts'
import {absenceConfirmed} from '#rules/screen.ts'
import type {ruleSections} from '#rules/screen.ts'

const SEPARATOR_LEADING = Modifier.cases.alignmentGuide.make({guide: 'listRowSeparatorLeading', value: 0})
const ORIGIN = iphoneOrigins('stash').appOrigin

// A note's row label: its picture or its link's favicon, the generated title, and the one-line description under it.
function noteLabel(scheme: Scheme, note: ReturnType<typeof noteRow>, color: Option.Option<string>) {
	const favicon = pipe(
		note.link,
		Option.flatMap(link => Option.liftThrowable((found: string) => new URL(found))(link)),
		Option.map(url => `https://www.google.com/s2/favicons?domain=${url.hostname}&sz=128`)
	)
	const mark = pipe(
		note.picture,
		Option.map(found => (String.startsWith(found, '/') ? `${ORIGIN}${found}` : found)),
		Option.match({
			onNone: () =>
				Option.match(favicon, {
					onNone: () => LogoTile<never>(system, {scheme, symbol: 'link', tint: palettes[scheme].secondary}),
					onSome: source => LogoTile<never>(system, {scheme, source, tint: palettes[scheme].secondary})
				}),
			onSome: source =>
				system.sourceImage<never>(
					source,
					[
						Modifier.cases.frame.make({height: Option.some(36), width: Option.some(36)}),
						Modifier.cases.cornerRadius.make({radius: 8})
					],
					{fill: true}
				)
		})
	)
	return system
		.Stack<never>()
		.prop('spacing', 12)
		.children(
			mark,
			system
				.Column<never>()
				.prop('alignment', 'leading')
				.prop('spacing', 1)
				.children(
					system
						.Text<never>()
						.prop('text', note.title)
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('body')}),
							Modifier.cases.lineLimit.make({limit: 1}),
							...Option.match(color, {
								onNone: () => [],
								onSome: hue => [Modifier.cases.foregroundStyle.make({style: hue})]
							})
						]),
					note.description !== '' &&
						system
							.Text<never>()
							.prop('text', note.description)
							.prop('modifiers', [
								Modifier.cases.font.make({textStyle: Option.some('caption')}),
								SECONDARY,
								Modifier.cases.lineLimit.make({limit: 1})
							])
				)
		)
}

// A note as a row that opens its original post: its picture or its link's favicon, the generated title, and its one-line description.
export function noteLink(screen: StashScreen, scheme: Scheme, note: ReturnType<typeof noteRow>, key: string) {
	return screen.openNote(
		system
			.Button<never>()
			.key(key)
			.prop('modifiers', [Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}}), SEPARATOR_LEADING])
			.children(
				system
					.Labeled<never>()
					.prop('modifiers', [Modifier.cases.contentShape.make({shape: 'rectangle'})])
					.children(
						system
							.Slot<never>()
							.prop('name', 'label')
							.children(noteLabel(scheme, note, Option.none()))
					)
			),
		'buttonPress',
		note.id
	)
}

// A note as the change it waits on: the same row, saying how far its read has gone.
export function noteState(
	scheme: Scheme,
	note: ReturnType<typeof noteRow>,
	state: string,
	color: Option.Option<string>
) {
	return system
		.Labeled<never>()
		.key(`state:${note.id}`)
		.prop('modifiers', [SEPARATOR_LEADING])
		.children(
			system
				.Slot<never>()
				.prop('name', 'label')
				.children(noteLabel(scheme, note, color)),
			system
				.Slot<never>()
				.prop('name', 'content')
				.children(
					system
						.Text<never>()
						.prop('text', state)
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('footnote')}),
							Modifier.cases.lineLimit.make({limit: 1}),
							Modifier.cases.fixedSize.make({horizontal: true})
						])
				)
		)
}

// A failed note row: tap opens its original post when known, the menu retries or deletes it, and a swipe deletes it.
export function failedNoteRow(screen: StashScreen, scheme: Scheme, note: ReturnType<typeof noteRow>) {
	const error = palettes[scheme].error
	const rowContent = system
		.Labeled<never>()
		.prop('modifiers', [Modifier.cases.contentShape.make({shape: 'rectangle'})])
		.children(
			system
				.Slot<never>()
				.prop('name', 'label')
				.children(
					Option.isSome(note.link)
						? screen.openNote(
								system
									.Button<never>()
									.prop('modifiers', [Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}})])
									.children(noteLabel(scheme, note, Option.some(error))),
								'buttonPress',
								note.id
							)
						: noteLabel(scheme, note, Option.some(error))
				),
			system
				.Slot<never>()
				.prop('name', 'content')
				.children(
					system
						.Menu<never>()
						.prop('label', 'Couldn’t read')
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('footnote')}),
							Modifier.cases.fixedSize.make({horizontal: true})
						])
						.children(
							screen.retryNote(
								system
									.Button<never>()
									.key('retry')
									.prop('label', 'Retry')
									.prop('systemImage', 'arrow.clockwise')
									.prop('modifiers', [Modifier.cases.disabled.make({disabled: screen.pending})]),
								'buttonPress',
								note.id
							),
							Option.isSome(note.link) &&
								screen.openNote(
									system.Button<never>().key('open').prop('label', 'Open link').prop('systemImage', 'link'),
									'buttonPress',
									note.id
								),
							screen.removeNote(
								system
									.Button<never>()
									.key('delete')
									.prop('buttonRole', 'destructive')
									.prop('label', 'Delete')
									.prop('systemImage', 'trash')
									.prop('modifiers', [Modifier.cases.disabled.make({disabled: screen.pending})]),
								'buttonPress',
								note.id
							)
						)
				)
		)
	return system
		.Swipe<never>()
		.key(`failed:${note.id}`)
		.prop('modifiers', [SEPARATOR_LEADING])
		.children(
			rowContent,
			system
				.Slot<never>()
				.prop('name', 'actions')
				.prop('extraProps', {allowsFullSwipe: true, edge: 'trailing'})
				.children(
					screen.removeNote(
						system
							.Button<never>()
							.key('swipe-delete')
							.prop('label', 'Delete')
							.prop('systemImage', 'trash')
							.prop('modifiers', [
								Modifier.cases.tint.make({tint: error}),
								Modifier.cases.disabled.make({disabled: screen.pending})
							]),
						'buttonPress',
						note.id
					)
				)
		)
}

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
		read: absenceConfirmed(screen.notesRead) ? READY : screen.notesRead,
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
