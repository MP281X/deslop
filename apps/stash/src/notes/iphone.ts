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
import {RETRY, type libraryRow} from './screen.ts'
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
	const size = side === 56 ? 24 : 18
	return system
		.Stack<never>()
		.prop('modifiers', [
			square(side),
			Modifier.cases.background.make({
				cornerRadius: Option.some(side === 56 ? 8 : 10),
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
				? system.sourceImage<never>(note.mark.source, [square(size)])
				: system
						.Image<never>()
						.prop('systemName', note.mark.symbol)
						.prop('modifiers', [Modifier.cases.font.make({size: Option.some(18)}), SECONDARY])
		)
}

// A small source mark over a picture: the app a save came from, drawn as its icon instead of its name.
function sourceBadge(note: ReturnType<typeof noteRow>, side: number, options: {readonly inset: boolean}) {
	return system
		.Stack<never>()
		.prop('modifiers', [
			square(side),
			...(options.inset ? [Modifier.cases.offset.make({x: -2, y: -2})] : []),
			Modifier.cases.background.make({
				cornerRadius: Option.some(4),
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
				? system.sourceImage<never>(note.mark.source, [square(Number.round(side * 0.72, 0))])
				: system
						.Image<never>()
						.prop('systemName', note.mark.symbol)
						.prop('modifiers', [Modifier.cases.font.make({size: Option.some(Number.round(side * 0.62, 0))}), SECONDARY])
		)
}

// SwiftUI asks only when this revision comes on screen. The reader can open directly, without a list row. The reader's picture fills a fixed frame, so a tall still never stands taller than the title beside it, and its source shows once, by the byline.
function noteMark(
	screen: StashScreen,
	note: ReturnType<typeof noteRow>,
	options: {readonly reader?: {readonly height: number; readonly width: number}; readonly side: number}
) {
	const reader = Predicate.isNotUndefined(options.reader)
	const frame = Predicate.isUndefined(options.reader)
		? [square(options.side)]
		: [
				Modifier.cases.frame.make({
					height: Option.some(options.reader.height),
					width: Option.some(options.reader.width)
				})
			]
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
									Modifier.cases.cornerRadius.make({radius: !reader && options.side === 56 ? 8 : 10}),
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
						.children(art, image, !reader && sourceBadge(note, options.side >= 56 ? 18 : 15, {inset: true}))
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
export function noteLink(screen: StashScreen, theme: Theme, note: ReturnType<typeof noteRow>, key: string) {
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
			el => screen.openArticle(el, 'buttonPress', note.id)
		),
		id: key,
		pending
	})
}

// Keep Retry outside the button that opens the original, so each tap has one effect.
function failure(screen: StashScreen, theme: Theme, note: Extract<ReturnType<typeof libraryRow>, {status: 'failed'}>) {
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
						rowAction<never>(system, {disabled: pending, label: RETRY}, el =>
							screen.retryNote(el, 'buttonPress', note.id)
						)
				),
			text(note.line, [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY])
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

const LEADING = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
// Keep the same leading space while a thumbnail loads, fails or has no picture.
export function saveRow(screen: StashScreen, theme: Theme, note: ReturnType<typeof libraryRow>, layout: ColumnLayout) {
	const key = note.status === 'ready' ? `save:${note.id}` : `${note.status}:${note.id}`
	const pending = Array.contains(screen.waiting, note.id)
	const options = {
		headline: true,
		id: key,
		mark: noteMark(screen, note, {side: 56}),
		name: note.title,
		nameLines: 2,
		pending,
		subtitle: String.isNonEmpty(note.byline) ? note.byline : note.line
	}
	if (note.status === 'organizing') {
		return row<never>(system, theme, {
			...options,
			action: system.Progress<never>().key('reading'),
			figures: stateLabel<never>(system, theme.scheme, note.indicator.state, note.indicator.label)
		})
	}
	const action = layout.beside ? undefined : opensMark<never>(system, 'inside')
	const content =
		note.status === 'failed'
			? system
					.Column<never>()
					.prop('alignment', 'leading')
					.prop('spacing', 4)
					.children(
						Option.match(note.link, {
							onNone: () => row<never>(system, theme, options),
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
			: row<never>(system, theme, {...options, action})
	const actions = [
		...(note.status === 'failed'
			? [Control.cases.Command.make({id: `retry:${note.id}`, label: RETRY, symbol: Option.some('arrow.clockwise')})]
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
		readonly anchor?: Modifier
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
	if (!Array.some(runs, run => run.bold || run.code)) return text(runsText(runs), base)
	return system
		.Text<never>()
		.prop('modifiers', base)
		.children(
			...Array.map(runs, run =>
				system
					.Text<never>()
					.prop('text', run.text)
					.prop('modifiers', [
						Modifier.cases.font.make({
							...(run.code ? {design: Option.some('monospaced')} : {}),
							textStyle: Option.some(style),
							weight: Option.some(run.bold || options.weight === 'semibold' ? 'semibold' : 'regular')
						})
					])
			)
		)
}

function articleBlock(block: MarkdownBlock, index: number, note: ReturnType<typeof noteRow>, theme: Theme) {
	const anchor = Modifier.cases.rowAnchor.make({key: `body:${note.id}:${index}`})
	if (block.kind === 'heading') {
		const style: TextStyle = block.level <= 2 ? 'title3' : 'headline'
		return articleLine(inlineRuns(block.text), {anchor, textStyle: style, weight: 'semibold'})
	}
	if (block.kind === 'quote') {
		return articleLine(inlineRuns(block.text), {anchor, color: iphonePalettes[theme.scheme].ink2})
	}
	if (block.kind === 'list') {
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
							text('•', [Modifier.cases.font.make({textStyle: Option.some('body')}), SECONDARY]),
							articleLine(inlineRuns(item), {})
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
	return articleLine(inlineRuns(block.text), {anchor})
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
			const blocks = markdownBlocks(found.body)
			const head = (
				theme.large
					? system.Column<never>().prop('alignment', 'leading')
					: system.Stack<never>().prop('alignment', 'top')
			)
				.key('head')
				.prop('spacing', 16)
				.prop('modifiers', [Modifier.cases.rowAnchor.make({key: `head:${note.id}`}), LEADING, NO_SEPARATOR])
				.children(
					Option.isSome(note.picture) &&
						noteMark(screen, note, {
							reader: theme.large ? {height: 168, width: 224} : {height: 112, width: 112},
							side: 56
						}),
					system
						.Column<never>()
						.prop('alignment', 'leading')
						.prop('spacing', 4)
						.children(
							text(note.title, [
								Modifier.cases.font.make({textStyle: Option.some('title3'), weight: Option.some('bold')})
							]),
							system
								.Stack<never>()
								.prop('spacing', 6)
								.children(
									sourceBadge(note, 20, {inset: false}),
									String.isNonEmpty(note.byline) &&
										text(note.byline, [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY])
								),
							String.isNonEmpty(note.description) &&
								note.description !== note.title &&
								text(note.description, [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY]),
							found.summaryOnly && text('Offline · Summary', [SECONDARY])
						)
				)
			const body = Array.map(blocks, (block, index) => articleBlock(block, index, note, theme).key(`body:${index}`))
			// Without a kept body, the organizer's summary stands for it.
			const summary = pipe(
				Option.liftPredicate(String.trim(note.description), String.isNonEmpty),
				Option.map(line =>
					text(line, [Modifier.cases.font.make({textStyle: Option.some('body')}), LEADING]).key('summary')
				),
				Option.toArray
			)
			const said = Array.isReadonlyArrayNonEmpty(body) ? body : summary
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
							system
								.Button<never>()
								.key('original')
								.prop('label', 'Open Original')
								.prop('systemImage', 'arrow.up.right'),
							'buttonPress',
							note.id
						)
					: undefined,
				content: () =>
					list<never>(system, {
						key: `article:${note.id}`,
						rows: [
							section<never>(system, 'article', '', [
								head,
								note.status === 'failed' && failure(screen, theme, note),
								...said,
								tags
							])
						]
					}),
				noun: 'Save',
				read: screen.articleRead,
				title: ''
			}
		}
	})
}
