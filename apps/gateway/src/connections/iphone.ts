import {Array, Function, Option} from 'effect'

import {countFormat} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import {list, row, rowAction, section, stateMark} from '@deslop/components/native/pane'
import type {ColumnLayout, ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {GatewayScreen} from '#app'

import {serverState} from './screen.ts'
import type {ServerRow} from './screen.ts'

import {spanned, trendRow, usageCell} from '#figure/iphone.ts'
import type {Directory} from '#figure/iphone.ts'
import {DirectoryPane, paneId} from '#gateway/screen.ts'

// A server's row on the home: its logo, with the dot of what needs attention, its calls over the range and their count. Its fix waits on its page.
export function serverRow(
	theme: Theme,
	server: ServerRow,
	options: {
		readonly calls: Option.Option<number>
		readonly layout: ColumnLayout
		readonly span: string
		readonly trend: Option.Option<readonly number[]>
	}
) {
	const state = serverState(server)
	const exception = state.state !== 'healthy'
	return trendRow(theme, {
		figure: Option.match(options.calls, {onNone: Function.constant('—'), onSome: count => countFormat.format(count)}),
		id: paneId(DirectoryPane.cases.Server.make({id: server.id})),
		mark: LogoTile<never>(system, {
			...Option.getOrUndefined(server.mark),
			scheme: theme.scheme,
			...(exception && {state: state.state}),
			symbol: 'link',
			tint: iphonePalettes[theme.scheme].ink2
		}),
		name: server.name,
		opens: !options.layout.beside,
		reason: exception ? Option.some(Option.getOrElse(server.problem, () => state.label)) : Option.none(),
		showName: Option.isNone(server.mark),
		span: options.span,
		trend: options.trend
	})
}

// A server's page, drawn at once from the servers held: why it needs him with the action that answers it, its calls over the range, which alone wait on the calls' read, then each tool it lists, by the name its discovery gave.
export function serverColumn(
	h: PhoneHost,
	screen: GatewayScreen,
	theme: Theme,
	directory: Directory,
	server: ServerRow
) {
	const status = serverState(server)
	return {
		content: () =>
			BoardState(h, {
				key: `detail:server:${server.id}`,
				props: {
					first: Option.match(directory.board, {onNone: Function.constant(0), onSome: found => found.first}),
					span: screen.directory.usagePeriod
				},
				view: state => {
					const called = Option.filter(spanned(directory, state.slot), () => Option.isSome(screen.mcpUsage.value))
					return list<never>(system, {
						key: `server:${server.id}`,
						rows: [
							...Option.toArray(
								Option.map(server.problem, problem =>
									section<never>(
										system,
										'attention',
										'',
										row<never>(system, theme, {
											// Its one action, and while the connect it started is on its way, a spinner in its place.
											action: Option.getOrUndefined(
												Option.map(server.action, label =>
													rowAction<never>(system, {disabled: screen.busy, label}, el =>
														screen.connect(el, 'buttonPress', server.id)
													)
												)
											),
											color: iphonePalettes[theme.scheme][status.state],
											id: 'attention',
											mark: stateMark<never>(system, theme.scheme, status.state, problem),
											name: problem,
											pending: Option.contains(screen.connecting, server.id),
											wrap: true
										})
									)
								)
							),
							...usageCell(screen, theme, {
								drawn: Option.map(called, found => ({
									axis: found.drawing.axis,
									incomplete: false,
									unit: 'count' as const,
									up: found.drawing.bars.servers[server.id] ?? []
								})),
								failed: 'Couldn’t load calls',
								pick: state.pick,
								read: screen.mcpUsage
							}),
							Array.isReadonlyArrayNonEmpty(server.names) &&
								section<never>(
									system,
									'tools',
									'Tools',
									Array.map(server.names, name => row<never>(system, theme, {id: `tool:${name}`, name, wrap: true}))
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
