import {Array, Function, Number, Option, Predicate, String, Struct, pipe} from 'effect'

import {DELETE, deleteItem} from '@deslop/components/components'
import {NOT_FOUND} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import type {ToolbarAction} from '@deslop/components/model'
import {swipeRow} from '@deslop/components/native/commands'
import {confirmFrom} from '@deslop/components/native/confirmation'
import {text} from '@deslop/components/native/grouped'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import type {FontWeight, TextStyle} from '@deslop/components/native/modifiers'
import {chipFlow, list, row, rowAction, section, statusChip, tagChip} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {NO_SEPARATOR, packageView, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {thumbnail} from '@deslop/components/native/tile'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {APP_TINTS, IPHONE_MARK, iphonePalettes} from '@deslop/components/tokens'

import type {StashScreen} from '#app'

import {DELETE_IMPACT, NOTE_GONE, NOTE_WORDS, READ_AGAIN, MORE, filterBy, openOn, type libraryRow} from './screen.ts'
import {inlineRuns, markdownBlocks, pictureGroups, runsText} from './shared.ts'
import type {InlinePicture, MarkdownBlock, MarkdownRun} from './shared.ts'

import type {noteRow, shareRow} from '#home/screen.ts'
import {OFFLINE_SUMMARY, noteRowId} from '#saved/screen.ts'

// The height of a picture across the reader.
const WIDE = 200
// A row's picture: one square, inside a two-line row's height.
const THUMBNAIL = 40
// A source's logo tile at the head of a row's line, the height of its words.
const LOGO = 18
// The new mark's size, small enough to stay quiet beside a headline.
const FRESH = 8
// What VoiceOver says first of a row the new mark sets apart.
const NEW = 'New'

// The gap between a grid's tiles.
const GRID_GAP = 4

// The viewer's props, by the names Swift reads.
type PhotoViewerEncoded = {
	readonly alts?: readonly string[]
	readonly files?: readonly string[]
	readonly index?: number
	readonly keys?: readonly string[]
}

// Stash's own viewer, which reports `close` when it is dismissed and `turn` with the picture's key when a swipe shows another.
const photoViewer = packageView<PhotoViewerEncoded>(
	'PhotoViewerView',
	{
		topClose: (node, payload: unknown, host) => host.fire(node, 'close', payload),
		topTurn: (node, payload: unknown, host) => host.fire(node, 'turn', payload)
	},
	'StashNative'
)

const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})
const LEADING = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})

// A row's new mark: one small dot in Stash's quiet tint while the note is from the last day, the same slot left empty otherwise.
function freshMark(theme: Theme, options: {readonly fresh: boolean}) {
	return system
		.Image<never>()
		.prop('systemName', 'circle.fill')
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('caption2')}),
			Modifier.cases.imageScale.make({scale: 'small'}),
			Modifier.cases.foregroundStyle.make({style: APP_TINTS.stash[theme.scheme]}),
			Modifier.cases.frame.make({width: Option.some(FRESH)}),
			Modifier.cases.opacity.make({value: options.fresh ? 1 : 0}),
			HIDDEN
		])
}

// Where a note is from, at the head of its row's line: the platform's or site's logo on a small tile, dark under a white logo in light mode, or its kind's symbol.
function sourceLogo(theme: Theme, note: Pick<ReturnType<typeof noteRow>, 'mark'>) {
	const backed = Predicate.hasProperty(note.mark, 'pale') && note.mark.pale && theme.scheme === 'light'
	return system
		.Stack<never>()
		.prop('modifiers', [
			Modifier.cases.frame.make({height: Option.some(LOGO), width: Option.some(LOGO)}),
			Modifier.cases.background.make({
				cornerRadius: Option.some(4),
				shape: Option.some('roundedRectangle'),
				style: backed ? iphonePalettes[theme.scheme].ink : iphonePalettes[theme.scheme].tile
			}),
			HIDDEN
		])
		.children(
			Predicate.hasProperty(note.mark, 'source')
				? system.sourceImage<never>(note.mark.source, [
						Modifier.cases.frame.make({height: Option.some(LOGO - 6), width: Option.some(LOGO - 6)}),
						HIDDEN
					])
				: system
						.Image<never>()
						.prop('systemName', note.mark.symbol)
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('caption2')}),
							Modifier.cases.imageScale.make({scale: 'small'}),
							Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme].ink2}),
							HIDDEN
						])
		)
}

// What stands in a picture's box fills it exactly, whatever its own shape.
const FILL_FRAME = [
	Modifier.cases.frame.make({maxWidth: Option.some(Infinity), minWidth: Option.some(0)}),
	Modifier.cases.frame.make({maxHeight: Option.some(Infinity), minHeight: Option.some(0)})
]

// A picture at one size whatever it holds, the tile's colour while it loads and after it fails, so the words under it never move: across the column at one height, or a grid's tile at its shape. A tile fills it, cropped; the note's own picture and one alone in its words fit whole.
function framedPicture(
	screen: StashScreen,
	theme: Theme,
	key: Option.Option<string>,
	options: {readonly fill: boolean; readonly frame: readonly Modifier[]}
) {
	// The frame is the outer box's alone, and what stands in it fills exactly that box: a picture that fills, taller than its tile, is cropped to the tile instead of growing it.
	// The tile's colour stands in the picture's place while it loads and after it fails; the file, once the device keeps it, is asked for when the place comes on screen.
	const place = system
		.Stack<never>()
		.prop('modifiers', [
			...FILL_FRAME,
			Modifier.cases.background.make({
				cornerRadius: Option.some(IPHONE_MARK.radius),
				shape: Option.some('roundedRectangle'),
				style: iphonePalettes[theme.scheme].tile
			}),
			HIDDEN
		])
	return Option.match(key, {
		onNone: () => system.Stack<never>().prop('modifiers', options.frame).children(place),
		onSome: found =>
			Option.match(screen.thumbnail(found), {
				onNone: () =>
					screen.loadPicture(
						system
							.Stack<never>()
							.key(`wait:${found}`)
							.prop('modifiers', [...options.frame, Modifier.cases.onAppear.make({})])
							.children(place),
						'globalEvent',
						found
					),
				onSome: file =>
					system
						.Overlay<never>()
						.key(found)
						.prop('modifiers', options.frame)
						.children(
							place,
							screen.pictureFailed(
								system.sourceImage<never>(
									file,
									[
										...FILL_FRAME,
										Modifier.cases.clipped.make({}),
										Modifier.cases.cornerRadius.make({radius: IPHONE_MARK.radius}),
										HIDDEN
									],
									{fill: options.fill}
								),
								'error',
								found
							)
						)
			})
	})
}

// Expo's frame drops a flexible width beside a fixed height, so the width is its own frame: a wide picture that fills is cropped to the column instead of widening it.
const WIDE_FRAME = [
	Modifier.cases.frame.make({height: Option.some(WIDE)}),
	Modifier.cases.frame.make({maxWidth: Option.some(Infinity), minWidth: Option.some(0)})
]
// A grid's tile: half the column's width, four by three, its box set before its picture loads.
const TILE_FRAME = [
	Modifier.cases.frame.make({maxWidth: Option.some(Infinity), minWidth: Option.some(0)}),
	Modifier.cases.aspectRatio.make({contentMode: 'fit', ratio: Option.some(4 / 3)})
]

// A picture a tap opens in the viewer, named for VoiceOver by what it shows.
function openable(screen: StashScreen, src: string, alt: string, content: ReturnType<typeof framedPicture>) {
	return screen.viewPicture(
		system
			.Button<never>()
			.key(`open:${src}`)
			.prop('modifiers', [
				Modifier.cases.buttonStyle.make({style: 'plain'}),
				// A picture that fills draws past its tile before the crop: the tap and VoiceOver keep to the tile.
				Modifier.cases.contentShape.make({shape: 'rectangle'}),
				Modifier.cases.accessibilityLabel.make({label: NOTE_WORDS.openPicture(alt)})
			])
			.children(content),
		'buttonPress',
		src
	)
}

// Pictures standing together in the note's words: two or more as one grid, two across, so a post's four photos fit one screen; one alone across the column, whole. A picture that cannot load gives way to its alt text, in its tile's place within a grid, so nothing under it moves.
function pictureSet(screen: StashScreen, theme: Theme, pictures: readonly InlinePicture[]) {
	if (pictures.length < 2) {
		return system
			.Column<never>()
			.prop('alignment', 'leading')
			.prop('spacing', 8)
			.children(
				...Array.map(pictures, found =>
					screen.pictureUnavailable(found.src)
						? text(found.alt, [SECONDARY]).key(found.src)
						: openable(
								screen,
								found.src,
								found.alt,
								framedPicture(screen, theme, Option.some(found.src), {fill: false, frame: WIDE_FRAME})
							)
				)
			)
	}
	return system
		.Column<never>()
		.prop('spacing', GRID_GAP)
		.children(
			...pipe(
				pictures,
				Array.chunksOf(2),
				Array.map((pair, at) =>
					system
						.Stack<never>()
						.key(`${at}`)
						.prop('spacing', GRID_GAP)
						.children(
							...Array.map(pair, found =>
								screen.pictureUnavailable(found.src)
									? system
											.Overlay<never>()
											.key(found.src)
											.children(
												framedPicture(screen, theme, Option.none(), {fill: true, frame: TILE_FRAME}),
												text(found.alt, [SECONDARY, Modifier.cases.padding.make({all: Option.some(8)})])
											)
									: openable(
											screen,
											found.src,
											found.alt,
											framedPicture(screen, theme, Option.some(found.src), {fill: true, frame: TILE_FRAME})
										)
							),
							// A last picture alone keeps a tile's width, its neighbour's place left empty.
							pair.length === 1 && system.Stack<never>().prop('modifiers', [...TILE_FRAME, HIDDEN])
						)
				)
			)
		)
}

// The open note's pictures over everything, as Photos shows them: one at a time on black, a swipe turning to the next, a pinch or double tap zooming in, a swipe down or ✕ closing it. It opens on the picture tapped and keeps the one shown across a fold.
export function pictureViewer(screen: StashScreen) {
	return Option.getOrUndefined(
		Option.map(screen.viewer, viewer =>
			screen.turnPicture(
				screen.closeViewer(
					photoViewer<never>()
						.key('viewer')
						.prop('keys', Array.map(viewer.pictures, Struct.get('src')))
						.prop(
							'files',
							Array.map(viewer.pictures, found => Option.getOrElse(screen.thumbnail(found.src), Function.constant('')))
						)
						.prop('alts', Array.map(viewer.pictures, Struct.get('alt')))
						.prop('index', viewer.index),
					'close'
				),
				'turn'
			)
		)
	)
}

// Why a note's read stopped, its state and Read again, in the open note; a failed read keeps Read again apart from the link to the original, so each tap has one effect. While the read Read again started runs, the chip says Reading and Read again stays in its place, disabled, over the same reason, so nothing under it moves.
function failure(screen: StashScreen, theme: Theme, note: ReturnType<typeof libraryRow>) {
	if (Predicate.isUndefined(note.indicator)) return undefined
	const rereading = Array.contains(screen.rereading, note.id)
	const pending = rereading || Array.contains(screen.waiting, note.id) || note.indicator.state !== 'error'
	return system
		.Column<never>()
		.key('failure')
		.prop('alignment', 'leading')
		.prop('spacing', 6)
		.prop('modifiers', [LEADING, NO_SEPARATOR, Modifier.cases.rowAnchor.make({key: `failure:${note.id}`})])
		.children(
			system
				.Stack<never>()
				.prop('spacing', 8)
				.children(
					statusChip<never>(system, theme.scheme, note.indicator.state, note.indicator.label),
					system.Spacer<never>().prop('minLength', 0),
					screen.canCapture &&
						(note.indicator.state === 'error' || rereading || note.status === 'failed') &&
						rowAction<never>(
							system,
							{
								disabled: pending,
								label: READ_AGAIN,
								spoken: NOTE_WORDS.readAgain(note.title),
								symbol: 'arrow.clockwise'
							},
							el => screen.retryNote(el, 'buttonPress', note.id)
						)
				),
			String.isNonEmpty(note.reason) &&
				text(note.reason, [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY])
		)
}

// What trails a note row. In what needs a look, Read again, disabled while the read it started runs or the scheduler will read it again. Elsewhere, the note's picture at one square size, with the tile's colour standing in while it loads so the row never changes height. The file is asked for when the row comes on screen, and a note without a picture gives its headline the width.
function rowEnd(
	screen: StashScreen,
	theme: Theme,
	note: ReturnType<typeof libraryRow>,
	options: {readonly look: boolean}
) {
	const rereading = Array.contains(screen.rereading, note.id)
	const error = note.indicator?.state === 'error'
	// A failed read the scheduler will try again keeps Read again in place, disabled, as the web row does.
	if (options.look && (error || rereading || note.status === 'failed') && screen.canCapture) {
		return rowAction<never>(
			system,
			{
				disabled: Array.contains(screen.waiting, note.id) || rereading || !error,
				label: READ_AGAIN,
				spoken: NOTE_WORDS.readAgain(note.title),
				symbol: 'arrow.clockwise'
			},
			el => screen.retryNote(el, 'buttonPress', note.id)
		)
	}
	const frame = Modifier.cases.frame.make({height: Option.some(THUMBNAIL), width: Option.some(THUMBNAIL)})
	const place = system
		.Stack<never>()
		.prop('modifiers', [
			frame,
			Modifier.cases.background.make({
				cornerRadius: Option.some(IPHONE_MARK.radius),
				shape: Option.some('roundedRectangle'),
				style: iphonePalettes[theme.scheme].tile
			}),
			HIDDEN
		])
	return Option.getOrUndefined(
		Option.map(screen.picture(note), found =>
			Option.match(screen.thumbnail(found), {
				onNone: () =>
					screen.loadPicture(
						system
							.Stack<never>()
							.key(`wait:${found}`)
							.prop('modifiers', [Modifier.cases.onAppear.make({})])
							.children(place),
						'globalEvent',
						found
					),
				onSome: file =>
					system
						.Overlay<never>()
						.key(found)
						.children(
							place,
							screen.pictureFailed(
								thumbnail<never>(system, file, {height: THUMBNAIL, radius: IPHONE_MARK.radius, width: THUMBNAIL}),
								'error',
								found
							)
						)
			})
		)
	)
}

// A note row's line under its headline: its source's logo, then its state word in the state's ink and why, or where it is from and when it was saved, as `lena.makes · 2 h`, so its picture alone trails the row.
function sourceLine(theme: Theme, note: ReturnType<typeof libraryRow>) {
	const error = note.indicator?.state === 'error'
	const state = String.isEmpty(note.state) ? note.detail : note.state
	const detail = pipe(
		[String.isEmpty(note.state) ? '' : note.detail, String.isEmpty(note.state) ? note.figure : ''],
		Array.filter(String.isNonEmpty),
		Array.map(part => ` · ${part}`),
		Array.join('')
	)
	return system
		.Stack<never>()
		.prop('spacing', 6)
		.children(
			sourceLogo(theme, note),
			system
				.Text<never>()
				.key(`${note.indicator?.state ?? 'quiet'}:${state}:${detail}`)
				.prop('modifiers', [
					Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
					Modifier.cases.lineLimit.make({limit: 1})
				])
				.children(
					system
						.Text<never>()
						.prop('text', state)
						.prop('modifiers', [
							error ? Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme].error}) : SECONDARY
						]),
					String.isNonEmpty(detail) && system.Text<never>().prop('text', detail).prop('modifiers', [SECONDARY])
				)
		)
}

// A share Stash has not taken: its state word in the error ink and why after it, sent again by itself, and Delete under a swipe or a long press. One whose first upload is under way reads `Sending` and has no Delete, since iOS may still deliver it.
export function unsentRow(screen: StashScreen, theme: Theme, share: ReturnType<typeof shareRow>) {
	const key = `share:${share.id}`
	const mark = freshMark(theme, {fresh: false})
	if (share.sending) {
		return row<never>(system, theme, {id: key, mark, name: share.title, role: 'fact', subtitle: share.line})
	}
	return swipeRow<never>(system, {
		actions: [deleteItem(`discard:${share.id}`, {disabled: false})],
		choose: screen.rowChoice,
		content: row<never>(system, theme, {
			id: key,
			mark,
			name: share.title,
			role: 'fact',
			subtitle: share.line,
			subtitleColor: iphonePalettes[theme.scheme].error
		}),
		id: key
	})
}

// A note in the list as a digest sets it, one height whatever its state: the new mark while it is from the last day and its source's logo, its headline, where it is from with its state word first in the state's ink, its picture at one square size and when it was saved trailing. In what needs a look, Read again stands in that place, and stays there, disabled, while the read it started runs. The row opens the note; a swipe or a long press deletes it, the full swipe first, or opens its original.
export function noteListRow(
	screen: StashScreen,
	theme: Theme,
	note: ReturnType<typeof libraryRow>,
	options: {readonly look?: boolean} = {}
) {
	const key = noteRowId(note.id)
	const pending = Array.contains(screen.waiting, note.id)
	// Read again stays out of the swipe where the row already shows it.
	const retry =
		note.indicator?.state === 'error' && options.look !== true
			? [
					Control.cases.Command.make({
						id: `retry:${note.id}`,
						label: READ_AGAIN,
						symbol: Option.some('arrow.clockwise')
					})
				]
			: []
	const original = Option.match(note.link, {
		onNone: () => [],
		onSome: () => [
			Control.cases.Command.make({
				id: `open:${note.id}`,
				label: openOn(note.mark.label),
				symbol: Option.some('arrow.up.right')
			})
		]
	})
	const content = row<never>(system, theme, {
		action: rowEnd(screen, theme, note, {look: options.look === true}),
		figures: sourceLine(theme, note),
		id: key,
		label: pipe(
			[note.fresh ? NEW : '', note.title, note.line, note.figure],
			Array.filter(String.isNonEmpty),
			Array.join(', ')
		),
		// The new mark in a slot every row keeps, so the headlines start on one edge, as Mail marks what is unread.
		mark: freshMark(theme, {fresh: note.fresh}),
		match: Option.isSome(screen.home.results) ? screen.matchText : undefined,
		name: note.title,
		nameLines: 2,
		pending
	})
	return swipeRow<never>(system, {
		actions: screen.canCapture ? [deleteItem(`ask:${note.id}`, {disabled: false}), ...original, ...retry] : original,
		choose: screen.rowChoice,
		confirmation: {
			action: DELETE.label,
			asked: Option.contains(screen.deleting, note.id) && screen.deletingFrom === 'row',
			confirm: (el, event) => screen.confirmDelete(el, event, note.id),
			dismiss: screen.dismissDelete,
			symbol: DELETE.symbol,
			title: NOTE_WORDS.delete(note.title)
		},
		content,
		id: key,
		pending
	})
}

function articleLine(
	runs: readonly MarkdownRun[],
	options: {
		readonly anchor?: Modifier | undefined
		readonly color?: string
		readonly textStyle?: TextStyle
		readonly weight?: FontWeight
	}
) {
	const style = options.textStyle ?? 'body'
	const base = [
		Modifier.cases.font.make({
			textStyle: Option.some(style),
			...(Predicate.isUndefined(options.weight) ? {} : {weight: Option.some(options.weight)})
		}),
		...(Predicate.isUndefined(options.color) ? [] : [Modifier.cases.foregroundStyle.make({style: options.color})]),
		LEADING,
		NO_SEPARATOR,
		// The anchor goes outermost: it sets the row's own separator, which would otherwise win over the hidden one.
		...(Predicate.isUndefined(options.anchor) ? [] : [options.anchor])
	]
	if (!Array.some(runs, run => run.bold || run.code || run.italic || Option.isSome(run.href))) {
		return text(runsText(runs), base)
	}
	return system
		.Text<never>()
		.prop('modifiers', base)
		.children(
			...Array.map(runs, run => {
				// Only re-enable SwiftUI Markdown on a parsed run. Never pass the original document to the link handler.
				const label = String.replaceAll(run.text, /[\\[\]*_`!<>]/gu, '\\$&')
				return Option.match(run.href, {
					onNone: () =>
						run.italic
							? system.Text<never>().prop('markdownEnabled', true).prop('text', `*${label}*`)
							: system.Text<never>().prop('text', run.text),
					onSome: href => {
						const url = pipe(href, String.replaceAll('(', '%28'), String.replaceAll(')', '%29'))
						return system.Text<never>().prop('markdownEnabled', true).prop('text', `[${label}](${url})`)
					}
				}).prop('modifiers', [
					Modifier.cases.font.make({
						...(run.code ? {design: Option.some('monospaced')} : {}),
						textStyle: Option.some(style),
						weight: Option.some(run.bold || options.weight === 'semibold' ? 'semibold' : 'regular')
					})
				])
			})
		)
}

function articleBlock(
	screen: StashScreen,
	block: Exclude<MarkdownBlock, {readonly kind: 'rule'}>,
	index: number,
	note: ReturnType<typeof noteRow>,
	theme: Theme
) {
	function inline(value: string, options: Parameters<typeof articleLine>[1]) {
		const groups = pictureGroups(value, note)
		if (Array.every(groups, group => Array.isReadonlyArrayEmpty(group.pictures))) {
			return articleLine(inlineRuns(value, note), options)
		}
		return system
			.Column<never>()
			.prop('alignment', 'leading')
			.prop('spacing', 8)
			.prop('modifiers', [LEADING, NO_SEPARATOR, ...Option.toArray(Option.fromUndefinedOr(options.anchor))])
			.children(
				...Array.map(groups, (group, at) =>
					(Array.isReadonlyArrayEmpty(group.pictures)
						? articleLine(group.runs, {...options, anchor: undefined})
						: pictureSet(screen, theme, group.pictures)
					).key(`${at}`)
				)
			)
	}

	const anchor = Modifier.cases.rowAnchor.make({key: `body:${note.id}:${index}`})
	if (block.kind === 'heading') {
		const style: TextStyle = block.level <= 2 ? 'title3' : 'headline'
		return inline(block.text, {anchor, textStyle: style, weight: 'semibold'})
	}
	if (block.kind === 'quote') {
		return inline(block.text, {anchor, color: iphonePalettes[theme.scheme].ink2})
	}
	if (block.kind === 'list' || block.kind === 'ordered') {
		return system
			.Column<never>()
			.prop('alignment', 'leading')
			.prop('spacing', 4)
			.prop('modifiers', [LEADING, NO_SEPARATOR, anchor])
			.children(
				// The bullet hangs beside its item, so a wrapped line starts under the words, not under the bullet.
				...Array.map(block.items, (item, at) =>
					system
						.Stack<never>()
						.key(`${at}`)
						.prop('alignment', 'firstTextBaseline')
						.prop('spacing', 8)
						.children(
							text(block.kind === 'ordered' ? `${Number.increment(at)}.` : '•', [
								Modifier.cases.font.make({textStyle: Option.some('body')}),
								SECONDARY
							]),
							inline(item, {})
						)
				)
			)
	}
	if (block.kind === 'code') {
		return text(block.text, [
			Modifier.cases.font.make({design: Option.some('monospaced'), textStyle: Option.some('subheadline')}),
			LEADING,
			NO_SEPARATOR,
			anchor
		])
	}
	return inline(block.text, {anchor})
}

// A note read whole, as a reader sets it: its headline, one line of who wrote it, where and when it was saved, its tags, its picture and gist, then the full text in the same scroll with nothing dividing it. Open on its site and More, holding Delete, stand in the bar. While its body is on its way the head shows, and the body lands in place under it.
export function article(screen: StashScreen, theme: Theme): ColumnOptions<never> {
	return Option.match(screen.article, {
		// A note that is gone says so; one a search leaves out leaves no detail, as the list says.
		onNone: () => ({
			content: screen.articleMissing
				? () => unavailable<never>(system, {cause: NOTE_GONE, symbol: STATE_SYMBOLS.missing, title: NOT_FOUND})
				: Function.constUndefined,
			read: screen.articleRead,
			title: ''
		}),
		onSome: found => {
			const note = found.note
			const blocks = Array.filter(markdownBlocks(found.body, {owner: note}), block => block.kind !== 'rule')
			const head = system
				.Column<never>()
				.prop('alignment', 'leading')
				.key('head')
				.prop('spacing', 10)
				.prop('modifiers', [LEADING, NO_SEPARATOR, Modifier.cases.rowAnchor.make({key: `head:${note.id}`})])
				.children(
					text(note.title, [
						Modifier.cases.font.make({textStyle: Option.some('title2'), weight: Option.some('bold')}),
						Modifier.cases.accessibilityAddTraits.make({traits: ['isHeader']})
					]),
					text(found.meta, [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY]),
					// Its tags in Stash's tint, each narrowing the notes to it as the rail over the list does.
					Array.isReadonlyArrayNonEmpty(found.tags) &&
						chipFlow<never>(
							Array.map(found.tags, tag =>
								tagChip<never>(
									system,
									theme.scheme,
									{label: `#${tag}`, spoken: filterBy(tag), tint: APP_TINTS.stash[theme.scheme]},
									el => screen.filter(el.key(`tag:${tag}`), 'buttonPress', Option.some(tag))
								)
							)
						).key('tags'),
					// The note's own picture, a tap from the viewer.
					Option.getOrUndefined(
						Option.map(screen.picture(note), src =>
							openable(
								screen,
								src,
								note.title,
								framedPicture(screen, theme, Option.some(src), {fill: false, frame: WIDE_FRAME})
							)
						)
					),
					String.isNonEmpty(found.gist) &&
						text(found.gist, [Modifier.cases.font.make({textStyle: Option.some('body')})]),
					found.summaryOnly && text(OFFLINE_SUMMARY, [SECONDARY])
				)
			const body = Array.map(blocks, (block, index) =>
				articleBlock(screen, block, index, note, theme).key(`body:${index}`)
			)
			const pending = Array.contains(screen.waiting, note.id)
			const original = Option.isSome(note.link)
				? [
						Control.cases.Command.make({
							id: `open:${note.id}`,
							label: openOn(note.mark.label),
							nativeSymbol: Option.some('safari'),
							symbol: Option.some('arrow.up.right')
						})
					]
				: []
			const remove = screen.canCapture ? [deleteItem(`delete:${note.id}`, {disabled: pending})] : []
			// Delete asks from the headline it names, as the system's dialog grows out of what asked.
			const asked = screen.canCapture
				? confirmFrom<never>(system, head, {
						action: DELETE.label,
						asked: Option.contains(screen.deleting, note.id) && screen.deletingFrom === 'detail',
						confirm: (el, event) => screen.confirmDelete(el, event, note.id),
						dismiss: screen.dismissDelete,
						message: DELETE_IMPACT,
						symbol: DELETE.symbol,
						title: NOTE_WORDS.delete(note.title)
					})
				: head
			const lead = section<never>(system, 'article', '', [asked, failure(screen, theme, note)])
			return {
				content: () =>
					list<never>(system, {key: `article:${note.id}`, rows: [lead, section<never>(system, 'body', '', body)]}),
				place: `stash:${screen.accountGeneration}:note:${note.id}`,
				read: screen.articleRead,
				// The bar carries only Back and the note's actions; its headline leads its text, whole.
				title: '',
				// More at the rail's end holds Open on its site, then Delete, which asks from the headline: the system's own overflow, so the rail shows its symbol in every pose. A lone action stands in the bar itself, since a menu of one is one tap too many.
				toolbar: {
					actions: Array.match([...original, ...remove], {
						onEmpty: Array.empty<ToolbarAction>,
						onNonEmpty: items =>
							items.length === 1
								? items
								: [Control.cases.Menu.make({id: 'more', items, label: MORE, symbol: Option.some('ellipsis')})]
					}),
					choose: screen.rowChoice
				},
				// The head stands while the full text is read, so it lands under it and nothing above moves.
				waiting: () => list<never>(system, {key: `article:${note.id}`, rows: [lead]})
			}
		}
	})
}
