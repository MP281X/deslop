import {Array, Boolean, Function, Option, pipe} from 'effect'

import {Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {PaletteAction} from '@deslop/components/model'
import {accountNotice, problemScreen, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {Layout, Notice, Search, WatchLayout} from '@deslop/components/web'
import {webComponents} from '@deslop/components/web/components'
import {HardFrame, HardHeader} from '@deslop/components/web/header'

import type {OpmScreen} from '#app'

import {BackFocus, ChapterList} from '#library/web.ts'
import {resized, toolbarOf} from '#navigation/screen.ts'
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

// The page: the covers of every chapter, or the list of them beside the chapter being read, under the hard bar: the logo opens every chapter from the home and goes back from anywhere else, the figures say how far into the chapter you are, the glyphs switch the series.
export function OpmPage(h: Html.H<never>, screen: OpmScreen) {
	// A problem keeps the bar, with the logo that opens every chapter.
	const header = HardHeader(h, {
		figures: [],
		leading: screen
			.choose(h.button.attr('type', 'button'), 'click', Function.constant('chapters'))
			.attr('aria-label', 'All chapters')
			.children(h.img.attrs({alt: '', 'data-pixel': '', src: mark}), h.span.children('OPM'))
	})
	const problem = shellProblem(h, drawing, screen, header)
	if (problem !== undefined) return problem
	if (screen.failed) return problemScreen(h, drawing, {header, retry: screen.retry, text: 'Couldn’t load chapters'})
	const home = screen.reader === undefined && !screen.listed
	const listBeside = !home && (screen.wide || screen.reader === undefined)
	const back = pipe(
		Option.fromUndefinedOr(screen.reader),
		Option.filter(() => !listBeside),
		Option.map(
			reader =>
				({id: `reader:${reader.id}:back`, label: 'Chapters', press: screen.selection.back}) satisfies PaletteAction
		)
	)
	const editions = Array.map(screen.seriesChoices, choice => ({
		id: choice.series,
		label: choice.title,
		press: (el, event) => screen.choose(el, event, () => choice.series)
	})) satisfies readonly PaletteAction[]
	const chapters = Boolean.match(listBeside && !screen.waiting, {
		onFalse: Array.empty<PaletteAction>,
		onTrue: () =>
			Array.map(
				screen.chapters.rows,
				row =>
					({
						id: row.data.id,
						label: row.data.title,
						press: (el, event) => screen.selection.select(el, event, row.data.id)
					}) satisfies PaletteAction
			)
	})
	const logo = h.button.attr('type', 'button')
	const notice = screen.stale && Notice(h, 'Chapters may be out of date', screen.retryCatalogue)
	return screen
		.watch(
			h.div,
			Mount.map(WatchLayout({}), size => resized(size))
		)
		.class('design-book-reader')
		.children(
			Layout(h, {
				commands: [...editions, ...Option.toArray(back), ...chapters],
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
						leading: Boolean.match(Option.isSome(back), {
							onFalse: () => screen.choose(logo, 'click', Function.constant('chapters')),
							onTrue: () => screen.selection.back(logo, 'click')
						})
							.attr(
								'aria-label',
								Boolean.match(Option.isSome(back), {
									onFalse: () =>
										Boolean.match(home, {
											onFalse: Function.constant('Home'),
											onTrue: Function.constant('All chapters')
										}),
									onTrue: Function.constant('Chapters')
								})
							)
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
							actions: Boolean.match(screen.signOut, {
								onFalse: Array.empty,
								onTrue: () => Array.filter(toolbarOf(screen), action => action.id === 'sign-out')
							}),
							choose: screen.choose
						}
					}),
					Boolean.match(home, {
						onFalse: () =>
							h.div.class('design-book-reader-panes').children(
								screen.reader !== undefined &&
									h.section
										.class('design-book-reader-reader-pane')
										.attr('aria-label', screen.reader.title)
										.children(
											!listBeside && notice,
											screen.saveProblem !== undefined && Notice(h, screen.saveProblem),
											WebReader(h, screen, screen.reader)
										),
								listBeside &&
									h.section
										.class(
											'design-book-reader-list-pane',
											screen.reader === undefined && 'design-book-reader-list-alone'
										)
										.attr('aria-label', 'Chapters')
										.style({'--list-width': `${screen.listWidth}px`})
										.children(
											h.div.class('design-book-reader-list').children(
												notice,
												Boolean.match(screen.waiting, {
													onFalse: () => {
														if (!screen.chapters.empty) return ChapterList(h, screen, screen.chapters.rows, false)
														if (screen.chapters.query === '') return drawing.empty(h, {line: 'No chapters', mark})
														return drawing.message(h, 'No chapters match', [
															drawing.button(h, {label: 'Clear filter', press: screen.clearSearch})
														])
													},
													onTrue: () => drawing.skeleton(h)
												})
											),
											h.div
												.class('design-book-reader-search')
												.children(
													Search(h, {
														clear: screen.clearSearch,
														input: screen.searchInput,
														label: 'Search',
														value: screen.searchText
													})
												)
										)
							),
						onTrue: () =>
							h.div
								.class('design-opm-home')
								.attr('aria-label', 'Chapters')
								.children(
									notice,
									Boolean.match(screen.waiting, {
										onFalse: () => {
											if (Array.isReadonlyArrayEmpty(screen.shelf)) return drawing.empty(h, {line: 'No chapters', mark})
											return ChapterList(h, screen, screen.shelf, true)
										},
										onTrue: () => drawing.skeleton(h)
									})
								)
					})
				)
			}),
			accountNotice(h, drawing, screen.accountSignOut.problem)
		)
}
