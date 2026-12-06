import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, pipe} from 'effect'

import type {AtomRegistry} from 'effect/reactivity'

import type {ToolbarAction} from '@deslop/components/model'
import {updateBar} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {noteSplit, unavailable} from '@deslop/components/native/navigation'
import {systemText} from '@deslop/components/native/recycled'
import {pulledList} from '@deslop/components/native/refresh'
import {NativeField} from '@deslop/components/native/search-binding'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {systemColor} from '@deslop/components/system-colors'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'

import type {OpmScreen} from '#app'
import type {OpmReads} from '#reads'

import {ReaderReady} from '#activities/iphone.ts'
import {Series} from '#chapters/contract.ts'
import {ChapterRows, HomeCovers, StaleNotice} from '#library/iphone.ts'
import {toolbarOf} from '#navigation/screen.ts'
import {system, Reader} from '#reader/iphone.ts'

// The open screen's rail lies along the foot, not beside the content, until the window is this wide.
const RAIL_BESIDE = 800

// What fits a round button on the folded bar.
const SHORT = {manga: 'Manga', webcomic: 'Web'}

// A glyph for each series: a book for the manga and a globe for the web.
const GLYPHS = {manga: 'book.closed.fill', webcomic: 'globe'}

// OPM's pixel-art mark.
const MARK =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAqUExURQAAAHpdTPPRt/7n1bONdOS8nvn15symiyohHMC9rf/88Kd0V8mEgYuJfMbPBo0AAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACQSURBVDjLzdJBDsQgCAVQURAqev/rjhibaTLCbPu3vHxCQkqvCuQM4bggFZ/kjFgruwSISrV4ZAKiGpAFIrLBk/wCkQchhAOQu+W6DkBa24DQA20vOgMTpBIAi66aP0ACoDoXBUBE3St4gd7FAYnZSO/dA7PDiJALbhKAL5mA0fmsRXAMdp/TCI4UBRjSu/IBCNIIBENMR2MAAAAldEVYdGRhdGU6Y3JlYXRlADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDDVQOYkAAAAJXRFWHRkYXRlOm1vZGlmeQAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAwpB1emAAAACh0RVh0ZGF0ZTp0aW1lc3RhbXAAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMPMIf0cAAAAASUVORK5CYII='

// The iPhone's home of covers, and its list of every chapter beside the reader, on the Duo folded, open or half open: the system's split view.
export function OpmDuo(h: Native.H<never>, screen: OpmScreen, scheme: Scheme) {
	const ui = nativeComponents<never>({hue: hues.opm, scheme})
	const problem = shellProblem(h, ui, screen)
	if (problem !== undefined) return problem
	const showing = screen.reader !== undefined
	const home = !showing && !screen.listed
	const directory = NativeField(h, {
		key: 'search',
		view: field =>
			noteSplit<never, AtomRegistry.AtomRegistry | OpmReads>(
				h,
				system,
				screen.selection,
				open =>
					Boolean.match(home, {
						onFalse: () =>
							pulledList(h, system, {
								children: [screen.stale && StaleNotice(screen), ChapterRows(h, screen, scheme)],
								key: 'directory',
								modifiers: [
									...field.modifiers('OPM', 'Search', open),
									{$type: 'scrollIndicators', visibility: 'hidden'}
								],
								press: screen.pull,
								pulling: screen.pulling,
								search: {field, input: screen.searchInput, value: screen.searchText},
								selection: Array.fromNullishOr(screen.selection.id)
							}),
						onTrue: () => HomeCovers(h, screen, scheme, open && screen.width < RAIL_BESIDE)
					}),
				open => {
					const chrome = open || !showing || screen.bars
					return system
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
							screen.saveProblem !== undefined && systemText<never>(system, screen.saveProblem, 'footnote'),
							Boolean.match(showing, {
								onFalse: () => unavailable(system, 'Select a chapter'),
								onTrue: () =>
									system.RNHost<never>().children(
										screen
											.readerLayout(
												h.view.key(
													Boolean.match(open, {onFalse: Function.constant('folded'), onTrue: Function.constant('open')})
												),
												open
											)
											.onMount(ReaderReady({chapter: screen.readyChapter, generation: screen.readerGeneration}))
											.style({flex: 1})
											.children(
												Option.getOrUndefined(
													Option.map(Option.fromUndefinedOr(screen.reader), reader => Reader(h, screen, reader, scheme))
												)
											)
									)
							})
						)
				},
				{
					accent: systemColor(scheme, 10),
					// Reading folded or half open, the bar keeps the series choices; open, the rail has them.
					detail: Boolean.match(showing && screen.bars && !screen.innerReader, {
						onFalse: Function.constUndefined,
						onTrue: () => ({
							actions: Array.map(screen.seriesChoices, choice => ({
								id: choice.series,
								label: choice.title,
								nativeText: SHORT[choice.series],
								selected: choice.checked
							})) satisfies readonly ToolbarAction[],
							choose: screen.choose
						})
					}),
					// Read offline, the chapter is the copy saved on this device, which the reader's bar says.
					detailTitle: Boolean.match(showing && screen.offline, {
						onFalse: Function.constUndefined,
						onTrue: Function.constant(SAVED_VIEW)
					}),
					duoArtwork: MARK,
					list: {actions: Array.filter(toolbarOf(screen), action => action.id === 'sign-out'), choose: screen.choose},
					listOnly: home,
					// The icon opens every chapter, the ring shows how far into the chapter you are, the slider switches the series.
					rail: {
						choose: screen.choose,
						icon: {
							id: 'chapters',
							label: Boolean.match(home, {
								onFalse: Function.constant('Home'),
								onTrue: Function.constant('All chapters')
							}),
							source: MARK
						},
						rings: Boolean.match(screen.reading?.page === undefined, {
							onFalse: () => [{fill: screen.reading?.fill ?? 0, symbol: 'book.fill'}],
							onTrue: Array.empty
						}),
						selected: pipe(
							Series.literals,
							Array.findFirstIndex(series => series === screen.series),
							Option.getOrElse(Function.constant(0))
						),
						stops: Array.map(Series.literals, series => ({glyph: GLYPHS[series], label: series}))
					},
					wholeListEmpty: Boolean.match(home, {
						onFalse: Function.constUndefined,
						onTrue: () => HomeCovers(h, screen, scheme, screen.width < RAIL_BESIDE)
					})
				}
			)
	})
	return screen
		.resize(h.view, 'layout')
		.style({flex: 1})
		.children(directory, accountNotice(h, ui, screen.accountSignOut.problem), updateBar(h, system))
}
