import {Array, Function, Number, Option, Predicate, String, pipe} from 'effect'

import {DELETE, deleteItem} from '@deslop/components/components'
import {NOT_FOUND} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import {swipeRow, titledLabel} from '@deslop/components/native/commands'
import {confirmFrom} from '@deslop/components/native/confirmation'
import {text} from '@deslop/components/native/grouped'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import type {FontWeight, TextStyle} from '@deslop/components/native/modifiers'
import {chipFlow, list, row, rowAction, section, statusChip, tagChip} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {NO_SEPARATOR, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {APP_TINTS, IPHONE_MARK, iphonePalettes} from '@deslop/components/tokens'

import type {StashScreen} from '#app'

import {
	DELETE_IMPACT,
	NOTE_GONE,
	NOTE_WORDS,
	READ_AGAIN,
	MORE,
	SAVED_COPY,
	filterBy,
	openOn,
	type libraryRow
} from './screen.ts'
import {inlineRuns, markdownBlocks, runsText} from './shared.ts'
import type {MarkdownBlock, MarkdownRun} from './shared.ts'

import type {noteRow, shareRow} from '#home/screen.ts'
import {OFFLINE_SUMMARY, noteRowId} from '#saved/screen.ts'

// The height of a picture across the reader.
const WIDE = 200
// The new mark's size, small enough to stay quiet beside a headline.
const FRESH = 8
// What VoiceOver says first of a row the new mark sets apart.
const NEW = 'New'

const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})
const LEADING = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})

// A row's new mark: one small filled dot in the label colour while the note is from the last day, the same slot left empty otherwise.
function freshMark(theme: Theme, options: {readonly fresh: boolean}) {
	return system
		.Image<never>()
		.prop('systemName', 'circle.fill')
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('caption2')}),
			Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme].new}),
			Modifier.cases.frame.make({width: Option.some(FRESH)}),
			Modifier.cases.opacity.make({value: options.fresh ? 1 : 0}),
			HIDDEN
		])
}

// A picture across the column at one height whatever it holds, the tile's colour while it loads and after it fails, so the words under it never move: the note's own picture fills it, a picture in its words fits whole.
function widePicture(
	screen: StashScreen,
	theme: Theme,
	key: Option.Option<string>,
	options: {readonly fill: boolean; readonly label: string}
) {
	// Expo's frame drops a flexible width beside a fixed height, so the width is its own frame: a wide picture that fills is cropped to the column instead of widening it.
	const frame = [
		Modifier.cases.frame.make({height: Option.some(WIDE)}),
		Modifier.cases.frame.make({maxWidth: Option.some(Infinity), minWidth: Option.some(0)})
	]
	// The tile's colour stands in the picture's place while it loads and after it fails; the file, once the device keeps it, is asked for when the place comes on screen.
	const place = system
		.Stack<never>()
		.prop('modifiers', [
			...frame,
			Modifier.cases.background.make({
				cornerRadius: Option.some(IPHONE_MARK.radius),
				shape: Option.some('roundedRectangle'),
				style: iphonePalettes[theme.scheme].tile
			}),
			HIDDEN
		])
	return Option.match(key, {
		onNone: () => place,
		onSome: found =>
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
								system.sourceImage<never>(
									file,
									[
										...frame,
										Modifier.cases.clipped.make({}),
										Modifier.cases.cornerRadius.make({radius: IPHONE_MARK.radius}),
										String.isEmpty(options.label)
											? HIDDEN
											: Modifier.cases.accessibilityLabel.make({label: options.label})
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

// Why a note's read stopped, its state and Read again, in the open note; a failed read keeps Read again apart from the link to the original, so each tap has one effect.
function failure(screen: StashScreen, theme: Theme, note: ReturnType<typeof libraryRow>) {
	if (Predicate.isUndefined(note.indicator)) return undefined
	const pending = Array.contains(screen.waiting, note.id)
	return system
		.Column<never>()
		.key('failure')
		.prop('alignment', 'leading')
		.prop('spacing', 6)
		.prop('modifiers', [Modifier.cases.rowAnchor.make({key: `failure:${note.id}`}), LEADING, NO_SEPARATOR])
		.children(
			system
				.Stack<never>()
				.prop('spacing', 8)
				.children(
					statusChip<never>(system, theme.scheme, note.indicator.state, note.indicator.label),
					system.Spacer<never>().prop('minLength', 0),
					screen.canCapture &&
						note.indicator.state === 'error' &&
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
			text(note.status === 'ready' ? SAVED_COPY : note.line, [
				Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
				SECONDARY
			])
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

// A note in the list as a digest sets it, one height whatever its state: the new mark while it is from the last day, its headline, where it is from with its state word first in the state's ink, and when it was saved trailing. In what needs a look, Read again stands in that place. The row opens the note; a swipe or a long press deletes it, the full swipe first, or opens its original.
export function noteListRow(
	screen: StashScreen,
	theme: Theme,
	note: ReturnType<typeof libraryRow>,
	options: {readonly look?: boolean} = {}
) {
	const key = noteRowId(note.id)
	const pending = Array.contains(screen.waiting, note.id)
	const error = note.indicator?.state === 'error'
	const retry = error
		? [Control.cases.Command.make({id: `retry:${note.id}`, label: READ_AGAIN, symbol: Option.some('arrow.clockwise')})]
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
		action:
			options.look === true && error && screen.canCapture
				? rowAction<never>(
						system,
						{disabled: pending, label: READ_AGAIN, spoken: NOTE_WORDS.readAgain(note.title), symbol: 'arrow.clockwise'},
						el => screen.retryNote(el, 'buttonPress', note.id)
					)
				: undefined,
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
		pending,
		subtitle: String.isEmpty(note.state) ? note.detail : note.state,
		subtitleColor: error ? iphonePalettes[theme.scheme].error : undefined,
		subtitleDetail: String.isEmpty(note.state) || String.isEmpty(note.detail) ? undefined : ` · ${note.detail}`,
		value: options.look === true && error ? undefined : note.figure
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
		...(Predicate.isUndefined(options.anchor) ? [] : [options.anchor]),
		Modifier.cases.font.make({
			textStyle: Option.some(style),
			...(Predicate.isUndefined(options.weight) ? {} : {weight: Option.some(options.weight)})
		}),
		...(Predicate.isUndefined(options.color) ? [] : [Modifier.cases.foregroundStyle.make({style: options.color})]),
		LEADING,
		NO_SEPARATOR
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
	block: MarkdownBlock,
	index: number,
	note: ReturnType<typeof noteRow>,
	theme: Theme
) {
	function inline(value: string, options: Parameters<typeof articleLine>[1]) {
		const runs = inlineRuns(value, note)
		if (!Array.some(runs, run => Option.isSome(run.image))) return articleLine(runs, options)
		const groups = Array.groupWith(runs, (next, head) => Option.isNone(next.image) && Option.isNone(head.image))
		return system
			.Column<never>()
			.prop('alignment', 'leading')
			.prop('spacing', 8)
			.prop('modifiers', [...Option.toArray(Option.fromUndefinedOr(options.anchor)), LEADING, NO_SEPARATOR])
			.children(
				...Array.map(groups, (group, at) =>
					Option.match(Array.headNonEmpty(group).image, {
						onNone: () => articleLine(group, {...options, anchor: undefined}),
						onSome: picture =>
							screen.pictureUnavailable(picture.src)
								? text(picture.alt, [SECONDARY])
								: widePicture(screen, theme, Option.some(picture.src), {fill: false, label: picture.alt})
					}).key(`${at}`)
				)
			)
	}

	const anchor = Modifier.cases.rowAnchor.make({key: `body:${note.id}:${index}`})
	if (block.kind === 'rule') {
		return system
			.Stack<never>()
			.prop('modifiers', [
				anchor,
				LEADING,
				Modifier.cases.frame.make({height: Option.some(1)}),
				Modifier.cases.background.make({style: iphonePalettes[theme.scheme].hairline}),
				NO_SEPARATOR,
				HIDDEN
			])
	}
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
			.prop('modifiers', [anchor, LEADING, NO_SEPARATOR])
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
			anchor,
			Modifier.cases.font.make({design: Option.some('monospaced'), textStyle: Option.some('subheadline')}),
			LEADING,
			NO_SEPARATOR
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
				.prop('modifiers', [Modifier.cases.rowAnchor.make({key: `head:${note.id}`}), LEADING, NO_SEPARATOR])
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
					Option.isSome(screen.picture(note)) &&
						widePicture(screen, theme, screen.picture(note), {fill: true, label: ''}),
					String.isNonEmpty(found.gist) &&
						text(found.gist, [Modifier.cases.font.make({textStyle: Option.some('body')})]),
					found.summaryOnly && text(OFFLINE_SUMMARY, [SECONDARY])
				)
			const body = Array.map(blocks, (block, index) =>
				articleBlock(screen, block, index, note, theme).key(`body:${index}`)
			)
			const lead = section<never>(system, 'article', '', [head, failure(screen, theme, note)])
			const pending = Array.contains(screen.waiting, note.id)
			return {
				// Open on its site, then More with Delete, at the bar's end, as on the web; Delete asks first, from More.
				accessory: system
					.Stack<never>()
					.key('actions')
					.prop('spacing', 8)
					.children(
						Option.isSome(note.link) &&
							screen.openNote(
								system
									.Button<never>()
									.key('original')
									.prop('modifiers', [Modifier.cases.accessibilityLabel.make({label: openOn(note.mark.label)})])
									.children(titledLabel<never>(system, openOn(note.mark.label), Option.some('safari'))),
								'buttonPress',
								note.id
							),
						screen.canCapture &&
							confirmFrom<never>(
								system,
								system
									.Menu<never>()
									.key('more')
									.prop('modifiers', [Modifier.cases.accessibilityLabel.make({label: MORE})])
									.children(
										system
											.Slot<never>()
											.prop('name', 'label')
											.children(titledLabel<never>(system, MORE, Option.some('ellipsis'))),
										screen.askDelete(
											system
												.Button<never>()
												.key('delete')
												.prop('buttonRole', 'destructive')
												.prop('modifiers', [Modifier.cases.disabled.make({disabled: pending})])
												.children(titledLabel<never>(system, DELETE.label, Option.some(DELETE.symbol))),
											'buttonPress',
											note.id
										)
									),
								{
									action: DELETE.label,
									asked: Option.contains(screen.deleting, note.id) && screen.deletingFrom === 'detail',
									confirm: (el, event) => screen.confirmDelete(el, event, note.id),
									dismiss: screen.dismissDelete,
									message: DELETE_IMPACT,
									symbol: DELETE.symbol,
									title: NOTE_WORDS.delete(note.title)
								}
							)
					),
				content: () =>
					list<never>(system, {key: `article:${note.id}`, rows: [lead, section<never>(system, 'body', '', body)]}),
				place: `stash:${screen.accountGeneration}:note:${note.id}`,
				read: screen.articleRead,
				// The bar carries only Back and the note's actions; its headline leads its text, whole.
				title: '',
				// The head stands while the full text is read, so it lands under it and nothing above moves.
				waiting: () => list<never>(system, {key: `article:${note.id}`, rows: [lead]})
			}
		}
	})
}
