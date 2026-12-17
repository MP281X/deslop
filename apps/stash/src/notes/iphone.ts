import {Array, Function, Number, Option, Predicate, Result, String, pipe} from 'effect'

import {NOT_FOUND} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import {TITLE_AND_ICON, swipeRow} from '@deslop/components/native/commands'
import {text} from '@deslop/components/native/grouped'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import type {FontWeight, TextStyle} from '@deslop/components/native/modifiers'
import {
	MONO_LINE,
	chipFlow,
	linkRow,
	list,
	row,
	rowAction,
	section,
	statusChip,
	tagChip
} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {NO_SEPARATOR, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile, thumbnail} from '@deslop/components/native/tile'
import {IPHONE_MARK, iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {StashScreen} from '#app'

import type {TagName} from './contract.ts'
import {ALREADY_SAVED, READ_AGAIN, SAVED_COPY, SAVE_GONE, openOn, type libraryRow, NOTE_WORDS} from './screen.ts'
import {inlineRuns, markdownBlocks, runsText} from './shared.ts'
import type {MarkdownBlock, MarkdownRun} from './shared.ts'

import type {noteRow, shareRow} from '#home/screen.ts'
import {ADDED_RULES} from '#rules/shared.ts'
import {OFFLINE_SUMMARY} from '#saved/screen.ts'

// A row's mark slot: its lead picture or logo on the shared tile at the slot's lower leading corner, up to two more pictures stacked behind it toward the upper trailing one, so a stack, a picture and a logo start their rows' text on one edge.
const SLOT = 34
const SHIFT = 3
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

// The fixed slot every save, tag and share row leads with, so their titles align.
function slot(...children: readonly ReturnType<typeof system.Stack<never>>[]) {
	return system
		.Overlay<never>()
		.prop('modifiers', [Modifier.cases.frame.make({height: Option.some(SLOT), width: Option.some(SLOT)}), HIDDEN])
		.children(...children)
}

// One tile of a stack, `depth` behind its lead, fainter the further back it sits.
function stacked(child: ReturnType<typeof kept>, depth: number) {
	return system
		.Stack<never>()
		.key(`depth:${depth}`)
		.prop('modifiers', [
			Modifier.cases.offset.make({x: Number.decrement(depth) * SHIFT, y: (1 - depth) * SHIFT}),
			Modifier.cases.opacity.make({value: 1 - depth * 0.25})
		])
		.children(child)
}

// A picture of a stack at the tile's size over what stands in its place: the lead's logo, or the tile's colour behind it.
function tile(
	screen: StashScreen,
	theme: Theme,
	key: Option.Option<string>,
	logo: Option.Option<Parameters<typeof LogoTile<never>>[1]>
) {
	const size = Modifier.cases.frame.make({height: Option.some(IPHONE_MARK.size), width: Option.some(IPHONE_MARK.size)})

	return kept(
		screen,
		key,
		Option.match(logo, {
			onNone: () =>
				system
					.Stack<never>()
					.prop('modifiers', [
						size,
						Modifier.cases.background.make({
							cornerRadius: Option.some(IPHONE_MARK.radius),
							shape: Option.some('roundedRectangle'),
							style: iphonePalettes[theme.scheme].tile
						}),
						HIDDEN
					]),
			onSome: found => system.Stack<never>().prop('modifiers', [size, HIDDEN]).children(LogoTile<never>(system, found))
		}),
		file =>
			thumbnail<never>(system, file, {height: IPHONE_MARK.size, radius: IPHONE_MARK.radius, width: IPHONE_MARK.size})
	)
}

// A save's or a tag's mark: up to three pictures stacked in the slot, the lead over its logo until it draws, each behind it over the tile's colour.
function stackMark(
	screen: StashScreen,
	theme: Theme,
	keys: readonly string[],
	logo: Parameters<typeof LogoTile<never>>[1]
) {
	return slot(
		...pipe(
			keys,
			Array.drop(1),
			Array.map((key, index) => stacked(tile(screen, theme, Option.some(key), Option.none()), Number.increment(index))),
			Array.reverse
		),
		stacked(tile(screen, theme, Array.head(keys), Option.some(logo)), 0)
	)
}

function saveMark(screen: StashScreen, theme: Theme, note: ReturnType<typeof noteRow>) {
	return stackMark(screen, theme, screen.stack(note), {
		...note.mark,
		scheme: theme.scheme,
		tint: iphonePalettes[theme.scheme].ink2
	})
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

// A tag: its newest saves' pictures stacked over the tag's mark, opening its rules.
export function tagRow(
	screen: StashScreen,
	theme: Theme,
	found: {readonly previews: readonly ReturnType<typeof noteRow>[]; readonly tag: TagName},
	id: string
) {
	const mark = stackMark(
		screen,
		theme,
		pipe(
			found.previews,
			Array.filterMap(preview => Result.fromOption(screen.picture(preview), Function.constVoid)),
			Array.take(3)
		),
		{scheme: theme.scheme, symbol: 'tag', tint: iphonePalettes[theme.scheme].ink2}
	)
	const match = Option.isSome(screen.home.results) ? screen.matchText : undefined
	return row<never>(system, theme, {id, mark, match, name: found.tag})
}

// A saved note under a tag's rules: the whole row opens the saved article, its age under its title; a swipe or a long press asks before deleting it, as the saves list and the web ask.
export function noteLink(
	screen: StashScreen,
	theme: Theme,
	note: ReturnType<typeof noteRow>,
	key: string,
	tag: TagName
) {
	const pending = Array.contains(screen.waiting, note.id)
	return swipeRow<never>(system, {
		actions: screen.canCapture ? [deleteControl(`ask:${note.id}`)] : [],
		choose: screen.rowChoice,
		confirmation: {
			action: 'Delete',
			asked: Option.contains(screen.deleting, note.id),
			confirm: (el, event) => screen.confirmDelete(el, event, note.id),
			dismiss: screen.dismissDelete,
			symbol: 'trash',
			title: NOTE_WORDS.delete(note.title)
		},
		content: linkRow<never>(
			system,
			theme,
			{
				id: key,
				label: `${note.title}, ${note.mark.label}, ${note.line}`,
				mark: saveMark(screen, theme, note),
				name: note.title,
				opens: 'inside',
				pending,
				subtitle: note.line
			},
			el => screen.openSource(el, 'buttonPress', note.id, tag)
		),
		id: key,
		pending
	})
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

// A share Stash has not taken: why under its name in the error ink, sent again by itself, and Delete under a swipe or a long press. One whose first upload is under way says so in its chip and has no Delete, since iOS may still deliver it.
export function unsentRow(screen: StashScreen, theme: Theme, share: ReturnType<typeof shareRow>) {
	const key = `share:${share.id}`
	const mark = slot(stacked(system.Stack<never>().children(sourceIcon(theme.scheme, share)), 0))
	if (share.sending) {
		return row<never>(system, theme, {chip: {label: share.line, state: 'progress'}, id: key, mark, name: share.title})
	}
	return swipeRow<never>(system, {
		actions: [deleteControl(`discard:${share.id}`)],
		choose: screen.rowChoice,
		content: row<never>(system, theme, {
			id: key,
			mark,
			name: share.title,
			subtitle: share.line,
			subtitleColor: iphonePalettes[theme.scheme].error
		}),
		id: key
	})
}

// A save in the list, one height whatever its state: its pictures, its title, who posted it, how many pictures it has and the day it was saved, and its state as the web's chip. A failed read says why in the error ink and offers Read again. The row opens the save, which explains the rest; a swipe or a long press deletes it, the full swipe first.
export function saveRow(screen: StashScreen, theme: Theme, note: ReturnType<typeof libraryRow>) {
	const key = `save:${note.id}`
	const pending = Array.contains(screen.waiting, note.id)
	const result = Option.isSome(screen.home.results)
	const source = String.isNonEmpty(note.byline) ? note.byline : note.mark.label
	const failed = note.status === 'failed' && note.indicator.state === 'error'
	const retry =
		note.indicator?.state === 'error'
			? [
					Control.cases.Command.make({
						id: `retry:${note.id}`,
						label: READ_AGAIN,
						symbol: Option.some('arrow.clockwise')
					})
				]
			: []
	const content = row<never>(system, theme, {
		action:
			failed && screen.canCapture
				? rowAction<never>(
						system,
						{disabled: pending, label: READ_AGAIN, spoken: NOTE_WORDS.readAgain(note.title), symbol: 'arrow.clockwise'},
						el => screen.retryNote(el, 'buttonPress', note.id)
					)
				: undefined,
		chip: note.indicator,
		id: key,
		label: pipe(
			[note.title, source, note.status === 'failed' ? note.line : '', note.indicator?.label ?? ''],
			Array.filter(String.isNonEmpty),
			Array.join(', ')
		),
		mark: saveMark(screen, theme, note),
		match: result ? screen.matchText : undefined,
		name: note.title,
		nameLines: 2,
		pending,
		subtitle:
			note.status === 'failed'
				? note.line
				: pipe([source, note.pictureCount, note.day], Array.filter(String.isNonEmpty), Array.join(' · ')),
		subtitleColor: failed ? iphonePalettes[theme.scheme].error : undefined
	})
	return swipeRow<never>(system, {
		actions: screen.canCapture ? [deleteControl(`ask:${note.id}`), ...retry] : [],
		choose: screen.rowChoice,
		confirmation: {
			action: 'Delete',
			asked: Option.contains(screen.deleting, note.id),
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

// The rules the open save added, each where it stands on its tag's page; a row opens that page.
function added(
	screen: StashScreen,
	theme: Theme,
	rules: NonNullable<Option.Option.Value<StashScreen['article']>>['rules']
) {
	return (
		Array.isReadonlyArrayNonEmpty(rules) &&
		section<never>(
			system,
			'rules',
			ADDED_RULES,
			Array.map(rules, rule =>
				linkRow<never>(
					system,
					theme,
					{
						id: `rule:${rule.key}`,
						label: `${rule.rule}, ${rule.tag}, rule ${rule.place}`,
						name: rule.rule,
						opens: 'inside',
						subtitle: rule.tag,
						subtitleMono: true,
						value: rule.place,
						wrap: true
					},
					el => screen.openTag(el, 'buttonPress', rule.tag)
				)
			)
		)
	)
}

// A saved article read whole: that it was saved before, its picture, where it is from and when it was saved, its title over its tags, each opening its rules, what Stash kept of it, the rules it added, then the post, with the original in the toolbar. While its body is on its way the summary shows, and the body lands in place.
export function article(screen: StashScreen, theme: Theme): ColumnOptions<never> {
	return Option.match(screen.article, {
		// A save that is gone says so; one a search leaves out leaves the detail empty, as the list is.
		onNone: () => ({
			content: screen.articleMissing
				? () => unavailable<never>(system, {cause: SAVE_GONE, symbol: 'questionmark.folder', title: NOT_FOUND})
				: Function.constUndefined,
			noun: 'save',
			read: screen.articleRead,
			title: ''
		}),
		onSome: found => {
			const note = found.note
			const blocks = markdownBlocks(found.body, {owner: note})
			const source = String.isNonEmpty(note.byline) ? `${note.mark.label} · ${note.byline} · ` : `${note.mark.label} · `
			const head = system
				.Column<never>()
				.prop('alignment', 'leading')
				.key('head')
				.prop('spacing', 12)
				.prop('modifiers', [Modifier.cases.rowAnchor.make({key: `head:${note.id}`}), LEADING, NO_SEPARATOR])
				.children(
					found.duplicate && statusChip<never>(system, theme.scheme, 'new', ALREADY_SAVED),
					Option.isSome(screen.picture(note)) &&
						widePicture(screen, theme, screen.picture(note), {fill: true, label: ''}),
					system
						.Column<never>()
						.prop('alignment', 'leading')
						.prop('spacing', 6)
						.children(
							system
								.Text<never>()
								// Keyed by the whole line, as SwiftUI keeps a nested Text's first words: a byline a retry brings refreshes it.
								.key(`${source}${found.saved}`)
								.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('footnote')}), SECONDARY])
								.children(text(source), text(found.saved, [MONO_LINE])),
							text(note.title, [
								Modifier.cases.font.make({textStyle: Option.some('title3'), weight: Option.some('bold')})
							]),
							Array.isReadonlyArrayNonEmpty(found.tags) &&
								chipFlow<never>(
									Array.map(found.tags, tag =>
										tagChip<never>(system, theme.scheme, {label: tag, spoken: `Open ${tag}`}, el =>
											screen.openTag(el.key(`tag:${tag}`), 'buttonPress', tag)
										)
									)
								).key('tags'),
							String.isNonEmpty(note.description) &&
								text(note.description, [Modifier.cases.font.make({textStyle: Option.some('body')})]),
							found.summaryOnly && text(OFFLINE_SUMMARY, [SECONDARY])
						)
				)
			const body = Array.map(blocks, (block, index) =>
				articleBlock(screen, block, index, note, theme).key(`body:${index}`)
			)
			return {
				accessory: Option.isSome(note.link)
					? screen.openNote(
							system
								.Button<never>()
								.key('original')
								.prop('label', openOn(note.mark.label))
								.prop('systemImage', 'arrow.up.right')
								// The rules' reader draws it in its own bar, which would show the symbol alone.
								.prop('modifiers', [TITLE_AND_ICON]),
							'buttonPress',
							note.id
						)
					: undefined,
				content: () =>
					list<never>(system, {
						key: `article:${note.id}`,
						rows: [
							section<never>(system, 'article', '', [head, failure(screen, theme, note)]),
							added(screen, theme, found.rules),
							section<never>(system, 'body', '', body)
						]
					}),
				noun: 'save',
				place: `stash:${screen.accountGeneration}:save:${note.id}`,
				read: screen.articleRead,
				title: '',
				// The summary and what is kept stand while the body is read, so it lands in place.
				waiting: () =>
					list<never>(system, {
						key: `article:${note.id}`,
						rows: [
							section<never>(system, 'article', '', [head, failure(screen, theme, note)]),
							added(screen, theme, found.rules)
						]
					})
			}
		}
	})
}
