import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, HashSet, Match, Number, Option, Predicate, Schema, pipe} from 'effect'

import type {AtomRegistry} from 'effect/reactivity'
import type {View} from 'effect/ui'

import type {PaneLeaf} from '@deslop/components/model'
import {updateBar} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {DuoDisplay, Hinge} from '@deslop/components/native/duo'
import {contextMenu} from '@deslop/components/native/expo-ui'
import {placedToolbar, unavailable} from '@deslop/components/native/navigation'
import {recycled, systemText} from '@deslop/components/native/recycled'
import {singleRow} from '@deslop/components/native/row-action'
import {NativeField} from '@deslop/components/native/search-binding'
import {hues, palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {OpmScreen} from '#app'
import type {OpmReads} from '#reads'
import type {OpmUi} from '#view'

import {ReaderReady} from '#activities/view.ts'
import {Series, SERIES_NAMES} from '#chapters/contract.ts'
import type {CoverHalf} from '#chapters/screen.ts'
import type {ChapterRow} from '#library/screen.ts'
import {system, image, Reader, readerTitle} from '#reader/view.ts'

// OPM's pixel-art mark.
const MARK =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAqUExURQAAAHpdTPPRt/7n1bONdOS8nvn15symiyohHMC9rf/88Kd0V8mEgYuJfMbPBo0AAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACQSURBVDjLzdJBDsQgCAVQURAqev/rjhibaTLCbPu3vHxCQkqvCuQM4bggFZ/kjFgruwSISrV4ZAKiGpAFIrLBk/wCkQchhAOQu+W6DkBa24DQA20vOgMTpBIAi66aP0ACoDoXBUBE3St4gd7FAYnZSO/dA7PDiJALbhKAL5mA0fmsRXAMdp/TCI4UBRjSu/IBCNIIBENMR2MAAAAldEVYdGRhdGU6Y3JlYXRlADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDDVQOYkAAAAJXRFWHRkYXRlOm1vZGlmeQAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAwpB1emAAAACh0RVh0ZGF0ZTp0aW1lc3RhbXAAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMPMIf0cAAAAASUVORK5CYII='

type H = Native.H<never>
export type ChapterLeaf = PaneLeaf<Native.NoTextInput<never>>
export type ReaderNeeds = AtomRegistry.AtomRegistry | OpmReads
type Drawing = OpmUi<H, ChapterLeaf, View.Content<never, ReaderNeeds>>

function halves<R>(primary: Native.NoTextInput<never, R>, secondary: Native.NoTextInput<never, R>) {
	return system
		.Arrangement<never>()
		.prop('modifiers', [{$type: 'arrangementViewStyle', style: 'split'}])
		.children(
			system.Slot<never>().prop('name', 'primary').children(primary),
			system.Slot<never>().prop('name', 'secondary').children(secondary)
		)
}

function cover(h: H, screen: OpmScreen, row: ChapterRow, width?: number) {
	const frame = Option.match(Option.fromUndefinedOr(width), {
		onNone: () => ({$type: 'aspectRatio', contentMode: 'fit', ratio: 1 / 1.42}),
		onSome: size => ({$type: 'frame', height: size * 1.42, width: size})
	})
	return system
		.Group<never>()
		.prop('modifiers', [frame])
		.children(
			system.RNHost<never>().children(
				h.view.style({backgroundColor: '#77777733', borderRadius: 8, flex: 1, overflow: 'hidden'}).children(
					Option.getOrUndefined(
						pipe(
							Option.fromUndefinedOr(row.cover),
							Option.filter(() => HashSet.has(screen.loadCovers, row.data.id)),
							Option.map(src =>
								screen
									.settle(screen.settle(image(src), 'load', row.data.id, src), 'error', row.data.id, src)
									.prop('resizeMode', 'cover')
									.style({height: '100%', width: '100%'})
							)
						)
					),
					row.progress !== undefined &&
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
									width: `${row.progress.ratio * 100}%`
								})
							)
				)
			)
		)
}

function shelf(h: H, screen: OpmScreen, half?: CoverHalf) {
	const compact = screen.reader !== undefined
	const coverWidth = Boolean.match(half !== undefined && screen.width < screen.height, {
		onFalse: Function.constUndefined,
		onTrue: () => Number.max(100, (screen.height / 2 - 338) / 1.42)
	})
	const rows = pipe(
		screen.chapters.rows,
		Array.chunksOf(Boolean.match(compact, {onFalse: Function.constant(2), onTrue: Function.constant(1)})),
		Array.filter((_, index) => half === undefined || (half === 'primary') === (index % 2 === 0))
	)
	const resume = Boolean.match(half === 'secondary', {
		onFalse: () => screen.continueReading,
		onTrue: Function.constUndefined
	})
	const id = Boolean.match(screen.reader === undefined, {
		onFalse: () => `${screen.series}:beside`,
		onTrue: () => `${screen.series}:library`
	})
	return system.Group<never>().children(
		resume !== undefined &&
			screen.selection
				.select(
					system.Button<never>().prop('modifiers', [{$type: 'buttonStyle', style: 'plain'}]),
					'buttonPress',
					resume.data.id
				)
				.children(
					system
						.Stack<never>()
						.prop('modifiers', [{$type: 'contentShape', shape: 'rectangle'}])
						.children(
							cover(h, screen, resume, 46),
							system
								.Column<never>()
								.prop('alignment', 'leading')
								.children(
									systemText<never>(system, 'Continue reading', 'caption'),
									systemText<never>(system, resume.data.title, 'headline'),
									systemText<never>(system, `${SERIES_NAMES[screen.series]} · ${resume.state}`, 'subheadline')
								),
							system.Spacer<never>(),
							system.Image<never>().prop('systemName', 'play.fill')
						)
				),
		recycled(
			h,
			system,
			rows,
			row => row[0].data.id,
			row =>
				system
					.Stack<never>()
					.prop('alignment', 'top')
					.prop('spacing', 14)
					.children(
						Array.map(row, chapter => {
							const label = system
								.Column<never>()
								.prop('alignment', 'leading')
								.prop('spacing', 4)
								.children(
									!compact && cover(h, screen, chapter, coverWidth),
									systemText<never>(system, chapter.data.title, 'headline'),
									chapter.arc !== '' &&
										system
											.Text<never>()
											.prop('text', chapter.arc)
											.prop('modifiers', [
												{$type: 'font', textStyle: 'caption'},
												{$type: 'lineLimit', limit: 1}
											]),
									systemText<never>(system, chapter.date, 'caption'),
									systemText<never>(system, chapter.state, 'caption')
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
										onFalse: () =>
											system
												.Group<never>()
												.prop('modifiers', [{$type: 'frame', maxWidth: 10_000}])
												.children(label),
										onTrue: () =>
											system
												.Stack<never>()
												.prop('modifiers', [{$type: 'contentShape', shape: 'rectangle'}])
												.children(cover(h, screen, chapter, 46), label, system.Spacer<never>())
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
						!compact &&
							row.length === 1 &&
							system.Spacer<never>().prop('modifiers', [{$type: 'frame', maxWidth: 10_000}])
					),
			source =>
				screen.coverRange(
					source,
					id,
					Array.map(rows, row => Array.map(row, chapter => chapter.data.id)),
					half,
					resume?.data.id
				)
		)
	)
}

export function drawingFor(scheme: Scheme) {
	return {
		...nativeComponents<never>({hue: hues.opm, scheme}),
		chapters: (h, pane) => shelf(h, pane.screen),
		mark: MARK,
		reader: (h, screen, reader) => Reader(h, screen, reader, scheme),
		stage: (h, screen, parts) =>
			DuoDisplay(h, {
				view: pose => {
					const showing = screen.reader !== undefined
					const split = showing && (pose.halfOpen || (screen.bars && !screen.listHidden && screen.wide))
					const listBar = {
						...parts.library.list.toolbar,
						actions: Array.filter(parts.library.list.toolbar?.actions ?? [], action => action.id !== 'series'),
						choose: screen.choose
					}
					function list(half?: CoverHalf) {
						const body = pipe(
							Match.value(screen),
							// The second half of a spread shelf repeats neither the spinner nor the empty state.
							Match.when(
								{waiting: true},
								() =>
									half !== 'secondary' && (screen.stale || !screen.hideInitialPlaceholder) && system.Progress<never>()
							),
							Match.when(
								{chapters: {empty: true}},
								() =>
									half !== 'secondary' &&
									Boolean.match(screen.chapters.query === '', {
										onFalse: () => unavailable(system, 'No chapters match', 'Clear filter', screen.clearSearch),
										onTrue: () => unavailable(system, 'No chapters')
									})
							),
							Match.orElse(() => shelf(h, screen, half))
						)
						const picker = screen
							.choose(
								system
									.Picker<never>()
									.prop('label', 'Series')
									.prop('selection', screen.series)
									.prop('modifiers', [{$type: 'pickerStyle', style: 'segmented'}]),
								'selectionChange',
								event => {
									if (Predicate.hasProperty(event, 'selection') && Schema.is(Series)(event.selection)) {
										return event.selection
									}
									return undefined
								}
							)
							.children(
								system
									.Slot<never>()
									.prop('name', 'content')
									.children(
										Array.map(screen.seriesChoices, choice =>
											system
												.Text<never>()
												.prop('text', choice.title)
												.prop('modifiers', [{$type: 'tag', tag: choice.series}])
										)
									)
							)
						if (half === 'secondary') {
							return system.Navigation<never>().children(
								system
									.List<never>()
									.prop('modifiers', [{$type: 'listStyle', style: 'plain'}])
									.children(picker, body)
							)
						}

						return NativeField(h, {
							key: 'search',
							view: field =>
								system
									.Navigation<never>()
									.children(
										placedToolbar(
											system,
											field
												.bind(
													screen.searchInput(
														system.List<never>().prop('modifiers', field.modifiers('OPM', 'Search')),
														'searchInput'
													),
													screen.searchText
												)
												.children(
													half === undefined && picker,
													screen.stale &&
														unavailable(system, 'Chapters may be out of date', 'Retry', screen.retryCatalogue),
													body
												),
											listBar,
											'topBarTrailing'
										)
									)
						})
					}
					const readerBar = {
						...parts.toolbar,
						actions: Array.filter(parts.toolbar.actions, action => !split || action.repeatsList !== true)
					}
					const detail = system.Navigation<never>().children(
						placedToolbar(
							system,
							system
								.Column<never>()
								.prop('spacing', 0)
								.prop('modifiers', [
									{
										$type: 'ignoreSafeArea',
										edges: 'all',
										regions: Boolean.match(screen.bars, {
											onFalse: Function.constant('container'),
											onTrue: Function.constant('keyboard')
										})
									},
									{$type: 'readerChrome', hidden: !screen.bars}
								])
								.children(
									readerTitle(screen),
									parts.readingNotice.catalogue !== undefined &&
										unavailable(
											system,
											parts.readingNotice.catalogue.text,
											'Retry',
											parts.readingNotice.catalogue.retry
										),
									parts.readingNotice.save !== undefined &&
										systemText<never>(system, parts.readingNotice.save, 'footnote'),
									system.RNHost<never>().children(
										screen
											.readerLayout(h.view.key(pose.display), pose.display === 'inner')
											.onMount(ReaderReady({chapter: screen.readyChapter, generation: screen.readerGeneration}))
											.style({flex: 1})
											.children(parts.reader)
									)
								),
							readerBar
						)
					)
					const content = pipe(
						Match.value({display: pose.display, halfOpen: pose.halfOpen, showing, split}),
						Match.when({display: 'inner', showing: false}, () => halves(list('primary'), list('secondary'))),
						Match.when({showing: false}, () => list()),
						Match.when({split: false}, () => detail),
						Match.when({halfOpen: true}, () => halves(detail, list())),
						Match.when({display: 'inner'}, () => halves(list(), detail)),
						Match.orElse(() =>
							system
								.Stack<never>()
								.prop('spacing', 0)
								.children(
									system
										.Group<never>()
										.prop('modifiers', [{$type: 'frame', width: screen.listWidth}])
										.children(list()),
									detail
								)
						)
					)
					return screen
						.resize(h.view, 'layout')
						.style({flex: 1})
						.children(
							Hinge<never>(system, pose),
							system.Host<never>().style({flex: 1}).prop('seedColor', palettes[scheme].accent.opm).children(content),
							parts.notice,
							(!showing || screen.bars) && updateBar(h, system)
						)
				}
			})
	} satisfies Drawing
}
