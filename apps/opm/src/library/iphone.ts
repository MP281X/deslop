import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, HashSet, Number, Option, pipe} from 'effect'

import {contextMenu} from '@deslop/components/native/expo-ui'
import {BoardState} from '@deslop/components/native/mirror'
import {unavailable} from '@deslop/components/native/navigation'
import {recycled, systemText} from '@deslop/components/native/recycled'
import {pulledList} from '@deslop/components/native/refresh'
import {singleRow} from '@deslop/components/native/row-action'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {systemColor} from '@deslop/components/system-colors'

import type {OpmScreen} from '#app'

import type {ChapterRow} from './screen.ts'

import {system, image} from '#reader/iphone.ts'

const GAP = 10

// A cover is this much taller than wide; a cell never grows wider than that, so a wide pane shows whole covers.
const COVER = 1.42

// Apple's yellow among the system colours.
const YELLOW = 10

// What the rail's bar covers at the foot of the pane when it lies along it, not beside it.
const BAR = 44

const GLASS = {$type: 'glassEffect', glass: {variant: 'regular'}, shape: 'capsule'}

// The home: every chapter's cover, two to a row and two rows to the pane, newest first, under a pull that reads the chapters again. Each has its number on a glass label, a dot while it is new and a line along its foot for how far in you are.
export function HomeCovers(h: Native.H<never>, screen: OpmScreen, scheme: Scheme, barBelow: boolean) {
	if (screen.waiting) {
		return Boolean.match(screen.stale || !screen.hideInitialPlaceholder, {
			onFalse: () => system.Column<never>(),
			onTrue: () => system.Progress<never>()
		})
	}
	if (Array.isReadonlyArrayEmpty(screen.shelf)) return unavailable(system, 'No chapters')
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
				h.view
					.style({backgroundColor: 'rgba(0,0,0,.6)', bottom: 0, height: 4, left: 0, position: 'absolute', right: 0})
					.children(h.view.style({backgroundColor: yellow, height: 4, width: `${chapter.ratio * 100}%`}))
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
							label: Boolean.match(chapter.fresh, {
								onFalse: () => chapter.data.title,
								onTrue: () => `${chapter.data.title}, new`
							})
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
								screen.stale && unavailable(system, 'Chapters may be out of date', 'Retry', screen.retryCatalogue),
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

// The index of every chapter: a grid of covers with their titles, or a column of small ones beside the reader.
export function ChapterRows(h: Native.H<never>, screen: OpmScreen, scheme: Scheme, compact: boolean) {
	if (screen.waiting) return (screen.stale || !screen.hideInitialPlaceholder) && system.Progress<never>()
	if (screen.chapters.empty) {
		if (screen.chapters.query === '') return unavailable(system, 'No chapters')
		return unavailable(system, 'No chapters match', 'Clear filter', screen.clearSearch)
	}
	const rows = Array.chunksOf(
		screen.chapters.rows,
		Boolean.match(compact, {onFalse: Function.constant(2), onTrue: Function.constant(1)})
	)
	const keys = Array.map(rows, row => Array.map(row, chapter => chapter.data.id))
	return recycled(
		h,
		system,
		rows,
		row => row[0].data.id,
		row =>
			system
				.Stack<never>()
				.prop('alignment', 'top')
				.prop('spacing', 10)
				.prop('modifiers', [{$type: 'listRowSeparator', visibility: 'hidden'}])
				.children(
					Array.map(row, (chapter: ChapterRow) => {
						const cover = system
							.Group<never>()
							.prop(
								'modifiers',
								Boolean.match(compact, {
									onFalse: () => [{$type: 'aspectRatio', contentMode: 'fit', ratio: 1 / 1.42}],
									onTrue: () => [{$type: 'frame', height: 46, width: 32}]
								})
							)
							.children(
								system.RNHost<never>().children(
									h.view.style({backgroundColor: '#77777733', borderRadius: 8, flex: 1, overflow: 'hidden'}).children(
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
										!compact &&
											chapter.progress !== undefined &&
											h.view
												.style({
													backgroundColor: 'rgba(0,0,0,.5)',
													borderRadius: 2,
													bottom: 6,
													height: 4,
													left: 6,
													position: 'absolute',
													right: 6
												})
												.children(
													h.view.style({
														backgroundColor: '#ffffff',
														borderRadius: 2,
														height: 4,
														width: `${chapter.progress.ratio * 100}%`
													})
												)
									)
								)
							)
						const label = system
							.Column<never>()
							.prop('alignment', 'leading')
							.prop('spacing', 4)
							.prop('modifiers', [{$type: 'frame', alignment: 'leading', maxWidth: 10_000}])
							.children(
								!compact && cover,
								system
									.Text<never>()
									.prop('text', chapter.data.title)
									.prop('modifiers', [
										{$type: 'font', textStyle: 'headline'},
										...Boolean.match(chapter.active, {
											onFalse: Array.empty,
											onTrue: () => [
												{$type: 'foregroundStyle', style: {color: palettes[scheme].accent.opm, type: 'color'}}
											]
										})
									]),
								!compact &&
									chapter.arc !== '' &&
									system
										.Text<never>()
										.prop('text', chapter.arc)
										.prop('modifiers', [
											{$type: 'font', textStyle: 'caption'},
											{$type: 'lineLimit', limit: 1}
										]),
								systemText<never>(system, chapter.date, 'caption'),
								!compact && systemText<never>(system, chapter.state, 'caption')
							)
						const button = screen.selection
							.select(
								system
									.Button<never>()
									.key(chapter.data.id)
									.prop('modifiers', [{$type: 'buttonStyle', style: 'plain'}]),
								'buttonPress',
								chapter.data.id
							)
							.children(
								Boolean.match(compact, {
									onFalse: () => label,
									onTrue: () =>
										system
											.Stack<never>()
											.prop('spacing', 8)
											.children(
												cover,
												label,
												systemText<never>(system, chapter.progress?.text ?? '', 'caption'),
												chapter.muted &&
													system
														.Image<never>()
														.prop('systemName', 'checkmark')
														.prop('modifiers', [{$type: 'accessibilityLabel', label: 'Read'}])
											)
								})
							)
						if (chapter.mark === undefined) return button
						const menu = contextMenu(system, button, [chapter.mark], screen.choose, chapter.data.title)
						if (compact) return menu
						// SwiftUI's List otherwise treats both chapter menus as the same cell's first menu.
						return singleRow(
							h,
							system,
							system
								.Group<never>()
								.prop('modifiers', [{$type: 'listRowSeparator', visibility: 'hidden'}])
								.children(menu)
						)
					}),
					!compact && row.length === 1 && system.Spacer<never>().prop('modifiers', [{$type: 'frame', maxWidth: 10_000}])
				),
		source => screen.coverRange(source, `${screen.series}:library`, keys)
	)
}
