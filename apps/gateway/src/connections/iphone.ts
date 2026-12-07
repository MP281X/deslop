import {Array, Option, pipe} from 'effect'

import {disabled} from '@expo/ui/swift-ui/modifiers'

import {bordered, page, section, system, titled} from '@deslop/components/native/grouped'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {loading, unavailable} from '@deslop/components/native/navigation'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {GatewayScreen} from '#app'

import type {ServerId} from './contract.ts'
import type {ServerRow} from './screen.ts'

import {entryRow, heading} from '#ai-proxy/iphone.ts'

function serverTile(scheme: Scheme, row: ServerRow) {
	const palette = palettes[scheme]
	return LogoTile<never>(system, {
		...Option.getOrUndefined(row.mark),
		scheme,
		symbol: 'link',
		tint: Option.isNone(row.item.problem) ? palette.secondary : palette.error
	})
}

// The action that mends a server, as the system's bordered button.
function mend(screen: GatewayScreen, label: string, id: ServerId) {
	return screen.connect(bordered(label, [disabled(screen.busy)]), 'buttonPress', id)
}

// A server's row: its logo, name and state, with the action that fixes it below when it needs one.
export function serverRow(
	h: PhoneHost,
	screen: GatewayScreen,
	scheme: Scheme,
	row: ServerRow,
	options: {
		readonly chevron: boolean
		readonly id: string
		// What follows the server's own line.
		readonly more: string
		readonly select: Parameters<typeof entryRow>[2]['select']
	}
) {
	return entryRow(h, scheme, {
		action: Option.getOrUndefined(Option.map(row.action, label => mend(screen, label, row.id))),
		chevron: options.chevron,
		id: options.id,
		line: Option.match(row.item.problem, {
			onNone: () => `${Option.getOrElse(row.item.summary, () => row.item.line)} · ${options.more}`,
			onSome: problem => problem.reason
		}),
		problem: Option.isSome(row.item.problem),
		select: options.select,
		tile: serverTile(scheme, row),
		title: row.item.title
	})
}

// A server's page: its name, how it is connected, its host and the action that mends it. Until the directory is read nothing claims the server is gone.
export function serverDetail(screen: GatewayScreen, scheme: Scheme, id: ServerId) {
	return pipe(
		screen.servers.rows,
		Option.getOrElse(Array.empty<ServerRow>),
		Array.findFirst(item => item.id === id),
		Option.match({
			onNone: () => {
				if (Option.isSome(screen.servers.rows)) {
					return unavailable(system, 'No longer connected', Option.none(), 'link')
				}
				return Option.match(screen.servers.problem, {
					onNone: () => loading(system),
					onSome: problem =>
						unavailable(
							system,
							problem,
							Option.liftPredicate({label: 'Retry', press: screen.retry}, () => screen.servers.retry),
							'exclamationmark.triangle'
						)
				})
			},
			onSome: (row: ServerRow) =>
				page(
					`server:${id}`,
					[
						section(
							'heading',
							'',
							heading(scheme, {
								cover: serverTile(scheme, row),
								line: Array.join([row.state, row.detail], ' · '),
								problem: Option.isSome(row.item.problem)
							})
						),
						// A failed connect says so in place, with Retry for the action.
						...Option.toArray(
							Option.map(row.action, label =>
								section(
									'action',
									'',
									system
										.Stack<never>()
										.key('action')
										.prop('spacing', 12)
										.children(
											...Option.toArray(Option.map(row.failure, failure => titled(failure, ''))),
											system.Spacer<never>(),
											mend(screen, Option.isNone(row.failure) ? label : 'Retry', id)
										)
								)
							)
						)
					],
					Option.none()
				)
		})
	)
}
