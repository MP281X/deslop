import {Mount} from '@effect/ui'
import type {View} from '@effect/ui'
import type {Native} from '@effect/ui-native'
import {NativeHost} from '@effect/ui-native'
import {Pressable} from '@effect/ui-native/kit'

import {
	Array,
	Boolean,
	Equal,
	Function,
	HashSet,
	Number,
	Option,
	Predicate,
	Schedule,
	Schema,
	Stream,
	Struct,
	String,
	pipe
} from 'effect'

import type {AtomRegistry} from 'effect/reactivity'

import type {PaneLeaf, ToolbarOptions} from '@deslop/components/model'
import {ListDetail, nativeControls} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {native} from '@deslop/components/native/host'
import {Search} from '@deslop/components/native/search'
import {Row} from '@deslop/components/native/swipe'
import {nativeColor, nativeStyles} from '@deslop/components/native/theme'
import {PaneToolbar, Toolbar} from '@deslop/components/native/toolbar'
import {colors, hues} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {OpmScreen} from '#app'
import type {OpmReads} from '#reads'
import {chapterContents} from '#view'
import type {ChapterDrawing, OpmUi} from '#view'

import {ChapterKey} from '#chapters/contract.ts'
import {gridOf} from '#chapters/view.ts'
import type {ChapterRow} from '#library/screen.ts'
import {visibleCovers} from '#navigation/screen.ts'
import {ReaderReady} from '#push/view.ts'
import {system, image, Reader} from '#reader/view.ts'

const COVER = 'opm-cover:'
const PANE = {flex: 1, minHeight: 0, minWidth: 0} as const
// OPM's pixel-art mark.
const MARK =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAqUExURQAAAHpdTPPRt/7n1bONdOS8nvn15symiyohHMC9rf/88Kd0V8mEgYuJfMbPBo0AAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACQSURBVDjLzdJBDsQgCAVQURAqev/rjhibaTLCbPu3vHxCQkqvCuQM4bggFZ/kjFgruwSISrV4ZAKiGpAFIrLBk/wCkQchhAOQu+W6DkBa24DQA20vOgMTpBIAi66aP0ACoDoXBUBE3St4gd7FAYnZSO/dA7PDiJALbhKAL5mA0fmsRXAMdp/TCI4UBRjSu/IBCNIIBENMR2MAAAAldEVYdGRhdGU6Y3JlYXRlADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDDVQOYkAAAAJXRFWHRkYXRlOm1vZGlmeQAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAwpB1emAAAACh0RVh0ZGF0ZTp0aW1lc3RhbXAAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMPMIf0cAAAAASUVORK5CYII='
const Stack = native('opmStack', 'RNSScreenStack')
const Page = native('opmPage', 'RNSScreen')
const SafeArea = native('opmSafeArea', 'RNCSafeAreaView')

type NativeCover = {readonly id: ChapterKey; readonly node: NativeHost.NativeNode}

function nativeCovers(node: NativeHost.NativeNode): readonly NativeCover[] {
	const id = node.props['nativeID']
	if (Predicate.isString(id) && String.startsWith(COVER)(id)) {
		return [{id: ChapterKey.make(String.slice(COVER.length)(id)), node}]
	}
	return Array.flatMap(
		Array.unfold(node.first, child => {
			if (child === undefined) return Option.none()
			return Option.some([child, child.next])
		}),
		nativeCovers
	)
}

function scrollOf(node: NativeHost.NativeNode): Option.Option<NativeHost.NativeNode> {
	if (node.kind.content !== undefined) return Option.some(node)
	return Option.flatMap(Option.fromUndefinedOr(node.parent), scrollOf)
}

function rectOf(node: NativeHost.NativeNode) {
	if (node.shadow === undefined) return undefined
	return node.host.ui.getBoundingClientRect(node.shadow, true)
}

// Cover bottoms are ordered even in a grid. Measure only the visible rows and the probes that find them.
function firstCover(covers: readonly NativeCover[], top: number, start: number, end: number): number {
	if (start >= end) return start
	const probe = Math.floor((start + end) / 2)
	const cover = covers[probe]
	if (cover === undefined) return covers.length
	const rect = rectOf(cover.node)
	if (rect?.[1] === undefined || rect[3] === undefined) return covers.length
	if (rect[1] + rect[3] <= top) return firstCover(covers, top, probe + 1, end)
	return firstCover(covers, top, start, probe)
}

const CoverWindow = Mount.makeStream(
	'Opm/CoverWindow',
	{args: {active: Schema.Boolean, id: Schema.String, rows: Schema.String, width: Schema.Finite}},
	(node: unknown, _initial, changes) =>
		Stream.switchMap(changes, state => {
			if (!(node instanceof NativeHost.NativeNode)) return Stream.empty
			if (!state.active) return Stream.empty
			const scroll = Option.getOrUndefined(scrollOf(node))
			if (scroll === undefined) return Stream.empty
			const covers = nativeCovers(node)
			return pipe(
				Stream.fromSchedule(Schedule.spaced('80 millis')),
				Stream.map(() => rectOf(node)),
				Stream.changes,
				Stream.map(() => {
					const viewport = rectOf(scroll)
					const top = viewport?.[1]
					const height = viewport?.[3]
					if (top === undefined || height === undefined || height <= 0) return []
					const remaining = Array.drop(covers, firstCover(covers, top, 0, covers.length))

					for (const cover of remaining) {
						const rect = rectOf(cover.node)
						if (rect?.[1] === undefined || rect[1] >= top + height) {
							return pipe(remaining, Array.takeWhile(Predicate.not(Equal.equals(cover))), Array.map(Struct.get('id')))
						}
					}
					return Array.map(remaining, Struct.get('id'))
				}),
				Stream.changes
			)
		})
)

function pane(id: string, scheme: Scheme) {
	return Page<never>()
		.key(id)
		.prop('screenId', id)
		.prop('activityState', 2)
		.style({
			backgroundColor: nativeColor(scheme, colors.canvas),
			bottom: 0,
			left: 0,
			position: 'absolute',
			right: 0,
			top: 0
		})
}

// The reader's system bar: every action, translucent over the pages and shown with the bars.
function header(h: Native.H<never>, screen: OpmScreen, toolbar: ToolbarOptions) {
	return Toolbar(h, toolbar)
		.prop('hidden', !screen.bars)
		.prop('hideBackButton', true)
		.prop('translucent', true)
		.prop('backgroundColor', 'transparent')
}

function Cover(
	h: Native.H<never>,
	screen: OpmScreen,
	row: ChapterRow,
	size: {height: number; radius: number; width: number},
	scheme: Scheme
) {
	return h.view
		.style({
			backgroundColor: nativeColor(scheme, colors.control),
			borderRadius: size.radius,
			height: size.height,
			overflow: 'hidden',
			width: size.width
		})
		.prop('accessibilityElementsHidden', true)
		.prop('collapsable', false)
		.prop('nativeID', `${COVER}${row.data.id}`)
		.children(
			Option.getOrUndefined(
				pipe(
					Option.fromUndefinedOr(row.cover),
					Option.filter(() => HashSet.has(screen.loadCovers, row.data.id)),
					Option.map(src =>
						screen
							.settle(screen.settle(image(src), 'load', row.data.id, src), 'error', row.data.id, src)
							.prop('resizeMode', 'cover')
							.style({height: size.height, width: size.width})
					)
				)
			)
		)
}

export type ChapterLeaf = PaneLeaf<Native.NoTextInput<never>>
type NativeChapters = ChapterDrawing<Native.H<never>, ChapterLeaf, View.Content<never>>
export type ReaderNeeds = AtomRegistry.AtomRegistry | OpmReads
type NativeDrawing = OpmUi<Native.H<never>, ChapterLeaf, View.Content<never, ReaderNeeds>>

export function drawingFor(scheme: Scheme) {
	const components = nativeComponents<never>({hue: hues.opm, scheme})
	const controls = nativeControls({scheme})
	const styles = nativeStyles(scheme)
	const chapterDrawing: NativeChapters = {
		...components,
		chapterSwipe: true,
		cover: (h, screen, row) => Cover(h, screen, row, {height: 46, radius: 6, width: 32}, scheme),
		grid: (h, _screen, tiles) =>
			h.view
				.style({columnGap: 14, flexDirection: 'row', flexWrap: 'wrap', paddingVertical: 10, rowGap: 22})
				.children(tiles),
		row: (h, row) => Row(h, row, nativeColor(scheme, colors.accent.opm), scheme, 'leading'),
		tile: (h, screen, row) => {
			const width = gridOf(screen.width).tile
			const height = Number.round(width * 1.42, 0)
			const select = screen.selection.select
			return Pressable(h, {
				element: select(select(h.view.key(row.data.id), 'accessibilityTap', row.data.id), 'press', row.data.id),
				props: {}
			})
				.style({gap: 2, width})
				.prop('accessible', true)
				.prop('accessibilityRole', 'button')
				.prop('accessibilityLabel', `${row.data.title}, ${row.note}`)
				.children(
					h.view
						.style({marginBottom: 6})
						.children(
							Cover(h, screen, row, {height, radius: 12, width}, scheme),
							row.progress !== undefined &&
								h.view
									.style({
										backgroundColor: 'rgba(0,0,0,.5)',
										borderRadius: 2,
										bottom: 8,
										height: 4,
										left: 8,
										position: 'absolute',
										right: 8
									})
									.children(
										h.view.style({
											backgroundColor: nativeColor(scheme, colors.accent.opm),
											borderRadius: 2,
											height: 4,
											width: `${row.progress.ratio * 100}%`
										})
									)
						),
					h.text
						.style({
							color: Boolean.match(row.muted, {
								onFalse: Function.constant(styles.title.color),
								onTrue: Function.constant(styles.line.color)
							}),
							fontSize: 15,
							fontWeight: '600',
							lineHeight: 20
						})
						.children(row.data.title),
					h.text.style(styles.line).children(row.note),
					row.arc !== '' && h.text.style(styles.line).prop('numberOfLines', 1).children(row.arc)
				)
		}
	}
	return {
		...chapterDrawing,
		chapters: (h, library) =>
			library.screen
				.watch(
					h.view,
					Mount.map(
						CoverWindow({
							active: library.active,
							id: library.id,
							rows: `${library.screen.chapters.rows.length}:${library.screen.chapters.query}`,
							width: library.screen.width
						}),
						keys => visibleCovers(library.id, keys)
					)
				)
				.children(chapterContents<Native.H<never>, ChapterLeaf, View.Content<never>>(h, chapterDrawing, library)),
		mark: MARK,
		reader: (h, screen, reader) => Reader(h, screen, reader, scheme, components.button),
		stage: (h, screen, parts) => {
			const hasNotice = parts.readingNotice.catalogue !== undefined || parts.readingNotice.save !== undefined
			const reader = h.view
				.onMount(ReaderReady({chapter: screen.readyChapter, generation: screen.readerGeneration}))
				.style(PANE)
				.children(
					hasNotice &&
						SafeArea<never>()
							.prop('edges', {bottom: 'off', left: 'additive', right: 'additive', top: 'additive'})
							.style({
								paddingTop: Boolean.match(screen.bars, {onFalse: Function.constant(0), onTrue: Function.constant(40)})
							})
							.children(
								parts.readingNotice.catalogue !== undefined &&
									controls.Notice(h, parts.readingNotice.catalogue.text, parts.readingNotice.catalogue.retry),
								parts.readingNotice.save !== undefined && controls.Notice(h, parts.readingNotice.save)
							),
					parts.reader
				)
			const beside = screen.reader !== undefined && screen.wide
			const pushed = screen.reader !== undefined && !screen.wide
			const readerBar = {
				...parts.toolbar,
				actions: Array.filter(parts.toolbar.actions, action => parts.list === undefined || action.repeatsList !== true)
			}

			return screen
				.resize(h.view, 'layout')
				.style(styles.frame)
				.children(
					Stack<never>()
						.style(styles.frame)
						.prop('nativeContainerBackgroundColor', nativeColor(scheme, colors.canvas))
						.children(
							pane('list', scheme)
								.prop('statusBarHidden', beside && !screen.bars)
								.prop('homeIndicatorHidden', beside && !screen.bars)
								.children(
									Boolean.match(beside, {
										onFalse: () => ListDetail(h, parts.library, scheme, system, {scrollRows: true}),
										onTrue: () =>
											h.view.style(styles.panes).children(
												parts.list !== undefined &&
													SafeArea<never>()
														.style({width: screen.listWidth})
														.prop('edges', {
															bottom: 'off',
															left: 'additive',
															right: 'additive',
															top: Boolean.match(screen.bars, {
																onFalse: Function.constant('off'),
																onTrue: Function.constant('additive')
															})
														})
														.children(
															screen.bars && PaneToolbar(h, scheme, parts.library.list.toolbar, undefined, system),
															h.scroll
																.key(`${screen.series}:beside`)
																.style({
																	...PANE,
																	borderRightColor: nativeColor(scheme, colors.rule),
																	borderRightWidth: 1
																})
																.contentContainerStyle(styles.rows)
																.prop('contentInsetAdjustmentBehavior', 'automatic')
																.prop('accessibilityLabel', 'Chapters')
																.children(Search(h, parts.library.search, scheme), parts.list)
														),
												reader
											)
									}),
									beside && header(h, screen, readerBar)
								),
							pushed &&
								screen.selection
									.back(pane('reader', scheme), 'dismissed')
									.prop('statusBarHidden', !screen.bars)
									.prop('homeIndicatorHidden', !screen.bars)
									.children(reader, header(h, screen, parts.toolbar))
						),
					parts.notice
				)
		}
	} satisfies NativeDrawing
}
