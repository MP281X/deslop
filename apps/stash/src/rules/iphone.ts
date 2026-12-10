import {Array, Option, Schema, String, pipe} from 'effect'

import {font, foregroundStyle, frame, lineLimit} from '@expo/ui/swift-ui/modifiers'

import type {SFSymbol} from '@deslop/components/model'
import {SECONDARY, system, text} from '@deslop/components/native/grouped'
import {list, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {countFormat} from '@deslop/runtime/shared/format'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import type {StashScreen} from '#app'

import type {noteRow} from '#home/screen.ts'
import {TagSymbol, tagSymbolOf} from '#notes/contract.ts'
import type {TagName} from '#notes/contract.ts'
import type {ruleSections} from '#rules/screen.ts'

const SEPARATOR_LEADING = {$type: 'alignmentGuide', guide: 'listRowSeparatorLeading', value: 0} as const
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
				system.sourceImage<never>(source, [frame({height: 30, width: 30}), {$type: 'cornerRadius', radius: 7}], {
					fill: true
				})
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
							font({textStyle: 'body'}),
							lineLimit(1),
							...Option.match(color, {onNone: () => [], onSome: hue => [foregroundStyle(hue)]})
						]),
					note.description !== '' &&
						system
							.Text<never>()
							.prop('text', note.description)
							.prop('modifiers', [font({textStyle: 'caption'}), SECONDARY, lineLimit(1)])
				)
		)
}

// A note as a row that opens its original post: its picture or its link's favicon, the generated title, and its one-line description.
export function noteLink(screen: StashScreen, scheme: Scheme, note: ReturnType<typeof noteRow>, key: string) {
	return screen.openNote(
		system
			.Button<never>()
			.key(key)
			.prop('modifiers', [foregroundStyle({style: 'primary', type: 'hierarchical'}), SEPARATOR_LEADING])
			.children(
				system
					.Labeled<never>()
					.prop('modifiers', [{$type: 'contentShape', shape: 'rectangle'}])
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
						.prop('modifiers', [font({textStyle: 'footnote'}), lineLimit(1), {$type: 'fixedSize', horizontal: true}])
				)
		)
}

// A failed note row: tap opens its original post when known, the menu retries or deletes it, and a swipe deletes it.
export function failedNoteRow(screen: StashScreen, scheme: Scheme, note: ReturnType<typeof noteRow>) {
	const error = palettes[scheme].error
	const rowContent = system
		.Labeled<never>()
		.prop('modifiers', [{$type: 'contentShape', shape: 'rectangle'}])
		.children(
			system
				.Slot<never>()
				.prop('name', 'label')
				.children(
					Option.isSome(note.link)
						? screen.openNote(
								system
									.Button<never>()
									.prop('modifiers', [foregroundStyle({style: 'primary', type: 'hierarchical'})])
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
						.prop('modifiers', [font({textStyle: 'footnote'}), {$type: 'fixedSize', horizontal: true}])
						.children(
							screen.retryNote(
								system
									.Button<never>()
									.key('retry')
									.prop('label', 'Retry')
									.prop('systemImage', 'arrow.clockwise')
									.prop('modifiers', [{$type: 'disabled', disabled: screen.pending}]),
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
									.prop('modifiers', [{$type: 'disabled', disabled: screen.pending}]),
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
								{$type: 'tint', tint: {color: error, type: 'color'}},
								{$type: 'disabled', disabled: screen.pending}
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
						frame({alignment: 'leading', maxWidth: Infinity}),
						{$type: 'contentShape', shape: 'rectangle'}
					])
					.children(
						text(line.title, [font({textStyle: 'headline'}), lineLimit(1)]),
						text(line.rule, [font({textStyle: 'subheadline'}), SECONDARY]),
						citedLine !== '' &&
							system
								.Text<never>()
								.prop('text', citedLine)
								.prop('modifiers', [font({textStyle: 'caption'}), SECONDARY, lineLimit(1)])
					)
				return Option.match(source, {
					onNone: () =>
						system.Group<never>().key(`${place.key}:${line.key}`).prop('modifiers', [SEPARATOR_LEADING]).children(body),
					onSome: primary =>
						screen.openNote(
							system
								.Button<never>()
								.key(`${place.key}:${line.key}`)
								.prop('modifiers', [foregroundStyle({style: 'primary', type: 'hierarchical'}), SEPARATOR_LEADING])
								.children(body),
							'buttonPress',
							primary.id
						)
				})
			})
		)
	)
}

function unavailable(title: string, symbol: SFSymbol) {
	return {
		content: () => system.Unavailable<never>().prop('title', title).prop('systemImage', symbol),
		read: READY,
		title: ''
	} satisfies ColumnOptions<never>
}

// The detail beside or over the list: the tag chosen, else the one the rules changed in last, its rules added and rewritten over the range, then the rest of its page.
export function detail(screen: StashScreen, scheme: Scheme): ColumnOptions<never> {
	return Option.match(screen.detail, {
		onNone: () => unavailable('No Rules Yet', 'text.book.closed'),
		onSome: found => {
			const tag = found.tag
			// A tag in the route that no note carries.
			if (!screen.home.loading && Array.isReadonlyArrayEmpty(found.notes) && Option.isSome(screen.selection.id)) {
				return unavailable('Not Found', 'questionmark.folder')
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
				read: screen.pageRead,
				subtitle: `${countFormat.format(found.notes.length)} notes`,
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
