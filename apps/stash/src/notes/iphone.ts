import {Array, Option, String, pipe} from 'effect'

import {PlatformColor} from 'react-native'

import type {SFSymbol} from '@deslop/components/model'
import {swipeRow} from '@deslop/components/native/commands'
import {text} from '@deslop/components/native/grouped'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {linkRow, list, row, section} from '@deslop/components/native/pane'
import type {Leaf} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {NO_SEPARATOR, system} from '@deslop/components/native/swift-ui'
import {largeText} from '@deslop/components/native/theme'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {StashScreen} from '#app'

import type {failedNote} from './screen.ts'

import type {noteRow, shareRow} from '#home/screen.ts'
import {tagRowId} from '#home/screen.ts'

// Every note's mark is one size, its picture or what it is on a tile, so no row changes height and every title starts at one edge.
const FRAME = Modifier.cases.frame.make({height: Option.some(40), width: Option.some(40)})
// The neutral tile the marks stand on, in each scheme.
const TILE = Modifier.cases.background.make({
	cornerRadius: Option.some(10),
	shape: Option.some('roundedRectangle'),
	style: PlatformColor('systemGray5')
})
// The row already names the note; its mark is decoration to VoiceOver.
const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})

function tile(child: Leaf<never>) {
	return system.Stack<never>().prop('modifiers', [FRAME, TILE, HIDDEN]).children(child)
}

function symbolTile(scheme: Scheme, symbol: SFSymbol) {
	return tile(
		system.Image<never>().prop('color', palettes[scheme].secondary).prop('size', 18).prop('systemName', symbol)
	)
}

// What a note is, where its picture is not kept yet or it has none: a photo, a note without a link, or its site's initial, drawn here and never fetched from another site.
function fallbackMark(scheme: Scheme, note: ReturnType<typeof noteRow>) {
	return Option.match(note.fallback.initial, {
		onNone: () => symbolTile(scheme, note.fallback.symbol),
		onSome: initial =>
			tile(
				system
					.Text<never>()
					.prop('text', initial)
					.prop('modifiers', [
						Modifier.cases.font.make({textStyle: Option.some('headline')}),
						Modifier.cases.foregroundStyle.make({style: palettes[scheme].secondary})
					])
			)
	})
}

// A note's mark: its picture kept on the iPhone, else what it is, each 40 pt. The picture view cannot send the session Stash's pictures need, so it only ever draws the kept file.
function noteMark(screen: StashScreen, scheme: Scheme, note: ReturnType<typeof noteRow>) {
	return pipe(
		note.picture,
		Option.flatMap(screen.thumbnail),
		Option.match({
			onNone: () => fallbackMark(scheme, note),
			onSome: file =>
				system
					.Overlay<never>()
					.prop('modifiers', [HIDDEN])
					.children(
						fallbackMark(scheme, note),
						system.sourceImage<never>(file, [FRAME, Modifier.cases.cornerRadius.make({radius: 10})], {fill: true})
					)
		})
	)
}

// A note's row: the whole row opens its post when it has one, its ↗ trailing.
function opening(
	screen: StashScreen,
	note: ReturnType<typeof noteRow>,
	options: Omit<Parameters<typeof row<never>>[1], 'action'>
) {
	return Option.match(note.link, {
		onNone: () => row<never>(system, options),
		onSome: () =>
			linkRow<never>(system, {...options, opens: 'outside'}, el => screen.openNote(el, 'buttonPress', note.id))
	})
}

// A saved note: the whole row opens its original post, `site · age` under its title; a swipe or a long press deletes it, and the row waits in place until it goes.
export function noteLink(screen: StashScreen, scheme: Scheme, note: ReturnType<typeof noteRow>, key: string) {
	const pending = Array.contains(screen.waiting, note.id)
	return swipeRow<never>(system, {
		actions: [{destructive: true, id: `remove:${note.id}`, label: 'Delete', symbol: 'trash'}],
		choose: screen.rowChoice,
		content: opening(screen, note, {
			id: key,
			mark: noteMark(screen, scheme, note),
			name: note.title,
			pending,
			subtitle: note.line
		}),
		id: key,
		pending
	})
}

// When Retry is unavailable a full swipe reaches Delete first, so it must ask before removing the save.
export function failedRow(screen: StashScreen, scheme: Scheme, note: ReturnType<typeof failedNote>) {
	const key = `failed:${note.id}`
	const pending = Array.contains(screen.waiting, note.id)
	return swipeRow<never>(system, {
		actions: [
			...(note.canRetry ? [{id: `retry:${note.id}`, label: 'Retry', symbol: 'arrow.clockwise' as const}] : []),
			{destructive: true, id: `ask:${note.id}`, label: 'Delete', symbol: 'trash'}
		],
		choose: screen.rowChoice,
		confirmation: {
			action: 'Delete',
			asked: Option.contains(screen.deleting, note.id),
			confirm: (el, event) => screen.confirmDelete(el, event, note.id),
			dismiss: screen.dismissDelete,
			title: `Delete ${note.title}?`
		},
		content: opening(screen, note, {
			color: palettes[scheme].error,
			id: key,
			mark: noteMark(screen, scheme, note),
			name: note.title,
			pending,
			subtitle: note.line
		}),
		id: key,
		pending,
		tint: palettes[scheme].accent.stash
	})
}

// A note still being read: its title quiet, its site under it, and the system's spinner where its ↗ will be.
export function readingRow(screen: StashScreen, scheme: Scheme, note: ReturnType<typeof noteRow>) {
	return row<never>(system, {
		action: system.Progress<never>().key('reading'),
		color: palettes[scheme].secondary,
		id: `reading:${note.id}`,
		mark: noteMark(screen, scheme, note),
		name: note.title,
		subtitle: Option.getOrUndefined(note.host)
	})
}

// A share Stash has not taken: its link in red, that it is sent again by itself, and Delete under a swipe or a long press. One whose first upload is under way is quiet with a spinner, and has no Delete, since iOS may still deliver it.
export function unsentRow(screen: StashScreen, scheme: Scheme, share: ReturnType<typeof shareRow>) {
	const key = `share:${share.id}`
	if (share.sending) {
		return row<never>(system, {
			action: system.Progress<never>().key('sending'),
			color: palettes[scheme].secondary,
			id: key,
			mark: symbolTile(scheme, 'square.and.arrow.up'),
			name: share.title,
			subtitle: share.line
		})
	}
	return swipeRow<never>(system, {
		actions: [{destructive: true, id: `discard:${share.id}`, label: 'Delete', symbol: 'trash'}],
		choose: screen.rowChoice,
		content: row<never>(system, {
			color: palettes[scheme].error,
			id: key,
			mark: symbolTile(scheme, 'square.and.arrow.up'),
			name: share.title,
			subtitle: share.line
		}),
		id: key
	})
}

const SEPARATOR_LEADING = Modifier.cases.alignmentGuide.make({guide: 'listRowSeparatorLeading', value: 0})
const LEADING = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
// A save's picture trails its words at one size, cropped to fill, so every row with one lines up.
const ART = Modifier.cases.frame.make({height: Option.some(72), width: Option.some(72)})

// Where a save is from, ahead of what it says: its author when the organizer found one, else its site.
function sourceOf(note: ReturnType<typeof noteRow>) {
	return Option.orElse(note.author, () => note.host)
}

// A save as the reader lists it: its source over its title, the organizer's summary under them and its picture trailing. The row selects the save, so beside the list its article opens in the detail and folded it is pushed; a swipe or a long press deletes it, and it waits in place until it goes.
export function saveRow(screen: StashScreen, note: ReturnType<typeof noteRow>) {
	const key = `save:${note.id}`
	const pending = Array.contains(screen.waiting, note.id)
	const accessible = largeText()
	function lines(limit: number) {
		return accessible ? Array.empty<Modifier>() : [Modifier.cases.lineLimit.make({limit})]
	}
	const words = system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 4)
		.prop('modifiers', [LEADING])
		.children(
			...Option.toArray(
				Option.map(sourceOf(note), source =>
					text(source, [Modifier.cases.font.make({textStyle: Option.some('footnote')}), SECONDARY, ...lines(1)])
				)
			),
			text(note.title, [Modifier.cases.font.make({textStyle: Option.some('headline')}), ...lines(3)]),
			note.title !== note.description &&
				String.isNonEmpty(String.trim(note.description)) &&
				text(note.description, [
					Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
					SECONDARY,
					...lines(3)
				])
		)
	const art = pipe(
		note.picture,
		Option.flatMap(screen.thumbnail),
		Option.map(file =>
			system.sourceImage<never>(file, [ART, Modifier.cases.cornerRadius.make({radius: 10}), HIDDEN], {fill: true})
		)
	)
	const modifiers = [
		Modifier.cases.tag.make({tag: key}),
		Modifier.cases.contentShape.make({shape: 'rectangle'}),
		SEPARATOR_LEADING,
		Modifier.cases.padding.make({bottom: Option.some(4), top: Option.some(4)}),
		...(pending
			? [Modifier.cases.opacity.make({value: 0.45}), Modifier.cases.disabled.make({disabled: true})]
			: Array.empty<Modifier>())
	]
	// At accessibility sizes the picture moves above the words, so the text keeps the full width.
	const content = accessible
		? system
				.Column<never>()
				.key(key)
				.prop('alignment', 'leading')
				.prop('spacing', 8)
				.prop('modifiers', modifiers)
				.children(Option.getOrUndefined(art), words, pending && system.Progress<never>().key('pending'))
		: system
				.Stack<never>()
				.key(key)
				.prop('alignment', 'top')
				.prop('spacing', 12)
				.prop('modifiers', modifiers)
				.children(words, Option.getOrUndefined(art), pending && system.Progress<never>().key('pending'))
	return swipeRow<never>(system, {
		actions: [{destructive: true, id: `ask:${note.id}`, label: 'Delete', symbol: 'trash'}],
		choose: screen.rowChoice,
		confirmation: {
			action: 'Delete',
			asked: Option.contains(screen.deleting, note.id),
			confirm: (el, event) => screen.confirmDelete(el, event, note.id),
			dismiss: screen.dismissDelete,
			title: `Delete ${note.title}?`
		},
		content,
		id: key,
		pending
	})
}

// A saved article read whole: its picture, where it is from, its title, what Stash kept of it and its tags, then the original post, which opens outside the app.
export function article(screen: StashScreen): ColumnOptions<never> {
	return Option.match(screen.article, {
		onNone: () => ({
			content: () =>
				unavailable<never>(system, {
					cause: 'It may have been deleted.',
					symbol: 'doc.questionmark',
					title: 'Save Not Found'
				}),
			noun: 'Save',
			read: screen.articleRead,
			title: ''
		}),
		onSome: found => {
			const note = found.note
			const paragraphs = pipe(
				String.split(found.body, /\n{2,}/u),
				Array.map(String.trim),
				Array.filter(String.isNonEmpty)
			)
			const head = system
				.Column<never>()
				.key('head')
				.prop('alignment', 'leading')
				.prop('spacing', 6)
				.prop('modifiers', [LEADING, NO_SEPARATOR])
				.children(
					...Option.toArray(
						pipe(
							note.picture,
							Option.flatMap(screen.thumbnail),
							Option.map(file =>
								system.sourceImage<never>(file, [
									Modifier.cases.frame.make({maxHeight: Option.some(320), maxWidth: Option.some(Infinity)}),
									Modifier.cases.cornerRadius.make({radius: 12}),
									Modifier.cases.padding.make({bottom: Option.some(8)}),
									HIDDEN
								])
							)
						)
					),
					...Option.toArray(
						Option.map(sourceOf(note), source =>
							text(source, [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY])
						)
					),
					text(note.title, [Modifier.cases.font.make({textStyle: Option.some('title2'), weight: Option.some('bold')})]),
					...(found.summaryOnly ? [text('Offline · Summary', [SECONDARY])] : [])
				)
			const body = Array.map(paragraphs, (paragraph, index) =>
				text(paragraph, [Modifier.cases.font.make({textStyle: Option.some('body')}), LEADING, NO_SEPARATOR]).key(
					`body:${index}`
				)
			)
			// Without a kept body, the organizer's summary stands for it.
			const summary = pipe(
				Option.liftPredicate(String.trim(note.description), String.isNonEmpty),
				Option.map(line =>
					text(line, [Modifier.cases.font.make({textStyle: Option.some('body')}), LEADING]).key('summary')
				),
				Option.toArray
			)
			const said = Array.isReadonlyArrayNonEmpty(body) ? body : summary
			const tags = Array.map(found.tags, tag =>
				screen.openTag(
					system
						.Button<never>()
						.key(tagRowId(tag))
						.prop('modifiers', [
							Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}}),
							SEPARATOR_LEADING
						])
						.children(row<never>(system, {id: `tag:${tag}`, name: tag})),
					'buttonPress',
					tag
				)
			)
			return {
				content: () =>
					list<never>(system, {
						key: `article:${note.id}`,
						rows: [
							section<never>(system, 'article', '', [head, ...said]),
							Array.isReadonlyArrayNonEmpty(tags) && section<never>(system, 'tags', 'Tags', tags),
							Option.isSome(note.link) &&
								section<never>(
									system,
									'original',
									'',
									linkRow<never>(
										system,
										{
											id: 'original',
											name: 'Open Original',
											opens: 'outside',
											subtitle: Option.getOrUndefined(note.host)
										},
										el => screen.openNote(el, 'buttonPress', note.id)
									)
								)
						]
					}),
				noun: 'Save',
				read: screen.articleRead,
				title: ''
			}
		}
	})
}
