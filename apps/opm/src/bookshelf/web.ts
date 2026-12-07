import {Array, Function, Option} from 'effect'

import type {Html} from 'effect/ui/html'

import {READY} from '@deslop/components/panes'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {webComponents} from '@deslop/components/web/components'
import {headerActions, rangeControl, splitPane} from '@deslop/components/web/split'

import type {OpmScreen} from '#app'

import {OpmRoute, Range} from '#library/screen.ts'
import {detail, home} from '#library/web.ts'
import {LEAVE_SERIES, toolbarOf} from '#navigation/screen.ts'
import {ReaderPage} from '#reader/web.ts'

// What the chapters' read stands at: waiting, failed, empty or ready.
function chaptersRead(screen: OpmScreen) {
	if (screen.failed) return {loading: false, problem: Option.some('Couldn’t load chapters'), retry: false}
	if (screen.waiting) return {...READY, loading: true}
	if (Array.isReadonlyArrayEmpty(screen.shelves.manga) && Array.isReadonlyArrayEmpty(screen.shelves.webcomic)) {
		return {loading: false, problem: Option.some('No chapters'), retry: false}
	}
	return READY
}

// OPM's one screen: the series with the chapters over the range beside the chapters of the one chosen, and a chapter filling the screen once opened.
export function OpmPage(h: Html.H<never>, screen: OpmScreen) {
	const ui = webComponents<never>({hue: hues.opm})
	return Option.match(shellProblem(h, ui, screen, Option.none()), {
		onNone: () => {
			const read = chaptersRead(screen)
			const toolbar = {
				actions: Array.filter(toolbarOf(screen), action => action.id === 'sign-out'),
				choose: screen.choose
			}
			return h.div.children(
				screen.reader === undefined
					? splitPane(h, {
							back: Option.map(screen.directory.selection, () => ({
								href: OpmRoute.print(OpmRoute.Library({params: {}, search: {}})),
								press: (el, event) => screen.choose(el, event, () => Option.some(LEAVE_SERIES))
							})),
							detail: detail(h, screen, read),
							list: {
								content: () => home(h, screen),
								controls: [
									rangeControl(h, {choose: screen.choose, ranges: Range.literals, selected: screen.range}),
									headerActions(h, toolbar)
								],
								read,
								title: 'OPM'
							},
							retry: screen.retry
						})
					: ReaderPage(h, screen, screen.reader),
				...Option.toArray(accountNotice(h, ui, screen.accountSignOut.problem))
			)
		},
		onSome: Function.identity
	})
}
