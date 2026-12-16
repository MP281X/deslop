import {Array, Option, Predicate, Struct, pipe} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'

import type {DeployScreen} from '#app'

import type {MonitorParts} from './screen.ts'
import {monitor} from './view.ts'

import {SECTIONS, cornerOf, rowLabel} from '#inventory/screen.ts'
import {cover} from '#inventory/web.ts'
import {opening} from '#machine/web.ts'
import type {Directory} from '#machine/web.ts'

export type App = DeployScreen['list'][number]
export type Machine = Option.Option.Value<DeployScreen['machine']>

function overviewRow(h: WebHost, screen: DeployScreen, app: App) {
	const open = opening(screen, app.id)
	return Row.Root(h, {key: app.id}).children(
		Row.Content(h, {current: open.active, label: rowLabel(app), target: open.link}).children(
			cover(h, app.item, cornerOf(app)),
			Row.Title(h, {text: app.title, wrap: true}),
			Row.Value(h, {text: app.job ? app.next.text : app.status.text, wrap: true})
		)
	)
}

// Keep inventory and detail links available while the hour is pending or unavailable.
export function home(h: WebHost, screen: DeployScreen, directory: Directory, state: MonitorParts) {
	const board = Option.getOrUndefined(directory.board)
	const host = Option.getOrUndefined(screen.machine)
	const ready = Predicate.isNotUndefined(board) && Predicate.isNotUndefined(host)
	const groups = pipe(
		screen.list,
		Array.filter(app => !ready || app.job || app.item.kind === 'port'),
		Array.groupBy(Struct.get('section'))
	)
	const status = screen.history === 'pending' ? 'Reading history…' : 'History unavailable'
	return list(h, {
		key: 'home',
		rows: [
			ready
				? monitor(h, screen, host, board, state)
				: h.div.class('deploy-message').attr('role', 'status').children(status),
			...Array.map(SECTIONS, title => {
				const rows = groups[title] ?? []
				return (
					Array.isReadonlyArrayNonEmpty(rows) &&
					section(
						h,
						title,
						title,
						Array.map(rows, app => overviewRow(h, screen, app))
					)
				)
			})
		]
	})
}
