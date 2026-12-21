import {Array, Option} from 'effect'

import {sectionOf} from '@deslop/components/sections'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {SearchInput} from '@deslop/components/web/controls'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Screen, Shell, SEARCH_OR_JUMP} from '@deslop/components/web/shell'

import type {DeployScreen} from '#app'

import {SECTIONS} from './screen.ts'

import {appsTable, emptyLine} from '#home/view.ts'
import type {AppsTableOptions} from '#home/view.ts'
import {machinePage} from '#machine/web.ts'

// An apps page, or with nothing to list its empty state in the list's place.
export function appsPage(h: WebHost, screen: AppsTableOptions) {
	if (Array.isReadonlyArrayEmpty(screen.list) && Array.isReadonlyArrayEmpty(screen.previews)) {
		return [Empty(h, {symbol: sectionOf(SECTIONS, screen.page).symbol, title: screen.emptyLabel})]
	}
	return [...emptyLine(h, screen), appsTable(h, screen)]
}

export function DeployPage(h: WebHost, screen: DeployScreen) {
	const ui = webComponents<never>()
	return Option.getOrElse(shellProblem(h, ui, screen), () =>
		Screen(h).children(
			Shell(h, {
				account: {...screen.accountSignOut, signIn: screen.authenticate},
				app: 'deploy',
				back: Option.none(),
				list: machinePage(h, screen),
				name: 'Deploy',
				notice: screen.notice,
				retry: screen.retry,
				search: screen.jumpField(SearchInput(h, {label: SEARCH_OR_JUMP}).key(screen.jumpKey)),
				sections: []
			}),
			...Option.toArray(accountNotice(h, screen.accountSignOut))
		)
	)
}
