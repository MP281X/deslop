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
				system.sourceImage<never>(source, [frame({height: 30, width: 30}), {$type: 'cornerRadius', radius: 6}])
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
							...Option.match(color, {onNone: () => [], onSome: hue => [foregroundStyle(hue)]})
						]),
					note.description !== '' &&
						system
							.Text<never>()
							.prop('text', note.description)
							.prop('modifiers', [font({textStyle: 'caption'}), SECONDARY, lineLimit(2)])
				)
		)
}

// A note as a row that opens its original post: its picture or its link's favicon, the generated title, and its one-line description.
export function noteLink(screen: StashScreen, scheme: Scheme, note: ReturnType<typeof noteRow>, key: string) {
	return screen.openNote(
		system
			.Button<never>()
			.key(key)
			.prop('modifiers', [foregroundStyle({style: 'primary', type: 'hierarchical'})])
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
						.prop('modifiers', [font({textStyle: 'footnote'})])
				)
		)
}

// A rule: the short heading it sits under, what it says, then the notes it cites, each opening its post.
function rules(
	screen: StashScreen,
	scheme: Scheme,
	place: {readonly key: string; readonly title: string},
	lines: ReturnType<typeof ruleSections>['added']
) {
	return (
		Array.isReadonlyArrayNonEmpty(lines) &&
		section<never>(
			system,
			place.key,
			place.title,
			Array.flatMap(lines, line => [
				system
					.Column<never>()
					.key(`${place.key}:${line.key}`)
					.prop('alignment', 'leading')
					.prop('spacing', 2)
					.prop('modifiers', [frame({alignment: 'leading', maxWidth: Infinity})])
					.children(
						text(line.title, [font({textStyle: 'headline'})]),
						text(line.rule, [font({textStyle: 'subheadline'}), SECONDARY])
					),
				...Array.map(line.cited, note => noteLink(screen, scheme, note, `${place.key}:${line.key}:${note.id}`))
			])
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
							rules(screen, scheme, {key: 'added', title: 'Added'}, found.added),
							rules(screen, scheme, {key: 'changed', title: 'Changed'}, found.changed),
							rules(screen, scheme, {key: 'rest', title: 'Rules'}, found.rest),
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
