import {Array, Number, Option, Predicate, String, pipe} from 'effect'

import {PlatformColor} from 'react-native'

import {Control} from '@deslop/components/model'
import {swipeRow} from '@deslop/components/native/commands'
import {text} from '@deslop/components/native/grouped'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import type {FontWeight, TextStyle} from '@deslop/components/native/modifiers'
import {linkRow, list, opensMark, row, rowAction, section, stateLabel} from '@deslop/components/native/pane'
import type {ColumnLayout, ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {NO_SEPARATOR, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {StashScreen} from '#app'

import type {TagName} from './contract.ts'
import {READ_AGAIN, type libraryRow} from './screen.ts'
import {inlineRuns, markdownBlocks, runsText} from './shared.ts'
import type {MarkdownBlock, MarkdownRun} from './shared.ts'

import type {noteRow, shareRow} from '#home/screen.ts'
import {pillLines} from '#home/screen.ts'

// The side of a tag pill's previews, in points.
const PILL_ART = 16

const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})
// A tag pill's surface, opaque so its previews' rings match it.
const PILL_SURFACE = PlatformColor('tertiarySystemGroupedBackground')

export function sourceIcon(scheme: Scheme, note: Pick<ReturnType<typeof noteRow>, 'mark'>) {
	return LogoTile<never>(system, {...note.mark, scheme, tint: iphonePalettes[scheme].ink2})
}

function square(side: number) {
	return Modifier.cases.frame.make({height: Option.some(side), width: Option.some(side)})
}

// The mark stays put while the file is requested and decoded, including after a failed read.
function sourceArt(note: ReturnType<typeof noteRow>, side: number) {
	return system
		.Stack<never>()
		.prop('modifiers', [
			square(side),
			Modifier.cases.background.make({
				cornerRadius: Option.some(8),
				shape: Option.some('roundedRectangle'),
				style:
					Predicate.hasProperty(note.mark, 'pale') && note.mark.pale
						? iphonePalettes.dark.group
						: PlatformColor('systemGray5')
			}),
			HIDDEN
		])
		.children(
			Predicate.hasProperty(note.mark, 'source')
				? system.sourceImage<never>(note.mark.source, [square(18)])
				: system
						.Image<never>()
						.prop('systemName', note.mark.symbol)
						.prop('modifiers', [Modifier.cases.font.make({size: Option.some(18)}), SECONDARY])
		)
}

// Keep a fixed frame while the image arrives, including across a fold.
function noteMark(
	screen: StashScreen,
	note: ReturnType<typeof noteRow>,
	options: {readonly reader?: boolean; readonly side: number}
) {
	const reader = options.reader === true
	const frame = reader
		? [Modifier.cases.frame.make({height: Option.some(168), maxWidth: Option.some(Infinity)})]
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
							.sourceImage<never>(
								file,
								[
									...frame,
									Modifier.cases.clipped.make({}),
									Modifier.cases.cornerRadius.make({radius: reader ? 14 : 8}),
									HIDDEN
								],
								{fill: true}
							)
							.key(key),
						'error',
						key
					)
					return system
						.Overlay<never>()
						.prop('alignment', 'bottomTrailing')
						.prop('modifiers', [...frame, HIDDEN])
						.children(art, image)
				}
			})
	})
}

// One of a tag's stacked previews: a save's picture cropped square, ringed in the colour behind it so an overlap reads as two pictures. It asks for its file only when it comes on screen, and holds a quiet square meanwhile and after a failed read.
function previewArt(
	screen: StashScreen,
	note: ReturnType<typeof noteRow>,
	options: {readonly ring: ReturnType<typeof PlatformColor>; readonly side: number}
) {
	const radius = Number.round(options.side * 0.24, 1)
	const ring = [
		Modifier.cases.padding.make({all: Option.some(1.5)}),
		Modifier.cases.background.make({
			cornerRadius: Option.some(radius + 1.5),
			shape: Option.some('roundedRectangle'),
			style: options.ring
		}),
		HIDDEN
	]
	const blank = [
		square(options.side),
		Modifier.cases.background.make({
			cornerRadius: Option.some(radius),
			shape: Option.some('roundedRectangle'),
			style: PlatformColor('systemGray5')
		}),
		...ring
	]
	return Option.match(screen.picture(note), {
		onNone: () => system.Stack<never>().key(note.id).prop('modifiers', blank),
		onSome: key =>
			Option.match(screen.thumbnail(key), {
				onNone: () =>
					screen.loadPicture(
						system
							.Stack<never>()
							.key(note.id)
							.prop('modifiers', [...blank, Modifier.cases.onAppear.make({})]),
						'globalEvent',
						key
					),
				onSome: file =>
					screen.pictureFailed(
						system
							.sourceImage<never>(
								file,
								[
									square(options.side),
									Modifier.cases.clipped.make({}),
									Modifier.cases.cornerRadius.make({radius}),
									...ring
								],
								{fill: true}
							)
							.key(note.id),
						'error',
						key
					)
			})
	})
}

// A tag's newest pictures at the end of its row, overlapping, the newest last so it stands in front.
export function pile(screen: StashScreen, previews: readonly ReturnType<typeof noteRow>[]) {
	return system
		.Stack<never>()
		.prop('spacing', -10)
		.prop('modifiers', [HIDDEN])
		.children(
			...Array.map(Array.reverse(previews), note =>
				previewArt(screen, note, {ring: PlatformColor('secondarySystemGroupedBackground'), side: 34})
			)
		)
}

// A save's tag as a compact pill: its two newest pictures, the newest in front at the start, then its name, which wraps whole. The button is taller than the pill, so it is easy to hit.
function tagPill(
	screen: StashScreen,
	found: {readonly previews: readonly ReturnType<typeof noteRow>[]; readonly tag: TagName}
) {
	const [newest, next] = found.previews
	const art =
		Predicate.isNotUndefined(newest) &&
		system
			.Overlay<never>()
			.prop('alignment', 'leading')
			.prop('modifiers', [
				Modifier.cases.frame.make({
					alignment: Option.some('leading'),
					height: Option.some(PILL_ART + 3),
					width: Option.some(PILL_ART + 3 + (Predicate.isUndefined(next) ? 0 : 9))
				}),
				HIDDEN
			])
			.children(
				Predicate.isNotUndefined(next) &&
					system
						.Stack<never>()
						.key('next')
						.prop('modifiers', [Modifier.cases.padding.make({leading: Option.some(9)})])
						.children(previewArt(screen, next, {ring: PILL_SURFACE, side: PILL_ART})),
				previewArt(screen, newest, {ring: PILL_SURFACE, side: PILL_ART})
			)
	const chip = system
		.Stack<never>()
		.prop('spacing', 6)
		.prop('modifiers', [
			Modifier.cases.padding.make({
				bottom: Option.some(4),
				leading: Option.some(art === false ? 10 : 4),
				top: Option.some(4),
				trailing: Option.some(10)
			}),
			Modifier.cases.background.make({
				cornerRadius: Option.some(13),
				shape: Option.some('roundedRectangle'),
				style: PILL_SURFACE
			})
		])
		.children(
			art,
			text(found.tag, [Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('medium')})])
		)
	return screen.openTag(
		system
			.Button<never>()
			.key(found.tag)
			.prop('modifiers', [
				Modifier.cases.buttonStyle.make({style: 'plain'}),
				Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}})
			])
			.children(
				system
					.Stack<never>()
					.prop('modifiers', [
						Modifier.cases.padding.make({bottom: Option.some(8), top: Option.some(8)}),
						Modifier.cases.contentShape.make({shape: 'rectangle'})
					])
					.children(chip)
			),
		'buttonPress',
		found.tag
	)
}

// Delete, red with the system's trash, under a row's swipe and long press.
function deleteControl(id: string) {
	return Control.cases.Command.make({destructive: true, id, label: 'Delete', symbol: Option.some('trash')})
}

// A saved note: the whole row opens the saved article, its age under its title; a swipe or a long press deletes it, and the row waits in place until it goes.
export function noteLink(
	screen: StashScreen,
	theme: Theme,
	note: ReturnType<typeof noteRow>,
	key: string,
	tag: TagName
) {
	const pending = Array.contains(screen.waiting, note.id)
	return swipeRow<never>(system, {
		actions: screen.canCapture ? [deleteControl(`remove:${note.id}`)] : [],
		choose: screen.rowChoice,
		content: linkRow<never>(
			system,
			theme,
			{
				id: key,
				label: `${note.title}, ${note.mark.label}, ${note.line}`,
				mark: noteMark(screen, note, {side: 40}),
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

// Keep Read again outside the button that opens the original, so each tap has one effect.
function failure(screen: StashScreen, theme: Theme, note: ReturnType<typeof libraryRow>) {
	if (Predicate.isUndefined(note.indicator)) return undefined
	const pending = Array.contains(screen.waiting, note.id)
	return system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 4)
		.children(
			system
				.Stack<never>()
				.prop('spacing', 8)
				.children(
					stateLabel<never>(system, theme.scheme, note.indicator.state, note.indicator.label),
					system.Spacer<never>().prop('minLength', 0),
					screen.canCapture &&
						note.indicator.state === 'error' &&
						rowAction<never>(system, {disabled: pending, label: READ_AGAIN}, el =>
							screen.retryNote(el, 'buttonPress', note.id)
						)
				),
			text(note.status === 'ready' ? 'Saved copy' : note.line, [
				Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
				SECONDARY
			])
		)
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

export function highlighted(screen: StashScreen, theme: Theme, value: string, style: TextStyle, lines: number) {
	const palette = iphonePalettes[theme.scheme]
	const highlight = Modifier.cases.foregroundStyle.make({
		style: theme.scheme === 'dark' ? palette.highlight : palette.warning
	})
	const base = style === 'footnote' ? [SECONDARY] : []
	return system
		.Text<never>()
		.key(`${theme.scheme}:${screen.searchText}:${style}`)
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some(style)}),
			...(theme.large ? [] : [Modifier.cases.lineLimit.make({limit: lines})])
		])
		.children(...Array.map(screen.matchText(value), run => text(run.text, run.match ? [highlight] : base)))
}
function resultRow(
	screen: StashScreen,
	theme: Theme,
	note: ReturnType<typeof libraryRow>,
	key: string,
	options: {readonly mark: ReturnType<typeof noteMark>; readonly pending: boolean}
) {
	return system
		.Stack<never>()
		.key(key)
		.prop('spacing', 10)
		.prop('modifiers', [
			Modifier.cases.rowAnchor.make({key}),
			Modifier.cases.tag.make({tag: key}),
			Modifier.cases.contentShape.make({shape: 'rectangle'}),
			Modifier.cases.disabled.make({disabled: options.pending})
		])
		.children(
			options.mark,
			system
				.Column<never>()
				.prop('alignment', 'leading')
				.prop('spacing', 2)
				.children(
					highlighted(screen, theme, note.title, 'body', 2),
					highlighted(
						screen,
						theme,
						`${String.isNonEmpty(note.byline) ? note.byline : note.mark.label} · ${note.day}`,
						'footnote',
						1
					)
				),
			options.pending && system.Progress<never>()
		)
}

const LEADING = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
// Keep the same leading space while a thumbnail loads, fails or has no picture.
export function saveRow(screen: StashScreen, theme: Theme, note: ReturnType<typeof libraryRow>, layout: ColumnLayout) {
	const key = note.status === 'ready' ? `save:${note.id}` : `${note.status}:${note.id}`
	const pending = Array.contains(screen.waiting, note.id)
	const result = Option.isSome(screen.home.results)
	const options = {
		id: key,
		mark: noteMark(screen, note, {side: result ? 40 : 32}),
		name: note.title,
		nameLines: 2,
		pending,
		subtitle: String.isNonEmpty(note.byline) ? note.byline : note.mark.label
	}
	if (note.status === 'organizing') {
		return row<never>(system, theme, {
			...options,
			action: system.Progress<never>().key('reading'),
			figures: stateLabel<never>(system, theme.scheme, note.indicator.state, note.indicator.label)
		})
	}
	const action = layout.beside || note.status === 'failed' ? undefined : opensMark<never>(system, 'inside')
	const label = result ? resultRow(screen, theme, note, key, options) : row<never>(system, theme, {...options, action})
	const content =
		note.status === 'failed'
			? system
					.Column<never>()
					.prop('alignment', 'leading')
					.prop('spacing', 4)
					.children(
						Option.match(note.link, {
							onNone: () => label,
							onSome: () =>
								linkRow<never>(system, theme, {...options, opens: 'outside'}, el =>
									screen.openNote(
										el.prop('modifiers', [
											Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}}),
											Modifier.cases.accessibilityLabel.make({
												label: `${options.name}, ${note.mark.label}, ${note.byline}`
											})
										]),
										'buttonPress',
										note.id
									)
								)
						}),
						failure(screen, theme, note)
					)
			: label
	const actions = [
		...(note.indicator?.state === 'error'
			? [
					Control.cases.Command.make({
						id: `retry:${note.id}`,
						label: READ_AGAIN,
						symbol: Option.some('arrow.clockwise')
					})
				]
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

function articlePicture(screen: StashScreen, picture: {readonly alt: string; readonly src: string}) {
	const frame = Modifier.cases.frame.make({height: Option.some(216), maxWidth: Option.some(Infinity)})
	if (screen.pictureUnavailable(picture.src)) return text(picture.alt, [SECONDARY])
	return Option.match(screen.thumbnail(picture.src), {
		onNone: () =>
			screen.loadPicture(
				system
					.Stack<never>()
					.prop('modifiers', [frame, Modifier.cases.onAppear.make({})])
					.children(system.Progress<never>()),
				'globalEvent',
				picture.src
			),
		onSome: file =>
			screen.pictureFailed(
				system.sourceImage<never>(file, [frame, Modifier.cases.accessibilityLabel.make({label: picture.alt})]),
				'error',
				picture.src
			)
	})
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
						onSome: picture => articlePicture(screen, picture)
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
				Modifier.cases.background.make({style: PlatformColor('separator')}),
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

// A saved article read whole: its picture, where it is from, its title, what Stash kept of it, then its tags as pills, with the original post in the toolbar.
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
			const blocks = markdownBlocks(found.body, {owner: note})
			const head = system
				.Column<never>()
				.prop('alignment', 'leading')
				.key('head')
				.prop('spacing', 16)
				.prop('modifiers', [Modifier.cases.rowAnchor.make({key: `head:${note.id}`}), LEADING, NO_SEPARATOR])
				.children(
					Option.isSome(screen.picture(note)) && noteMark(screen, note, {reader: true, side: 32}),
					system
						.Column<never>()
						.prop('alignment', 'leading')
						.prop('spacing', 8)
						.children(
							text(String.isNonEmpty(note.byline) ? `${note.mark.label} · ${note.byline}` : note.mark.label, [
								Modifier.cases.font.make({textStyle: Option.some('footnote')}),
								SECONDARY
							]),
							text(note.title, [
								Modifier.cases.font.make({textStyle: Option.some('title3'), weight: Option.some('bold')})
							]),
							String.isNonEmpty(note.description) &&
								text(note.description, [Modifier.cases.font.make({textStyle: Option.some('body')})]),
							found.summaryOnly && text('Offline · Summary', [SECONDARY])
						)
				)
			const body = Array.map(blocks, (block, index) =>
				articleBlock(screen, block, index, note, theme).key(`body:${index}`)
			)
			// Its tags close the post as pills, in lines as wide as the narrowest column holds, the folded Duo's or the detail's beside the list, and a line each at accessibility sizes.
			const tags =
				Array.isReadonlyArrayNonEmpty(found.tags) &&
				system
					.Column<never>()
					.key('tags')
					.prop('alignment', 'leading')
					.prop('spacing', 0)
					.prop('modifiers', [Modifier.cases.rowAnchor.make({key: `tags:${note.id}`}), LEADING, NO_SEPARATOR])
					.children(
						...Array.map(pillLines(found.tags, theme.large ? 0 : 290), (line, index) =>
							system
								.Stack<never>()
								.key(`${index}`)
								.prop('spacing', 8)
								.children(...Array.map(line, tag => tagPill(screen, tag)))
						)
					)
			return {
				accessory: Option.isSome(note.link)
					? screen.openNote(
							system.Button<never>().key('original').prop('label', 'Open Original').prop('systemImage', 'eye'),
							'buttonPress',
							note.id
						)
					: undefined,
				content: () =>
					list<never>(system, {
						key: `article:${note.id}`,
						rows: [section<never>(system, 'article', '', [head, failure(screen, theme, note), ...body, tags])]
					}),
				noun: 'Save',
				place: `stash:${screen.accountGeneration}:save:${note.id}`,
				read: screen.articleRead,
				title: ''
			}
		}
	})
}
