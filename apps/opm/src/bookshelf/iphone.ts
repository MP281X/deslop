import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, pipe} from 'effect'

import type {ToolbarAction} from '@deslop/components/model'
import {updateBar} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {DuoDisplay, Hinge} from '@deslop/components/native/duo'
import {placedToolbar, unavailable} from '@deslop/components/native/navigation'
import {Rail} from '@deslop/components/native/rail'
import {systemText} from '@deslop/components/native/recycled'
import {pulledList} from '@deslop/components/native/refresh'
import {NativeField} from '@deslop/components/native/search-binding'
import {accountNotice, problemScreen, shellProblem} from '@deslop/components/shell'
import {hues, palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {OpmScreen} from '#app'

import {ReaderReady} from '#activities/iphone.ts'
import {Series} from '#chapters/contract.ts'
import {ChapterRows, HomeCovers} from '#library/iphone.ts'
import {toolbarOf} from '#navigation/screen.ts'
import {system, Reader} from '#reader/iphone.ts'

// The open screen's rail lies along the foot, not beside the content, until the window is this wide.
const RAIL_BESIDE = 800

// A glyph for each series: a book for the manga and a globe for the web.
const GLYPHS = {manga: 'book.closed.fill', webcomic: 'globe'}

// What fits a round button on the folded rail.
const SHORT = {manga: 'Manga', webcomic: 'Web'}

// OPM's pixel-art mark.
const MARK =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAqUExURQAAAHpdTPPRt/7n1bONdOS8nvn15symiyohHMC9rf/88Kd0V8mEgYuJfMbPBo0AAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACQSURBVDjLzdJBDsQgCAVQURAqev/rjhibaTLCbPu3vHxCQkqvCuQM4bggFZ/kjFgruwSISrV4ZAKiGpAFIrLBk/wCkQchhAOQu+W6DkBa24DQA20vOgMTpBIAi66aP0ACoDoXBUBE3St4gd7FAYnZSO/dA7PDiJALbhKAL5mA0fmsRXAMdp/TCI4UBRjSu/IBCNIIBENMR2MAAAAldEVYdGRhdGU6Y3JlYXRlADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDDVQOYkAAAAJXRFWHRkYXRlOm1vZGlmeQAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAwpB1emAAAACh0RVh0ZGF0ZTp0aW1lc3RhbXAAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMPMIf0cAAAAASUVORK5CYII='

// The iPhone's home of covers, its list of every chapter and its reader, on the Duo folded, open or half open.
export function OpmDuo(h: Native.H<never>, screen: OpmScreen, scheme: Scheme) {
	const ui = nativeComponents<never>({hue: hues.opm, scheme})
	const problem = shellProblem(h, ui, screen)
	if (problem !== undefined) return problem
	if (screen.failed) return problemScreen(h, ui, {retry: screen.retry, text: 'Couldn’t load chapters'})
	return DuoDisplay(h, {
		view: pose => {
			const showing = screen.reader !== undefined
			const open = pose.display === 'inner' && !pose.halfOpen
			const home = !showing && !screen.listed
			const split = open && (!showing || !screen.listHidden)
			const chrome = open || !showing || screen.bars
			// The icon opens every chapter, the ring shows how far into the chapter you are, the slider switches the series.
			function railed<R>(content: Native.NoTextInput<never, R>) {
				return Rail<never, R>(
					system,
					{
						choose: screen.choose,
						glyphs: Array.map(Series.literals, series => GLYPHS[series]),
						icon: {
							id: 'chapters',
							label: Boolean.match(home, {
								onFalse: Function.constant('Home'),
								onTrue: Function.constant('All chapters')
							}),
							source: MARK
						},
						rings: [{fill: screen.reading?.fill ?? 0, symbol: 'book.fill'}],
						selected: pipe(
							Series.literals,
							Array.findFirstIndex(series => series === screen.series),
							Option.getOrElse(Function.constant(0))
						),
						stops: Series.literals
					},
					content
				)
			}
			const toolbar = {
				actions: [
					// Reading folded the rail is out of the way, so the series choices stay in the bar.
					...Boolean.match(showing && !open, {
						onFalse: Array.empty<ToolbarAction>,
						onTrue: () =>
							Array.map(screen.seriesChoices, choice => ({
								id: choice.series,
								label: choice.title,
								nativeText: SHORT[choice.series],
								selected: choice.checked
							}))
					}),
					...Array.filter(
						toolbarOf(screen),
						action => action.id === 'sign-out' || (!open && showing && action.id === 'back')
					)
				] satisfies readonly ToolbarAction[],
				choose: screen.choose
			}
			const directory = NativeField(h, {
				key: 'search',
				view: field =>
					pulledList(h, system, {
						children: [
							screen.stale && unavailable(system, 'Chapters may be out of date', 'Retry', screen.retryCatalogue),
							ChapterRows(h, screen, scheme, open)
						],
						key: 'directory',
						modifiers: field.modifiers('OPM', 'Search', open, screen.searchText),
						press: screen.pull,
						pulling: screen.pulling,
						search: {field, input: screen.searchInput, value: screen.searchText}
					})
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
					screen.stale && !split && unavailable(system, 'Chapters may be out of date', 'Retry', screen.retryCatalogue),
					screen.saveProblem !== undefined && systemText<never>(system, screen.saveProblem, 'footnote'),
					system.RNHost<never>().children(
						screen
							.readerLayout(h.view.key(pose.display), open)
							.onMount(ReaderReady({chapter: screen.readyChapter, generation: screen.readerGeneration}))
							.style({flex: 1})
							.children(
								Option.getOrUndefined(
									Option.map(Option.fromUndefinedOr(screen.reader), reader => Reader(h, screen, reader, scheme))
								)
							)
					)
				)
			const content = Boolean.match(open, {
				onFalse: () => Boolean.match(showing, {onFalse: () => railed(directory), onTrue: () => detail}),
				onTrue: () =>
					railed(
						system
							.Stack<never>()
							.prop('spacing', 0)
							.children(
								split &&
									system
										.Group<never>()
										.key('directory')
										.prop('modifiers', [{$type: 'frame', width: screen.listWidth}])
										.children(directory),
								Boolean.match(showing, {onFalse: () => unavailable(system, 'Select a chapter'), onTrue: () => detail})
							)
					)
			})
			const navigation = system
				.Navigation<never>()
				.children(
					placedToolbar(
						system,
						Boolean.match(home, {
							onFalse: () => content,
							onTrue: () => railed(HomeCovers(h, screen, scheme, pose.display === 'inner' && pose.width < RAIL_BESIDE))
						}),
						Boolean.match(chrome && !home, {onFalse: Function.constUndefined, onTrue: () => toolbar}),
						'bottomBar'
					)
				)
			return pose.size(h.view.style({flex: 1})).children(
				screen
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
						accountNotice(h, ui, screen.accountSignOut.problem),
						chrome && updateBar(h, system)
					)
			)
		}
	})
}
