import {Array, Function, Option} from 'effect'

import {Control, type ToolbarAction} from '@deslop/components/model'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {sectionsOf, splitPane, type ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame, type Theme} from '@deslop/components/native/theme'
import {Range} from '@deslop/components/range'
import {sectionOf} from '@deslop/components/sections'
import {shellProblem} from '@deslop/components/shell'

import type {DeployScreen} from '#app'

import {HOME, SECTIONS} from './screen.ts'

import {detail} from '#app-detail/iphone.ts'
import {exposuresList} from '#exposures/iphone.ts'
import {home} from '#home/iphone.ts'
import {machinePage} from '#machine/iphone.ts'

// The page's own rows, folded or beside the detail, under its large title; the section menu switches page. The Apps page sorts its rows from the toolbar.
function page(screen: DeployScreen, theme: Theme) {
	const column = {
		notice: screen.notice,
		place: screen.page,
		// The span the machine's chart and the rows' usage read; Exposures read none.
		range: screen.exposuresPage
			? undefined
			: {choose: screen.pickRange, ranges: Range.literals, selected: screen.range},
		title: screen.title,
		toolbar: {
			actions: Array.match(screen.sortChoices, {
				onEmpty: Array.empty<ToolbarAction>,
				onNonEmpty: items => [
					Control.cases.Menu.make({id: 'sort', items, label: 'Sort', nativeSymbol: Option.some('arrow.up.arrow.down')})
				]
			}),
			choose: screen.sortBy
		}
	}
	// The Machine page is titled by the machine's hostname, as on the web.
	if (screen.page === 'machine') {
		const machine = machinePage(screen, theme)
		return {...machine, ...column, title: machine.title} satisfies ColumnOptions<never>
	}
	return {
		...column,
		content: () => {
			if (!screen.exposuresPage) return home(screen, theme)
			if (Array.isReadonlyArrayEmpty(screen.exposures)) {
				return unavailable<never>(system, {symbol: sectionOf(SECTIONS, 'exposures').symbol, title: screen.emptyLabel})
			}
			return exposuresList(screen, theme)
		},
		read: screen.inventoryRead
	} satisfies ColumnOptions<never>
}

// The page's list beside the chosen service, or folded the list with the service pushed over it; the home fills the window alone until one of its rows opens a service beside it.
export function Workspace(h: PhoneHost, screen: DeployScreen) {
	return NativeTheme(h, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.match(shellProblem(h, ui, screen), {
			onNone: () =>
				h.view.style(frame(theme)).children(
					splitPane<never>(h, system, {
						account: screen.accountSignOut,
						detail: {...detail(screen, theme), place: Option.getOrElse(screen.selection.id, () => screen.page)},
						list: page(screen, theme),
						presentation: accountAlert<never>(system, screen.accountSignOut),
						retry: screen.retry,
						search: {input: screen.search, prompt: screen.searchPrompt, query: screen.query},
						sections: sectionsOf(SECTIONS, {choose: screen.choose, selected: screen.page}),
						// The home fills the window until one of its rows is chosen, so the machine isn't drawn twice side by side.
						single: screen.page === HOME && Option.isNone(screen.selection.id)
					})
				),
			onSome: Function.identity
		})
	})
}
