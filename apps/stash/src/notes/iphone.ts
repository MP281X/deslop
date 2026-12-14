import {Array, Option, Predicate, String, pipe} from 'effect'

import {PlatformColor} from 'react-native'

import {Control} from '@deslop/components/model'
import {swipeRow} from '@deslop/components/native/commands'
import {text} from '@deslop/components/native/grouped'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {linkRow, list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {NO_SEPARATOR, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {StashScreen} from '#app'

import type {failedNote} from './screen.ts'

import type {noteRow, shareRow} from '#home/screen.ts'
import {tagRowId} from '#home/screen.ts'

const SEPARATOR_LEADING = Modifier.cases.alignmentGuide.make({guide: 'listRowSeparatorLeading', value: 0})
const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})

export function sourceIcon(scheme: Scheme, note: Pick<ReturnType<typeof noteRow>, 'mark'>) {
	return LogoTile<never>(system, {...note.mark, scheme, tint: iphonePalettes[scheme].ink2})
}

function square(side: number) {
	return Modifier.cases.frame.make({height: Option.some(side), width: Option.some(side)})
}

// The mark stays put while the file is requested and decoded, including after a failed read.
function sourceArt(note: ReturnType<typeof noteRow>, side: number) {
	const size = side === 72 ? 28 : 18
	return system
		.Stack<never>()
		.prop('modifiers', [
			square(side),
			Modifier.cases.background.make({
				cornerRadius: Option.some(10),
				shape: Option.some('roundedRectangle'),
				style: Predicate.hasProperty(note.mark, 'pale') && note.mark.pale ? '#1c1c1e' : PlatformColor('systemGray5')
			}),
			HIDDEN
		])
		.children(
			Predicate.hasProperty(note.mark, 'source')
				? system.sourceImage<never>(note.mark.source, [square(size)])
				: system.Image<never>().prop('size', size).prop('systemName', note.mark.symbol).prop('modifiers', [SECONDARY])
		)
}

// SwiftUI asks only when this revision comes on screen. The reader can open directly, without a list row.
function noteMark(
	screen: StashScreen,
	note: ReturnType<typeof noteRow>,
	options: {readonly reader?: boolean; readonly side: number}
) {
	const reader = options.reader === true && Option.isSome(note.picture)
	const frame = reader
		? [
				Modifier.cases.frame.make({height: Option.some(220)}),
				Modifier.cases.frame.make({maxWidth: Option.some(Infinity)})
			]
		: [square(options.side)]
	const art = system
		.Column<never>()
		.prop('modifiers', [...frame, HIDDEN])
		.children(sourceArt(note, options.side))
	return Option.match(screen.picture(note), {
		onNone: () => art,
		onSome: key =>
			Option.match(screen.thumbnail(key), {
				onNone: () =>
					screen.loadPicture(
						art.key(key).prop('modifiers', [...frame, HIDDEN, Modifier.cases.onAppear.make({})]),
						'globalEvent',
						key
					),
				onSome: file => {
					const image = screen.pictureFailed(
						system
							.sourceImage<never>(file, [...frame, Modifier.cases.cornerRadius.make({radius: 10}), HIDDEN], {
								fill: !reader
							})
							.key(key),
						'error',
						key
					)
					return system
						.Overlay<never>()
						.prop('modifiers', [...frame, HIDDEN])
						.children(art, image)
				}
			})
	})
}

function byline(theme: Theme, note: ReturnType<typeof noteRow>) {
	const author = Option.getOrElse(note.author, () => note.line)
	return system
		.Stack<never>()
		.prop('spacing', 6)
		.children(
			sourceIcon(theme.scheme, note),
			text(author, [
				Modifier.cases.font.make({textStyle: Option.some('footnote')}),
				SECONDARY,
				Modifier.cases.accessibilityLabel.make({label: `${note.mark.label}, ${author}`}),
				...(theme.large ? [] : [Modifier.cases.lineLimit.make({limit: 1})])
			])
		)
}

// Delete, red with the system's trash, under a row's swipe and long press.
function deleteControl(id: string) {
	return Control.cases.Command.make({destructive: true, id, label: 'Delete', symbol: Option.some('trash')})
}

// A note's row: the whole row opens its post when it has one, its ↗ trailing.
function opening(
	screen: StashScreen,
	theme: Theme,
	note: ReturnType<typeof noteRow>,
	options: Omit<Parameters<typeof row<never>>[2], 'action'>
) {
	return Option.match(note.link, {
		onNone: () => row<never>(system, theme, options),
		onSome: () =>
			linkRow<never>(system, theme, {...options, opens: 'outside'}, el =>
				screen.openNote(
					el.prop('modifiers', [
						Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}}),
						SEPARATOR_LEADING,
						Modifier.cases.accessibilityLabel.make({
							label: `${options.name}, ${note.mark.label}, ${options.subtitle ?? ''}`
						})
					]),
					'buttonPress',
					note.id
				)
			)
	})
}

// A saved note: the whole row opens its original post, its age under its title; a swipe or a long press deletes it, and the row waits in place until it goes.
export function noteLink(screen: StashScreen, theme: Theme, note: ReturnType<typeof noteRow>, key: string) {
	const pending = Array.contains(screen.waiting, note.id)
	return swipeRow<never>(system, {
		actions: screen.canCapture ? [deleteControl(`remove:${note.id}`)] : [],
		choose: screen.rowChoice,
		content: opening(screen, theme, note, {
			id: key,
			mark: noteMark(screen, note, {side: 40}),
			name: note.title,
			pending,
			subtitle: note.line
		}),
		id: key,
		pending
	})
}

// When Retry is unavailable a full swipe reaches Delete first, so it must ask before removing the save.
export function failedRow(screen: StashScreen, theme: Theme, note: ReturnType<typeof failedNote>) {
	const key = `failed:${note.id}`
	const pending = Array.contains(screen.waiting, note.id)
	const actions = [
		...(note.canRetry
			? [Control.cases.Command.make({id: `retry:${note.id}`, label: 'Retry', symbol: Option.some('arrow.clockwise')})]
			: []),
		deleteControl(`ask:${note.id}`)
	]
	return swipeRow<never>(system, {
		actions: screen.canCapture ? actions : [],
		choose: screen.rowChoice,
		confirmation: {
			action: 'Delete',
			asked: Option.contains(screen.deleting, note.id),
			confirm: (el, event) => screen.confirmDelete(el, event, note.id),
			dismiss: screen.dismissDelete,
			title: `Delete ${note.title}?`
		},
		content: opening(screen, theme, note, {
			color: iphonePalettes[theme.scheme].error,
			id: key,
			mark: noteMark(screen, note, {side: 40}),
			name: note.title,
			pending,
			subtitle: note.line
		}),
		id: key,
		pending,
		tint: iphonePalettes[theme.scheme].ink
	})
}

// A note still being read: its title quiet, its author under it, and the system's spinner where its ↗ will be.
export function readingRow(screen: StashScreen, theme: Theme, note: ReturnType<typeof noteRow>) {
	return row<never>(system, theme, {
		action: system.Progress<never>().key('reading'),
		color: iphonePalettes[theme.scheme].ink2,
		id: `reading:${note.id}`,
		mark: noteMark(screen, note, {side: 40}),
		name: note.title,
		subtitle: Option.getOrUndefined(note.author)
	})
}

// A share Stash has not taken: its title in red, that it is sent again by itself, and Delete under a swipe or a long press. One whose first upload is under way is quiet with a spinner, and has no Delete, since iOS may still deliver it.
export function unsentRow(screen: StashScreen, theme: Theme, share: ReturnType<typeof shareRow>) {
	const key = `share:${share.id}`
	if (share.sending) {
		return row<never>(system, theme, {
			action: system.Progress<never>().key('sending'),
			color: iphonePalettes[theme.scheme].ink2,
			id: key,
			mark: sourceIcon(theme.scheme, share),
			name: share.title,
			subtitle: share.line
		})
	}
	return swipeRow<never>(system, {
		actions: [deleteControl(`discard:${share.id}`)],
		choose: screen.rowChoice,
		content: row<never>(system, theme, {
			color: iphonePalettes[theme.scheme].error,
			id: key,
			mark: sourceIcon(theme.scheme, share),
			name: share.title,
			subtitle: share.line
		}),
		id: key
	})
}

const LEADING = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
// A save as the reader lists it: its source over its title, the organizer's summary under them and its picture trailing. The row selects the save, so beside the list its article opens in the detail and folded it is pushed; a swipe or a long press deletes it, and it waits in place until it goes.
export function saveRow(screen: StashScreen, theme: Theme, note: ReturnType<typeof noteRow>) {
	const key = `save:${note.id}`
	const pending = Array.contains(screen.waiting, note.id)
	function lines(limit: number) {
		return theme.large ? Array.empty<Modifier>() : [Modifier.cases.lineLimit.make({limit})]
	}
	const words = system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 4)
		.prop('modifiers', [LEADING])
		.children(
			byline(theme, note),
			text(note.title, [Modifier.cases.font.make({textStyle: Option.some('headline')}), ...lines(3)]),
			note.title !== note.description &&
				String.isNonEmpty(String.trim(note.description)) &&
				text(note.description, [
					Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
					SECONDARY,
					...lines(3)
				])
		)
	const art = Option.isSome(note.picture) && noteMark(screen, note, {side: 72})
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
	const content = theme.large
		? system
				.Column<never>()
				.key(key)
				.prop('alignment', 'leading')
				.prop('spacing', 8)
				.prop('modifiers', modifiers)
				.children(art, words, pending && system.Progress<never>().key('pending'))
		: system
				.Stack<never>()
				.key(key)
				.prop('alignment', 'top')
				.prop('spacing', 12)
				.prop('modifiers', modifiers)
				.children(words, art, pending && system.Progress<never>().key('pending'))
	return swipeRow<never>(system, {
		actions: screen.canCapture ? [deleteControl(`ask:${note.id}`)] : [],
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
export function article(screen: StashScreen, theme: Theme): ColumnOptions<never> {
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
					Option.isSome(note.picture) && noteMark(screen, note, {reader: true, side: 72}),
					byline(theme, note),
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
						.children(row<never>(system, theme, {id: `tag:${tag}`, name: tag})),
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
									opening(screen, theme, note, {
										id: 'original',
										mark: sourceIcon(theme.scheme, note),
										name: 'Open Original'
									})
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
