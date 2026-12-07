import {Array, Function, Option, pipe} from 'effect'

import {Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {accountNotice, problemScreen, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {webComponents} from '@deslop/components/web/components'
import {Notice} from '@deslop/components/web/controls'
import {HardFrame, HardHeader} from '@deslop/components/web/header'
import {WatchLayout} from '@deslop/components/web/layout'
import {Layout} from '@deslop/components/web/pane'

import type {OpmScreen} from '#app'

import type {ChapterRow} from '#library/screen.ts'
import {BackFocus, ChapterList} from '#library/web.ts'
import {Message, toolbarOf} from '#navigation/screen.ts'
import {WebReader} from '#reader/web.ts'

// The series as glyphs, a book for the manga and a globe for the web.
const GLYPHS = {
	manga:
		"data:image/svg+xml,%3Csvg%20xmlns%3D'http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg'%20viewBox%3D'0%200%2024%2024'%20fill%3D'none'%20stroke%3D'black'%20stroke-width%3D'2'%20stroke-linecap%3D'round'%20stroke-linejoin%3D'round'%3E%3Cpath%20d%3D'M6%203h12a1%201%200%200%201%201%201v16a1%201%200%200%201-1%201H6a2%202%200%200%201-2-2V5a2%202%200%200%201%202-2z'%2F%3E%3Cpath%20d%3D'M8%203v18'%2F%3E%3C%2Fsvg%3E",
	webcomic:
		"data:image/svg+xml,%3Csvg%20xmlns%3D'http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg'%20viewBox%3D'0%200%2024%2024'%20fill%3D'none'%20stroke%3D'black'%20stroke-width%3D'2'%20stroke-linecap%3D'round'%20stroke-linejoin%3D'round'%3E%3Ccircle%20cx%3D'12'%20cy%3D'12'%20r%3D'9'%2F%3E%3Cpath%20d%3D'M3%2012h18'%2F%3E%3Cpath%20d%3D'M12%203c3%203%203%2015%200%2018M12%203c-3%203-3%2015%200%2018'%2F%3E%3C%2Fsvg%3E"
}

const drawing = webComponents<never>({hue: hues.opm})

const mark = new URL('../web/icon.svg', import.meta.url).href

// Chapters found before the last failed refresh may be out of date.
function staleNotice(h: Html.H<never>, screen: OpmScreen) {
	return screen.stale && Notice(h, 'Chapters may be out of date', Option.some(screen.retryCatalogue))
}

// A skeleton while the chapters load, the empty state when there are none, else their list.
function Chapters(h: Html.H<never>, screen: OpmScreen, rows: readonly ChapterRow[], options: {readonly home: boolean}) {
	if (screen.waiting) return drawing.skeleton(h)
	if (Array.isReadonlyArrayEmpty(rows)) return drawing.empty(h, {line: 'No chapters', mark})
	return ChapterList(h, screen, rows, options)
}

// The open chapter, and the chapter list beside it when there is room or nothing is open; the notice sits in whichever pane leads.
function ReaderPanes(h: Html.H<never>, screen: OpmScreen, options: {readonly listBeside: boolean}) {
	const notice = staleNotice(h, screen)
	return h.div.class('design-book-reader-panes').children(
		screen.reader !== undefined &&
			h.section
				.class('design-book-reader-reader-pane')
				.attr('aria-label', screen.reader.title)
				.children(
					!options.listBeside && notice,
					screen.saveProblem !== undefined && Notice(h, screen.saveProblem, Option.none()),
					WebReader(h, screen, screen.reader)
				),
		options.listBeside &&
			h.section
				.class('design-book-reader-list-pane', screen.reader === undefined && 'design-book-reader-list-alone')
				.attr('aria-label', 'Chapters')
				.style({'--list-width': `${screen.listWidth}px`})
				.children(
					h.div
						.class('design-book-reader-list')
						.children(notice, Chapters(h, screen, screen.chapters.rows, {home: false}))
				)
	)
}

// The page: the covers of every chapter, or the list of them beside the chapter being read, under the hard bar: the logo opens every chapter from the home and goes back from anywhere else, the figures say how far into the chapter you are, the glyphs switch the series.
export function OpmPage(h: Html.H<never>, screen: OpmScreen) {
	// A problem keeps the bar, with the logo that opens every chapter.
	const header = HardHeader(h, {
		figures: [],
		leading: screen
			.choose(h.button.attr('type', 'button'), 'click', () => Option.some('chapters'))
			.attr('aria-label', 'All chapters')
			.children(h.img.attrs({alt: '', 'data-pixel': '', src: mark}), h.span.children('OPM'))
	})
	return Option.getOrElse(shellProblem(h, drawing, screen, Option.some(header)), () => {
		if (screen.failed) return problemScreen(h, drawing, {header, retry: screen.retry, text: 'Couldn’t load chapters'})
		const home = screen.reader === undefined && !screen.listed
		const listBeside = !home && (screen.wide || screen.reader === undefined)
		const back = Option.filter(Option.fromUndefinedOr(screen.reader), () => !listBeside)
		const logo = h.button.attr('type', 'button')
		const rootLabel = home ? 'All chapters' : 'Home'
		return screen
			.watch(
				h.div,
				Mount.map(WatchLayout({}), size => Message.Layout(size))
			)
			.class('design-book-reader')
			.children(
				Layout(h, {
					content: HardFrame(
						h,
						HardHeader(h, {
							figures: [
								{
									label: 'Chapter',
									value: pipe(
										Option.fromUndefinedOr(screen.reading),
										Option.map(place => `${place.number}`),
										Option.getOrElse(Function.constant('—'))
									)
								},
								{
									label: 'Page',
									value: pipe(
										Option.fromUndefinedOr(screen.reading),
										Option.flatMap(place =>
											Option.map(Option.fromUndefinedOr(place.page), page => `${page}/${place.count}`)
										),
										Option.getOrElse(Function.constant('—'))
									)
								}
							],
							leading: (Option.isSome(back)
								? screen.selection.back(logo, 'click')
								: screen.choose(logo, 'click', () => Option.some('chapters'))
							)
								.attr('aria-label', Option.isSome(back) ? 'Chapters' : rootLabel)
								.onMount(
									BackFocus({
										chapter: Option.match(back, {onNone: Function.constUndefined, onSome: () => screen.reader?.id})
									})
								)
								.children(h.img.attrs({alt: '', 'data-pixel': '', src: mark}), h.span.children('OPM')),
							range: {
								choose: screen.choose,
								items: Array.map(screen.seriesChoices, choice => ({
									checked: choice.checked,
									id: choice.series,
									label: choice.title,
									source: GLYPHS[choice.series]
								})),
								label: 'Series'
							},
							toolbar: {
								actions: screen.signOut
									? Array.filter(toolbarOf(screen), action => action.id === 'sign-out')
									: Array.empty(),
								choose: screen.choose
							}
						}),
						home
							? h.div
									.class('design-opm-home')
									.attr('aria-label', 'Chapters')
									.children(staleNotice(h, screen), Chapters(h, screen, screen.shelf, {home: true}))
							: ReaderPanes(h, screen, {listBeside})
					)
				}),
				...Option.toArray(accountNotice(h, drawing, screen.accountSignOut.problem))
			)
	})
}
