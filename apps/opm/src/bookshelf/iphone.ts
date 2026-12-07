import type {Native} from '@effect/ui-native'

import {Array, Function, Option, pipe} from 'effect'

import type {AtomRegistry} from 'effect/reactivity'

import type {ToolbarActionOptions} from '@deslop/components/model'
import {updateBar} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {unavailable} from '@deslop/components/native/navigation'
import {noteSplit} from '@deslop/components/native/note-split'
import {systemText} from '@deslop/components/native/recycled'
import {pulledList} from '@deslop/components/native/refresh'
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
	return Option.getOrElse(shellProblem(h, ui, screen, Option.none()), () => {
		const showing = screen.reader !== undefined
		const home = !showing && !screen.listed
		const directory = noteSplit<never, AtomRegistry.AtomRegistry | OpmReads>(
			h,
			system,
			{...screen.selection, id: Option.fromUndefinedOr(screen.selection.id)},
			pane =>
				home
					? HomeCovers(h, screen, scheme, {barBelow: pane.openDirectory && screen.width < RAIL_BESIDE})
					: pulledList(h, system, {
							children: [screen.stale && StaleNotice(screen), ChapterRows(h, screen, scheme)],
							key: 'directory',
							modifiers: [{$type: 'scrollIndicators', visibility: 'hidden'}],
							press: screen.pull,
							pulling: screen.pulling,
							selection: Array.fromNullishOr(screen.selection.id)
						}),
			pane => {
				const chrome = pane.openDirectory || !showing || screen.bars
				const layout = pane.openDirectory ? 'open' : 'folded'
				return system
					.Column<never>()
					.key('reader')
					.prop('spacing', 0)
					.prop('modifiers', [
						{$type: 'frame', maxHeight: 10_000, maxWidth: 10_000},
						...(chrome ? Array.empty() : [{$type: 'ignoreSafeArea', edges: 'all', regions: 'container'}]),
						{$type: 'readerChrome', hidden: !chrome}
					])
					.children(
						screen.saveProblem !== undefined && systemText<never>(system, screen.saveProblem, 'footnote'),
						showing
							? system.RNHost<never>().children(
									screen
										.readerLayout(h.view.key(layout), pane.openDirectory)
										.onMount(ReaderReady({chapter: screen.readyChapter, generation: screen.readerGeneration}))
										.style({flex: 1})
										.children(
											Option.getOrUndefined(
												Option.map(Option.fromUndefinedOr(screen.reader), reader => Reader(h, screen, reader, scheme))
											)
										)
								)
							: unavailable(system, 'Select a chapter', Option.none())
					)
			},
			{
				accent: systemColor(scheme, 10),
				// Reading folded or half open, the bar keeps the series choices; open, the rail has them.
				detail:
					showing && screen.bars && !screen.innerReader
						? {
								actions: Array.map(screen.seriesChoices, choice => ({
									id: choice.series,
									label: choice.title,
									nativeText: SHORT[choice.series],
									selected: choice.checked
								})) satisfies readonly ToolbarActionOptions[],
								choose: screen.choose
							}
						: undefined,
				// Read offline, the chapter is the copy saved on this device, which the reader's bar says.
				detailTitle: showing && screen.offline ? SAVED_VIEW : undefined,
				duoArtwork: MARK,
				list: {actions: Array.filter(toolbarOf(screen), action => action.id === 'sign-out'), choose: screen.choose},
				listOnly: home,
				// The icon opens every chapter, the ring shows how far into the chapter you are, the slider switches the series.
				rail: {
					choose: screen.choose,
					icon: {id: 'chapters', label: home ? 'All chapters' : 'Home', source: MARK},
					rings:
						screen.reading?.page === undefined ? Array.empty() : [{fill: screen.reading.fill, symbol: 'book.fill'}],
					selected: pipe(
						Series.literals,
						Array.findFirstIndex(series => series === screen.series),
						Option.getOrElse(Function.constant(0))
					),
					stops: Array.map(Series.literals, series => ({glyph: GLYPHS[series], label: series}))
				},
				wholeListEmpty: home ? HomeCovers(h, screen, scheme, {barBelow: screen.width < RAIL_BESIDE}) : undefined
			}
		)
		return screen
			.resize(h.view, 'layout')
			.style({flex: 1})
			.children(directory, ...Option.toArray(accountNotice(h, ui, screen.accountSignOut.problem)), updateBar(h, system))
	})
}
