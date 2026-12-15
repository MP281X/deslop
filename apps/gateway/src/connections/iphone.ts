import {Array, Function, Option} from 'effect'

import {countFormat} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import {list, opensMark, row, rowAction, section, stateMark} from '@deslop/components/native/pane'
import type {ColumnLayout, ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import type {Scheme} from '@deslop/components/tokens'
import {iphonePalettes} from '@deslop/components/tokens'

import type {GatewayScreen} from '#app'

import type {ServerRow} from './screen.ts'

import {spanned, usageCell} from '#figure/iphone.ts'
import type {Directory} from '#figure/iphone.ts'
import {DirectoryPane, paneId} from '#gateway/screen.ts'
import {callsOver} from '#usage/screen.ts'

// A server's logo, or a link symbol for one nobody has a logo for.
function serverTile(scheme: Scheme, server: ServerRow) {
	return LogoTile<never>(system, {
		...Option.getOrUndefined(server.mark),
		scheme,
		symbol: 'link',
		tint: iphonePalettes[scheme].ink2
	})
}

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

function serverState(server: ServerRow) {
	return Option.match(server.flag, {
		onNone: () => ({label: 'Connected', tone: 'healthy' as const}),
		onSome: flag => ({label: flag.label, tone: flag.tone === 'quiet' ? ('progress' as const) : flag.tone})
	})
}

export function serverRow(screen: GatewayScreen, theme: Theme, server: ServerRow, layout: ColumnLayout) {
	const state = serverState(server)
	const fix = serverFix(screen, server)
	// In the narrow sidebar or beside Reconnect the status fits under the name.
	const inline = !layout.beside && (state.tone === 'healthy' || state.label === 'Expired')
	const status = system
		.Stack<never>()
		.prop('spacing', 4)
		.prop('modifiers', [
			Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
			Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme][state.tone]}),
			Modifier.cases.accessibilityElement.make({children: 'combine'}),
			Modifier.cases.accessibilityLabel.make({label: Option.getOrElse(server.problem, () => state.label)})
		])
		.children(
			stateMark<never>(system, theme.scheme, state.tone, state.label),
			inline && system.Text<never>().prop('text', state.label)
		)
	return row<never>(system, theme, {
		// The detail already offers Sign In or Reconnect beside the sidebar.
		action: layout.beside
			? status
			: system
					.Stack<never>()
					.prop('spacing', 8)
					.children(status, fix.action ?? opensMark<never>(system, 'inside')),
		id: paneId(DirectoryPane.cases.Server.make({id: server.id})),
		mark: serverTile(theme.scheme, server),
		name: server.name,
		pending: fix.pending,
		subtitle: inline ? undefined : state.label,
		subtitleColor: inline ? undefined : iphonePalettes[theme.scheme][state.tone]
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
											...serverFix(screen, server),
											color: iphonePalettes[theme.scheme][serverState(server).tone],
											id: 'attention',
											mark: serverTile(theme.scheme, server),
											name: problem,
											wrap: true
										})
									)
								)
							),
							...usageCell(screen, theme, {
								drawn: Option.map(called, found => ({
									axis: found.drawing.axis,
									figure: {
										detail: Option.none(),
										unit: 'calls',
										value: countFormat.format(callsOver(found.board, found.slots, server.id))
									},
									unit: 'count' as const,
									up: found.drawing.bars.servers[server.id] ?? []
								})),
								failed: 'Couldn’t load calls',
								pick: state.pick,
								read: screen.mcpUsage,
								reserved: {detail: Option.none(), unit: 'calls', value: '000'}
							}),
							Array.isReadonlyArrayNonEmpty(server.names) &&
								section<never>(
									system,
									'tools',
									'Tools',
									Array.map(server.names, name =>
										row<never>(system, theme, {
											id: `tool:${name}`,
											mark: LogoTile<never>(system, {scheme: theme.scheme, symbol: 'wrench'}),
											name,
											wrap: true
										})
									)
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
