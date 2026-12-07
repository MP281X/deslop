import {Array, Option, pipe} from 'effect'

import type {Html} from 'effect/ui/html'

import type {Destination} from '@deslop/components/model'
import {LogoTile} from '@deslop/components/web/tile'

import type {GatewayScreen} from '#app'

import type {ServerId} from './contract.ts'
import type {ServerRow} from './screen.ts'

import type {WebUi} from '#ai-proxy/web.ts'
import {DirectoryPane} from '#gateway/screen.ts'

function tile(host: Html.H<never>, row: ServerRow) {
	return LogoTile(host, {...Option.getOrUndefined(row.mark), symbol: 'link', tint: 'currentColor'})
}

// A server's row, with the action that fixes it beside the row when it needs one.
export function serverRow(host: Html.H<never>, screen: GatewayScreen, ui: WebUi, row: ServerRow, entry: Destination) {
	const link = ui.row(host, {
		active: Option.contains(screen.directory.selection.id, entry.id),
		cover: tile(host, row),
		href: screen.directory.href(DirectoryPane.cases.Server.make({id: row.id})),
		item: row.item,
		select: (el, event) => entry.press(el, event)
	})
	return Option.match(row.action, {
		onNone: () => link,
		onSome: label =>
			ui.rowWithAction(
				host,
				row.id,
				link,
				ui.button(host, {disabled: screen.busy, label, press: (el, event) => screen.connect(el, event, row.id)})
			)
	})
}

// A server's page: its name, how it is connected, its host and the action that mends it. Until the directory is read nothing claims the server is gone.
export function serverDetail(host: Html.H<never>, screen: GatewayScreen, ui: WebUi, id: ServerId) {
	return pipe(
		screen.servers.rows,
		Option.getOrElse(Array.empty<ServerRow>),
		Array.findFirst(item => item.id === id),
		Option.match({
			onNone: () => {
				if (Option.isNone(screen.servers.rows)) {
					return Option.isNone(screen.servers.problem) ? [ui.message(host, 'Loading server…', [])] : Array.empty()
				}
				return [ui.empty(host, {line: 'No longer connected', mark: ''})]
			},
			onSome: (row: ServerRow) => [
				ui.headline(host, {
					...(Option.isSome(row.item.problem) && {dot: 'error' as const}),
					lead: tile(host, row),
					line: Array.join([row.state, row.detail], ' · '),
					title: row.item.title
				}),
				...pipe(
					row.action,
					Option.map(label =>
						Option.match(row.failure, {
							onNone: () =>
								ui.button(host, {disabled: screen.busy, label, press: (el, event) => screen.connect(el, event, id)}),
							// A failed connect says so in place, with Retry for the action.
							onSome: text =>
								ui.notice(
									host,
									text,
									Option.some((el, event) => screen.connect(el, event, id))
								)
						})
					),
					Option.toArray
				)
			]
		})
	)
}
