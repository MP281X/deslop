import {Array, Function, Option} from 'effect'

import {countFormat} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import {list, row, rowAction, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {GatewayScreen} from '#app'

import type {ServerRow} from './screen.ts'

import {PAGE_CHART, spanned, usageCell} from '#figure/iphone.ts'
import type {Directory} from '#figure/iphone.ts'
import {barsOf, callsOver} from '#usage/screen.ts'

// A server's logo, or a link symbol for one nobody has a logo for.
export function serverTile(scheme: Scheme, server: ServerRow) {
	return LogoTile<never>(system, {
		...Option.getOrUndefined(server.mark),
		scheme,
		symbol: 'link',
		tint: palettes[scheme].secondary
	})
}

// What a server that needs him offers, on its row and on its page: its one action in the app's hue, and whether the connect it started is on its way, when a spinner takes the action's place and every other row stays usable.
export function serverFix(screen: GatewayScreen, hue: string, server: ServerRow) {
	return {
		action: Option.getOrUndefined(
			Option.map(server.action, label =>
				rowAction<never>(system, {disabled: false, hue, label}, el => screen.connect(el, 'buttonPress', server.id))
			)
		),
		pending: Option.contains(screen.connecting, server.id)
	}
}

// A server's page, drawn at once from the servers held: why it needs him with the action that answers it, its calls over the range, which alone wait on the calls' read, then each tool it lists, by the name its discovery gave.
export function serverColumn(
	h: PhoneHost,
	screen: GatewayScreen,
	scheme: Scheme,
	directory: Directory,
	server: ServerRow
) {
	return {
		content: () =>
			BoardState(h, {
				key: `detail:server:${server.id}`,
				props: {
					first: Option.match(directory.board, {onNone: Function.constant(0), onSome: found => found.first}),
					span: Option.some(screen.directory.usagePeriod)
				},
				view: state => {
					const called = Option.filter(spanned(directory.board, Option.fromUndefinedOr(state.slot)), () =>
						Option.isSome(screen.mcpUsage.value)
					)
					return list<never>(system, {
						key: `server:${server.id}`,
						rows: [
							...Option.toArray(
								Option.map(server.problem, problem =>
									section<never>(
										system,
										'attention',
										'',
										row<never>(system, {
											...serverFix(screen, directory.hue, server),
											color: palettes[scheme].error,
											id: 'attention',
											name: problem,
											wrap: true
										})
									)
								)
							),
							usageCell(screen, scheme, {
								drawn: Option.map(called, found => ({
									board: found.board,
									figure: {
										detail: Option.none(),
										unit: 'calls',
										value: countFormat.format(callsOver(found.board, found.slots, server.id))
									},
									up: barsOf(found.board, directory.hue).servers[server.id] ?? []
								})),
								failed: 'Couldn’t Load Calls',
								height: PAGE_CHART,
								hue: directory.hue,
								pick: state.pick,
								ranged: true,
								read: screen.mcpUsage,
								reserved: {detail: Option.none(), unit: 'calls', value: '000'}
							}),
							Array.isReadonlyArrayNonEmpty(server.names) &&
								section<never>(
									system,
									'tools',
									'Tools',
									Array.map(server.names, name => row<never>(system, {id: `tool:${name}`, mono: true, name}))
								)
						]
					})
				}
			}),
		read: READY,
		// Where it answers stays under its name; why it needs him is on the page, with its action.
		subtitle: server.host,
		title: server.name
	} satisfies ColumnOptions<never>
}
