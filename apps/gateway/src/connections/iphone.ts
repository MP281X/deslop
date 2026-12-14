import {Array, Function, Option} from 'effect'

import {fact, list, row, rowAction, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import type {Scheme} from '@deslop/components/tokens'
import {iphonePalettes} from '@deslop/components/tokens'

import type {GatewayScreen} from '#app'

import type {ServerRow} from './screen.ts'

import {failures, intervals} from '#figure/iphone.ts'
import type {DirectoryData} from '#gateway/screen.ts'

export function serverTone(scheme: Scheme, server: ServerRow) {
	return iphonePalettes[scheme][Option.getOrElse(server.tone, Function.constant('ink2' as const))]
}

// A server's logo, or a link symbol for one nobody has a logo for.
export function serverTile(scheme: Scheme, server: ServerRow) {
	return LogoTile<never>(system, {
		...Option.getOrUndefined(server.mark),
		scheme,
		symbol: 'link',
		tint: iphonePalettes[scheme].ink2
	})
}

// What a server that needs him offers, on its row and on its page: its one action, and whether the connect it started is on its way, when a spinner takes the action's place and every other row stays usable.
export function serverFix(screen: GatewayScreen, server: ServerRow) {
	return {
		action: Option.getOrUndefined(
			Option.map(server.action, label =>
				rowAction<never>(system, {disabled: screen.busy, label}, el => screen.connect(el, 'buttonPress', server.id))
			)
		),
		pending: Option.contains(screen.connecting, server.id)
	}
}

export function serverColumn(screen: GatewayScreen, theme: Theme, server: DirectoryData['servers'][number]) {
	return {
		content: () =>
			list<never>(system, {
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
									color: serverTone(theme.scheme, server),
									id: 'attention',
									name: problem,
									wrap: true
								})
							)
						)
					),
					failures(screen, theme, [screen.servers, screen.mcpUsage]),
					...Option.match(server.calls, {
						onNone: Array.empty,
						onSome: called => [
							section<never>(
								system,
								'calls',
								'',
								fact<never>(system, theme, {id: 'calls', name: 'Calls', value: called.total})
							),
							intervals(theme, 'Calls by Interval', called.intervals)
						]
					}),
					Array.isReadonlyArrayNonEmpty(server.names) &&
						section<never>(
							system,
							'tools',
							'Tools',
							Array.map(server.names, name => fact<never>(system, theme, {id: name, name, wrap: true}))
						)
				]
			}),
		read: READY,
		subtitle: server.host,
		title: server.name
	} satisfies ColumnOptions<never>
}
