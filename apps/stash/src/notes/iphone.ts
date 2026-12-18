import {Array, Function, Number, Option, Predicate, String, pipe} from 'effect'

import {NOT_FOUND} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import {swipeRow, titledLabel} from '@deslop/components/native/commands'
import {confirmFrom} from '@deslop/components/native/confirmation'
import {text} from '@deslop/components/native/grouped'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import type {FontWeight, TextStyle} from '@deslop/components/native/modifiers'
import {chipFlow, list, row, rowAction, section, statusChip, tagChip} from '@deslop/components/native/pane'
import type {Leaf} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {NO_SEPARATOR, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile, thumbnail} from '@deslop/components/native/tile'
import {IPHONE_MARK, iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {StashScreen} from '#app'

import {
	DELETE_IMPACT,
	NOTE,
	NOTE_GONE,
	NOTE_WORDS,
	READ_AGAIN,
	SAVED_COPY,
	TAGS,
	filterBy,
	openOn,
	type libraryRow
} from './screen.ts'
import {inlineRuns, markdownBlocks, runsText} from './shared.ts'
import type {MarkdownBlock, MarkdownRun} from './shared.ts'

import type {noteRow, shareRow} from '#home/screen.ts'
import {SECTIONS} from '#home/shared.ts'
import {OFFLINE_SUMMARY, noteRowId} from '#saved/screen.ts'

// A row's mark slot, at the shared tile's size, so a picture, a logo and a share start their rows' text on one edge.
const SLOT = 34
// The height of a picture across the reader.
const WIDE = 200

const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})
const LEADING = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})

export function sourceIcon(scheme: Scheme, note: Pick<ReturnType<typeof noteRow>, 'mark'>) {
	return LogoTile<never>(system, {...note.mark, scheme, tint: iphonePalettes[scheme].ink2})
}

// A kept picture over what stands in its place: the file once the device keeps it, asked for when the place comes on screen, and the place alone after a failed read.
function kept(
	screen: StashScreen,
	key: Option.Option<string>,
	place: ReturnType<typeof system.Stack<never>>,
	drawn: (file: string) => ReturnType<typeof system.sourceImage<never>>
) {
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
						.children(place, screen.pictureFailed(drawn(file), 'error', found))
			})
	})
}

// The fixed slot every note and share row leads with, so their titles align.
function slot(...children: readonly Leaf<never>[]) {
	return system
		.Overlay<never>()
		.prop('modifiers', [Modifier.cases.frame.make({height: Option.some(SLOT), width: Option.some(SLOT)}), HIDDEN])
		.children(...children)
}

// A picture across the column at one height whatever it holds, the tile's colour while it loads and after it fails, so the words under it never move: the save's own picture fills it, a picture in its words fits whole.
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
	return kept(
		screen,
		key,
		system
			.Stack<never>()
			.prop('modifiers', [
				...frame,
				Modifier.cases.background.make({
					cornerRadius: Option.some(IPHONE_MARK.radius),
					shape: Option.some('roundedRectangle'),
					style: iphonePalettes[theme.scheme].tile
				}),
				HIDDEN
			]),
		file =>
			system.sourceImage<never>(
				file,
				[
					...frame,
					Modifier.cases.clipped.make({}),
					Modifier.cases.cornerRadius.make({radius: IPHONE_MARK.radius}),
					String.isEmpty(options.label) ? HIDDEN : Modifier.cases.accessibilityLabel.make({label: options.label})
				],
				{fill: options.fill}
			)
	)
}

// Delete, red with the system's trash, under a row's swipe and long press.
function deleteControl(id: string) {
	return Control.cases.Command.make({destructive: true, id, label: 'Delete', symbol: Option.some('trash')})
}

// Why a save's read stopped, its state and Read again, in the open save; a failed read keeps Read again apart from the link to the original, so each tap has one effect.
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
	const mark = slot(sourceIcon(theme.scheme, share))
	if (share.sending) {
		return row<never>(system, theme, {id: key, mark, name: share.title, role: 'fact', subtitle: share.line})
	}
	return swipeRow<never>(system, {
		actions: [deleteControl(`discard:${share.id}`)],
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

// A note in the list, one height whatever its state: its picture or source, its title, its line with its state word first in the state's ink, and when it was saved trailing. In what needs a look, Read again stands in that place. The row opens the note; a swipe or a long press deletes it, the full swipe first, or opens its original.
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
		label: pipe([note.title, note.line, note.figure], Array.filter(String.isNonEmpty), Array.join(', ')),
		// Its picture in the slot over its source's logo until it draws, and the logo alone without one.
		mark: slot(
			kept(
				screen,
				screen.picture(note),
				system
					.Stack<never>()
					.prop('modifiers', [
						Modifier.cases.frame.make({height: Option.some(IPHONE_MARK.size), width: Option.some(IPHONE_MARK.size)}),
						HIDDEN
					])
					.children(
						LogoTile<never>(system, {...note.mark, scheme: theme.scheme, tint: iphonePalettes[theme.scheme].ink2})
					),
				file =>
					thumbnail<never>(system, file, {
						height: IPHONE_MARK.size,
						radius: IPHONE_MARK.radius,
						width: IPHONE_MARK.size
					})
			)
		),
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
		actions: screen.canCapture ? [deleteControl(`ask:${note.id}`), ...original, ...retry] : original,
		choose: screen.rowChoice,
		confirmation: {
			action: 'Delete',
			asked: Option.contains(screen.deleting, note.id) && screen.deletingFrom === 'row',
			confirm: (el, event) => screen.confirmDelete(el, event, note.id),
			dismiss: screen.dismissDelete,
			symbol: 'trash',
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

// A saved article read whole: that it was saved before, its picture, where it is from and when it was saved, its title over its tags, each opening its rules, what Stash kept of it, the rules it added, then the post, with the original in the toolbar. While its body is on its way the summary shows, and the body lands in place.
export function article(screen: StashScreen, theme: Theme): ColumnOptions<never> {
	return Option.match(screen.article, {
		// A note that is gone says so; one a search leaves out leaves no detail, as the list says.
		onNone: () => ({
			content: screen.articleMissing
				? () => unavailable<never>(system, {cause: NOTE_GONE, symbol: SECTIONS[0].symbol, title: NOT_FOUND})
				: Function.constUndefined,
			noun: 'note',
			read: screen.articleRead,
			title: NOTE
		}),
		onSome: found => {
			const note = found.note
			const blocks = markdownBlocks(found.body, {owner: note})
			const head = system
				.Column<never>()
				.prop('alignment', 'leading')
				.key('head')
				.prop('spacing', 12)
				.prop('modifiers', [Modifier.cases.rowAnchor.make({key: `head:${note.id}`}), LEADING, NO_SEPARATOR])
				.children(
					text(note.title, [Modifier.cases.font.make({textStyle: Option.some('title3'), weight: Option.some('bold')})]),
					Option.isSome(screen.picture(note)) &&
						widePicture(screen, theme, screen.picture(note), {fill: true, label: ''}),
					String.isNonEmpty(found.gist) &&
						text(found.gist, [Modifier.cases.font.make({textStyle: Option.some('body')})]),
					found.summaryOnly && text(OFFLINE_SUMMARY, [SECONDARY])
				)
			const body = Array.map(blocks, (block, index) =>
				articleBlock(screen, block, index, note, theme).key(`body:${index}`)
			)
			// Its tags at the end, as on the web, each filtering the notes by it.
			const tags =
				Array.isReadonlyArrayNonEmpty(found.tags) &&
				section<never>(system, 'tags', TAGS, [
					chipFlow<never>(
						Array.map(found.tags, tag =>
							tagChip<never>(system, theme.scheme, {label: `#${tag}`, spoken: filterBy(tag)}, el =>
								screen.applyTag(el.key(`tag:${tag}`), 'buttonPress', tag)
							)
						)
					)
						.key('tags')
						.prop('modifiers', [LEADING, NO_SEPARATOR])
				])
			const lead = section<never>(system, 'article', '', [head, failure(screen, theme, note)])
			return {
				// Open and Delete at the bar's end, the same place as on the web.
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
									.children(titledLabel<never>(system, openOn(note.mark.label), Option.some('arrow.up.right'))),
								'buttonPress',
								note.id
							),
						screen.canCapture &&
							confirmFrom<never>(
								system,
								screen.askDelete(
									system
										.Button<never>()
										.key('delete')
										.prop('buttonRole', 'destructive')
										.prop('modifiers', [
											Modifier.cases.accessibilityLabel.make({label: 'Delete'}),
											Modifier.cases.disabled.make({disabled: Array.contains(screen.waiting, note.id)})
										])
										.children(titledLabel<never>(system, 'Delete', Option.some('trash'))),
									'buttonPress',
									note.id
								),
								{
									action: 'Delete',
									asked: Option.contains(screen.deleting, note.id) && screen.deletingFrom === 'detail',
									confirm: (el, event) => screen.confirmDelete(el, event, note.id),
									dismiss: screen.dismissDelete,
									message: DELETE_IMPACT,
									symbol: 'trash',
									title: NOTE_WORDS.delete(note.title)
								}
							)
					),
				content: () =>
					list<never>(system, {
						key: `article:${note.id}`,
						rows: [lead, section<never>(system, 'body', '', body), tags]
					}),
				noun: 'note',
				place: `stash:${screen.accountGeneration}:note:${note.id}`,
				read: screen.articleRead,
				subtitle: pipe(
					[note.mark.label, note.byline, found.saved],
					Array.filter(String.isNonEmpty),
					Array.dedupe,
					Array.join(' · ')
				),
				// The column is titled as it is from its first frame, whatever note it shows; the note's own title leads its text, whole.
				title: NOTE,
				// The gist and what is kept stand while the full text is read, so it lands under them and nothing above moves.
				waiting: () => list<never>(system, {key: `article:${note.id}`, rows: [lead, tags]})
			}
		}
	})
}
