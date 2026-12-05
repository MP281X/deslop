import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, HashSet, Number, Option, String, pipe} from 'effect'

import {contextMenu, neutralTint, systemRow} from '@deslop/components/native/expo-ui'
import {BoardState} from '@deslop/components/native/mirror'
import {unavailable} from '@deslop/components/native/navigation'
import {recycled} from '@deslop/components/native/recycled'
import {pulledList} from '@deslop/components/native/refresh'
import {NO_SEPARATOR} from '@deslop/components/native/row-action'
import type {Scheme} from '@deslop/components/styles'
import {palettes} from '@deslop/components/styles'
import {systemColor} from '@deslop/components/system-colors'

import type {OpmScreen} from '#app'

import type {ChapterRow} from './screen.ts'

import {centered, system, image} from '#reader/iphone.ts'

const GAP = 10

// A cover is this much taller than wide; a cell never grows wider than that, so a wide pane shows whole covers.
const COVER = 1.42

// Apple's yellow among the system colours.
const YELLOW = 10

// What the rail's bar covers at the foot of the pane when it lies along it, not beside it.
const BAR = 44

const GLASS = {$type: 'glassEffect', glass: {variant: 'regular'}, shape: 'capsule'}

const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}

// What a cover shows while its art is on the way, or when it will not come.
function coverState(screen: OpmScreen, chapter: ChapterRow) {
	if (chapter.cover === undefined) return undefined
	if (HashSet.has(screen.failedArt, chapter.cover)) {
		return system
			.Image<never>()
			.prop('systemName', 'photo.badge.exclamationmark')
			.prop('modifiers', [{$type: 'accessibilityLabel', label: 'Cover unavailable'}, SECONDARY])
	}
	if (HashSet.has(screen.settledCovers, chapter.data.id)) return undefined
	return system.Progress<never>().prop('modifiers', [{$type: 'accessibilityLabel', label: 'Loading cover'}])
}

// A first read that failed keeps the screen and its rail, and says so in the pane with the way to read again.
function FirstReadFailed(screen: OpmScreen) {
	return unavailable(system, 'Couldn’t load chapters', 'Retry', screen.retry)
}

// A copy of the chapters from before is a line above the list, with the way to read them again.
export function StaleNotice(screen: OpmScreen) {
	return system
		.Stack<never>()
		.key('stale')
		.prop('spacing', 8)
		.prop('modifiers', [NO_SEPARATOR])
		.children(
			system.Image<never>().prop('systemName', 'exclamationmark.triangle').prop('modifiers', [SECONDARY]),
			system
				.Text<never>()
				.prop('text', 'Chapters may be out of date')
				.prop('modifiers', [{$type: 'font', textStyle: 'footnote'}, {$type: 'lineLimit', limit: 1}, SECONDARY]),
			system.Spacer<never>(),
			screen.retryCatalogue(
				system
					.Button<never>()
					.prop('label', 'Retry')
					.prop('modifiers', [{$type: 'buttonStyle', style: 'borderless'}, neutralTint]),
				'buttonPress'
			)
		)
}

// The home: every chapter's cover, two to a row and two rows to the pane, newest first, under a pull that reads the chapters again. Each has its number on a glass label, a dot while it is new and a line along its foot for how far in you are.
export function HomeCovers(h: Native.H<never>, screen: OpmScreen, scheme: Scheme, barBelow: boolean) {
	if (screen.failed) return centered(FirstReadFailed(screen))
	if (screen.waiting) {
		return Boolean.match(screen.stale || !screen.hideInitialPlaceholder, {
			onFalse: () => system.Column<never>(),
			onTrue: () => centered(system.Progress<never>())
		})
	}
	if (Array.isReadonlyArrayEmpty(screen.shelf)) return centered(unavailable(system, 'No chapters'))
	const yellow = systemColor(scheme, YELLOW)
	const rows = Array.chunksOf(screen.shelf, 2)
	const keys = Array.map(rows, row => Array.map(row, chapter => chapter.data.id))
	const bar = Boolean.match(barBelow, {onFalse: Function.constant(0), onTrue: Function.constant(BAR)})
	function cell(chapter: ChapterRow, height: number) {
		const art = system.RNHost<never>().children(
			h.view.style({backgroundColor: '#77777733', borderRadius: 8, flex: 1, overflow: 'hidden'}).children(
				Option.getOrUndefined(
					pipe(
						Option.fromUndefinedOr(chapter.cover),
						Option.filter(() => HashSet.has(screen.loadCovers, chapter.data.id)),
						Option.map(src =>
							screen
								.settle(screen.settle(image(src), 'load', chapter.data.id, src), 'error', chapter.data.id, src)
								.prop('resizeMode', 'cover')
								.style({height: '100%', width: '100%'})
						)
					)
				),
				system
					.Host<never>()
					.key('state')
					.style({bottom: 0, left: 0, position: 'absolute', right: 0, top: 0})
					.prop('pointerEvents', 'none')
					.children(coverState(screen, chapter)),
				chapter.ratio > 0 &&
					system
						.Host<never>()
						.key('reading')
						.style({bottom: 0, height: 6, left: 0, position: 'absolute', right: 0})
						.prop('pointerEvents', 'none')
						.children(
							system
								.Progress<never>()
								.prop('value', chapter.ratio)
								.prop('modifiers', [
									{$type: 'progressViewStyle', style: 'linear'},
									{$type: 'tint', tint: {color: yellow, type: 'color'}},
									{$type: 'accessibilityLabel', label: chapter.state}
								])
						)
			)
		)
		const label = system
			.Stack<never>()
			.prop('spacing', 6)
			.prop('modifiers', [
				{$type: 'padding', horizontal: 8, vertical: 3},
				GLASS,
				{$type: 'padding', all: 8},
				{$type: 'padding', bottom: 4}
			])
			.children(
				system
					.Text<never>()
					.prop('text', chapter.number)
					.prop('modifiers', [{$type: 'font', design: 'rounded', size: 20, weight: 'heavy'}]),
				chapter.fresh &&
					system
						.Image<never>()
						.prop('size', 8)
						.prop('systemName', 'circle.fill')
						.prop('modifiers', [
							{$type: 'foregroundStyle', style: {color: yellow, type: 'color'}},
							{$type: 'accessibilityLabel', label: 'New'}
						])
			)
		const button = screen.selection
			.select(
				system
					.Button<never>()
					.key(chapter.data.id)
					.prop('modifiers', [
						{$type: 'buttonStyle', style: 'plain'},
						{
							$type: 'accessibilityLabel',
							label: pipe(
								[
									chapter.data.title,
									Boolean.match(chapter.fresh, {onFalse: Function.constant(''), onTrue: Function.constant('new')}),
									Boolean.match(chapter.progress !== undefined || chapter.muted, {
										onFalse: Function.constant(''),
										onTrue: () => chapter.state
									})
								],
								Array.filter(String.isNonEmpty),
								Array.join(', ')
							)
						}
					]),
				'buttonPress',
				chapter.data.id
			)
			.children(
				system
					.Layer<never>()
					.prop('alignment', 'bottomLeading')
					.prop('modifiers', [
						{$type: 'frame', height},
						{$type: 'frame', maxWidth: height / COVER}
					])
					.children(art, system.Slot<never>().prop('name', 'content').children(label))
			)
		if (chapter.mark === undefined) return button
		return contextMenu(system, button, [chapter.mark], screen.choose, chapter.data.title)
	}
	return BoardState(h, {
		key: 'home',
		props: {first: 0},
		view: pane => {
			const height = Number.max(120, (pane.height - GAP - bar) / 2)
			return pane.measure(
				system
					.Column<never>()
					.prop('modifiers', [{$type: 'frame', maxHeight: 10_000, maxWidth: 10_000}, {$type: 'onGeometryChange'}])
					.children(
						pulledList(h, system, {
							children: [
								screen.stale && StaleNotice(screen),
								recycled(
									h,
									system,
									rows,
									row => row[0].data.id,
									row =>
										system
											.Stack<never>()
											.prop('alignment', 'top')
											.prop('spacing', GAP)
											.prop('modifiers', [
												{$type: 'frame', maxWidth: 10_000},
												{$type: 'listRowSeparator', visibility: 'hidden'},
												{$type: 'listRowInsets', bottom: GAP / 2, leading: 16, top: GAP / 2, trailing: 16}
											])
											.children(
												cell(row[0], height),
												pipe(
													row,
													Array.get(1),
													Option.match({
														onNone: () =>
															system.Spacer<never>().prop('modifiers', [{$type: 'frame', maxWidth: height / COVER}]),
														onSome: chapter => cell(chapter, height)
													})
												)
											),
									source => screen.coverRange(source, `${screen.series}:home`, keys)
								)
							],
							key: 'home',
							modifiers: [{$type: 'listStyle', style: 'plain'}],
							press: screen.pull,
							pulling: screen.pulling
						})
					)
			)
		}
	})
}

// The index of every chapter, a row each: its small cover, its number and day, and one column on the right for read or how far in you are.
export function ChapterRows(h: Native.H<never>, screen: OpmScreen, scheme: Scheme) {
	if (screen.failed) return FirstReadFailed(screen)
	if (screen.waiting) return (screen.stale || !screen.hideInitialPlaceholder) && system.Progress<never>()
	if (screen.chapters.empty) {
		if (screen.chapters.query === '') return unavailable(system, 'No chapters')
		return unavailable(system, 'No chapters match', 'Clear filter', screen.clearSearch)
	}
	const keys = Array.map(screen.chapters.rows, chapter => [chapter.data.id])
	return recycled(
		h,
		system,
		screen.chapters.rows,
		chapter => chapter.data.id,
		chapter =>
			systemRow(
				h,
				system,
				system
					.Stack<never>()
					.prop('spacing', 10)
					.prop('modifiers', [NO_SEPARATOR])
					.children(
						system
							.Group<never>()
							.prop('modifiers', [{$type: 'frame', height: 46, width: 32}])
							.children(
								system.RNHost<never>().children(
									h.view.style({backgroundColor: '#77777733', borderRadius: 6, flex: 1, overflow: 'hidden'}).children(
										Option.getOrUndefined(
											pipe(
												Option.fromUndefinedOr(chapter.cover),
												Option.filter(() => HashSet.has(screen.loadCovers, chapter.data.id)),
												Option.map(src =>
													screen
														.settle(
															screen.settle(image(src), 'load', chapter.data.id, src),
															'error',
															chapter.data.id,
															src
														)
														.prop('resizeMode', 'cover')
														.style({height: '100%', width: '100%'})
												)
											)
										),
										system
											.Host<never>()
											.key('state')
											.style({bottom: 0, left: 0, position: 'absolute', right: 0, top: 0})
											.prop('pointerEvents', 'none')
											.children(coverState(screen, chapter))
									)
								)
							),
						system
							.Column<never>()
							.prop('alignment', 'leading')
							.prop('spacing', 2)
							.prop('modifiers', [{$type: 'frame', alignment: 'leading', maxWidth: 10_000}])
							.children(
								system
									.Text<never>()
									.prop('text', chapter.data.title)
									.prop('modifiers', [
										{$type: 'font', textStyle: 'headline'},
										{$type: 'lineLimit', limit: 1},
										...Boolean.match(chapter.active, {
											onFalse: Array.empty,
											onTrue: () => [
												{$type: 'foregroundStyle', style: {color: palettes[scheme].accent.opm, type: 'color'}}
											]
										})
									]),
								chapter.arc !== '' &&
									system
										.Text<never>()
										.prop('text', chapter.arc)
										.prop('modifiers', [
											{$type: 'font', textStyle: 'caption'},
											{$type: 'lineLimit', limit: 1},
											SECONDARY
										]),
								system
									.Text<never>()
									.prop('text', pipe([chapter.date, chapter.state], Array.filter(String.isNonEmpty), Array.join(' · ')))
									.prop('modifiers', [{$type: 'font', textStyle: 'caption'}, {$type: 'lineLimit', limit: 1}, SECONDARY])
							),
						system
							.Stack<never>()
							.prop('modifiers', [{$type: 'frame', alignment: 'trailing', width: 34}])
							.children(
								Boolean.match(chapter.muted, {
									onFalse: () =>
										chapter.progress !== undefined &&
										system
											.Text<never>()
											.prop('text', chapter.progress.text)
											.prop('modifiers', [
												{$type: 'font', textStyle: 'caption'},
												{$type: 'lineLimit', limit: 1},
												SECONDARY
											]),
									onTrue: () =>
										system
											.Image<never>()
											.prop('systemName', 'checkmark')
											.prop('modifiers', [{$type: 'accessibilityLabel', label: 'Read'}, SECONDARY])
								})
							)
					),
				{
					actions: Boolean.match(chapter.mark === undefined, {
						onFalse: () => ({choose: screen.choose, items: Array.fromNullishOr(chapter.mark), swipe: chapter.mark?.id}),
						onTrue: Function.constUndefined
					}),
					active: chapter.active,
					item: {id: chapter.data.id, line: chapter.date, title: chapter.data.title},
					select: screen.selection.select
				},
				true,
				undefined,
				undefined,
				chapter.data.title
			),
		source => screen.coverRange(source, `${screen.series}:library`, keys)
	)
}
