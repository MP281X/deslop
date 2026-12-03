import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, HashSet, Option, pipe} from 'effect'

import type {AtomRegistry} from 'effect/reactivity'
import type {View} from 'effect/ui'

import type {PaneLeaf, ToolbarAction} from '@deslop/components/model'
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
import {PORTRAITS} from '#chapters/view.ts'
import type {ChapterRow} from '#library/screen.ts'
import {system, image, Reader} from '#reader/view.ts'

// OPM's pixel-art mark.
const MARK =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAqUExURQAAAHpdTPPRt/7n1bONdOS8nvn15symiyohHMC9rf/88Kd0V8mEgYuJfMbPBo0AAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACQSURBVDjLzdJBDsQgCAVQURAqev/rjhibaTLCbPu3vHxCQkqvCuQM4bggFZ/kjFgruwSISrV4ZAKiGpAFIrLBk/wCkQchhAOQu+W6DkBa24DQA20vOgMTpBIAi66aP0ACoDoXBUBE3St4gd7FAYnZSO/dA7PDiJALbhKAL5mA0fmsRXAMdp/TCI4UBRjSu/IBCNIIBENMR2MAAAAldEVYdGRhdGU6Y3JlYXRlADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDDVQOYkAAAAJXRFWHRkYXRlOm1vZGlmeQAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAwpB1emAAAACh0RVh0ZGF0ZTp0aW1lc3RhbXAAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMPMIf0cAAAAASUVORK5CYII='

type H = Native.H<never>
export type ChapterLeaf = PaneLeaf<Native.NoTextInput<never>>
export type ReaderNeeds = AtomRegistry.AtomRegistry | OpmReads
type Drawing = OpmUi<H, ChapterLeaf, View.Content<never, ReaderNeeds>>

function chapters(h: H, screen: OpmScreen, scheme: Scheme, compact: boolean) {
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

export function drawingFor(scheme: Scheme) {
	return {
		chapters: (h, pane) => chapters(h, pane.screen, scheme, false),
		...nativeComponents<never>({hue: hues.opm, scheme}),
		mark: MARK,
		reader: (h, screen, reader) => Reader(h, screen, reader, scheme),
		stage: (h, screen, parts) =>
			DuoDisplay(h, {
				view: pose => {
					const showing = screen.reader !== undefined
					const open = pose.display === 'inner' && !pose.halfOpen
					const split = open && (!showing || !screen.listHidden)
					const chrome = open || !showing || screen.bars
					const toolbar = {
						actions: [
							...Array.map(screen.seriesChoices, choice => ({
								id: choice.series,
								label: choice.title,
								nativeImage: PORTRAITS[choice.series],
								selected: choice.checked
							})),
							...Array.filter(
								parts.toolbar.actions,
								action => action.id === 'sign-out' || (!open && action.id === 'back')
							)
						] satisfies readonly ToolbarAction[],
						choose: screen.choose
					}
					const directory = NativeField(h, {
						key: 'search',
						view: field =>
							field
								.bind(
									screen.searchInput(
										system.List<never>().prop('modifiers', field.modifiers('OPM', 'Search', open, screen.searchText)),
										'searchInput'
									),
									screen.searchText
								)
								.children(
									screen.stale && unavailable(system, 'Chapters may be out of date', 'Retry', screen.retryCatalogue),
									chapters(h, screen, scheme, open)
								)
					})
					const detail = system
						.Column<never>()
						.key('reader')
						.prop('spacing', 0)
						.prop('modifiers', [
							{$type: 'frame', maxHeight: 10_000, maxWidth: 10_000},
							...Boolean.match(chrome, {
								onFalse: () => [{$type: 'ignoreSafeArea', edges: 'all', regions: 'container'}],
								onTrue: Array.empty
							}),
							{$type: 'readerChrome', hidden: !chrome}
						])
						.children(
							parts.readingNotice.catalogue !== undefined &&
								!split &&
								unavailable(system, parts.readingNotice.catalogue.text, 'Retry', parts.readingNotice.catalogue.retry),
							parts.readingNotice.save !== undefined && systemText<never>(system, parts.readingNotice.save, 'footnote'),
							system.RNHost<never>().children(
								screen
									.readerLayout(h.view.key(pose.display), open)
									.onMount(ReaderReady({chapter: screen.readyChapter, generation: screen.readerGeneration}))
									.style({flex: 1})
									.children(parts.reader)
							)
						)
					const content = Boolean.match(open, {
						onFalse: () => Boolean.match(showing, {onFalse: () => directory, onTrue: () => detail}),
						onTrue: () =>
							system
								.Stack<never>()
								.prop('spacing', 0)
								.prop('modifiers', [{$type: 'duoArtwork', source: MARK}])
								.children(
									split &&
										system
											.Group<never>()
											.key('directory')
											.prop('modifiers', [{$type: 'frame', width: screen.listWidth}])
											.children(directory),
									Boolean.match(showing, {onFalse: () => unavailable(system, 'Select a chapter'), onTrue: () => detail})
								)
					})
					const navigation = system
						.Navigation<never>()
						.children(
							placedToolbar(
								system,
								content,
								Boolean.match(chrome, {onFalse: Function.constUndefined, onTrue: () => toolbar}),
								'bottomBar'
							)
						)
					return screen
						.resize(h.view, 'layout')
						.style({flex: 1})
						.children(
							Hinge<never>(system, pose),
							system
								.Host<never>()
								.style({flex: 1})
								.prop('seedColor', palettes[scheme].accent.opm)
								.children(
									Boolean.match(pose.halfOpen, {
										onFalse: () => navigation,
										onTrue: () =>
											system
												.Arrangement<never>()
												.prop('modifiers', [{$type: 'arrangementViewStyle', style: 'split'}])
												.children(
													showing && system.Slot<never>().prop('name', 'primary').children(navigation),
													system
														.Slot<never>()
														.prop('name', 'secondary')
														.children(
															Boolean.match(showing, {
																onFalse: () => navigation,
																onTrue: () => system.Navigation<never>().children(directory)
															})
														)
												)
									})
								),
							parts.notice,
							chrome && updateBar(h, system)
						)
				}
			})
	} satisfies Drawing
}
