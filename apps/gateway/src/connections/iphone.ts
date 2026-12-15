import {Array, Function, Option, Predicate} from 'effect'

import {countFormat} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import {list, opensMark, readingBar, row, rowAction, section, stateMark} from '@deslop/components/native/pane'
import type {ColumnLayout, ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {GatewayScreen} from '#app'

import {serverState} from './screen.ts'
import type {ServerRow} from './screen.ts'

import {readingWidth, spanned, usageCell} from '#figure/iphone.ts'
import type {Directory} from '#figure/iphone.ts'
import {DirectoryPane, paneId} from '#gateway/screen.ts'

// What a server that needs him offers, on its row and on its page: its one action, and whether the connect it started is on its way, when a spinner takes the action's place and every other row stays usable.
function serverFix(screen: GatewayScreen, server: ServerRow) {
	return {
		action: Option.getOrUndefined(
			Option.map(server.action, label =>
				rowAction<never>(system, {disabled: screen.busy, label}, el => screen.connect(el, 'buttonPress', server.id))
			)
		),
		pending: Option.contains(screen.connecting, server.id)
	}
}

// The state dot leaves the trailing column for usage or the action to reconnect.
export function serverRow(
	screen: GatewayScreen,
	theme: Theme,
	server: ServerRow,
	layout: ColumnLayout,
	calls: Option.Option<number>,
	most: number
) {
	const state = serverState(server)
	const fix = serverFix(screen, server)
	const reading = Option.getOrUndefined(
		Option.map(calls, count =>
			readingBar<never>(system, theme.scheme, {
				fraction: most > 0 ? count / most : 0,
				value: countFormat.format(count),
				width: readingWidth(theme)
			})
		)
	)
	return row<never>(system, theme, {
		action:
			fix.action ??
			system
				.Stack<never>()
				.prop('spacing', 8)
				.children(reading, !layout.beside && opensMark<never>(system, 'inside')),
		id: paneId(DirectoryPane.cases.Server.make({id: server.id})),
		mark: LogoTile<never>(system, {
			...Option.getOrUndefined(server.mark),
			scheme: theme.scheme,
			state: state.state,
			stateLabel: state.label,
			symbol: 'link',
			tint: iphonePalettes[theme.scheme].ink2
		}),
		name: server.name,
		pending: fix.pending,

		value: Predicate.isUndefined(fix.action) && Option.isNone(calls) ? '—' : undefined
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
		content: layout =>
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
											...(!layout.beside && serverFix(screen, server)),
											color: iphonePalettes[theme.scheme][status.state],
											id: 'attention',
											mark: stateMark<never>(system, theme.scheme, status.state, problem),
											name: problem,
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
