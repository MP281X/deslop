import {Array, Option, Predicate} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {list} from '@deslop/components/web/split'

import type {DeployScreen} from '#app'

import {monitor, previewLink, restartBadge} from './view.ts'

import {cornerOf, rowLabel} from '#inventory/screen.ts'
import {cover} from '#inventory/web.ts'
import {opening} from '#machine/web.ts'

export type App = DeployScreen['list'][number]
export type Machine = Option.Option.Value<DeployScreen['machine']>

function overviewRow(h: WebHost, screen: DeployScreen, app: App) {
	const open = opening(screen, app.id)
	const content =
		app.page === 'previews'
			? previewLink(h, app)
			: Row.Content(h, {current: open.active, label: rowLabel(app), target: open.link})
	return Row.Root(h, {key: app.id}).children(
		content.children(
			cover(h, app.item, cornerOf(app)),
			Row.Title(h, {text: app.title}),
			restartBadge(h, app.restarts),
			Row.Value(h, {text: app.trailing})
		)
	)
}

export function home(h: WebHost, screen: DeployScreen) {
	const host = Option.getOrUndefined(screen.machine)
	const apps = screen.page === 'apps'

	const status = screen.history === 'pending' ? 'Reading history…' : 'History unavailable'
	return list(h, {
		key: screen.page,
		rows: [
			Array.isReadonlyArrayEmpty(screen.list) &&
				h.div.class('deploy-message').attr('role', 'status').children(screen.emptyLabel),
			apps && Option.isNone(screen.board) && h.div.class('deploy-message').attr('role', 'status').children(status),
			apps && Predicate.isNotUndefined(host) && monitor(h, screen, host, screen.processBoard),
			...Array.map(screen.simple, app => overviewRow(h, screen, app))
		]
	})
}
