import {Array, Boolean, Function, Option, pipe} from 'effect'

import {buttonStyle, disabled} from '@expo/ui/swift-ui/modifiers'

import {neutralTint} from '@deslop/components/native/expo-ui'
import {failed, loading, unavailable} from '@deslop/components/native/navigation'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {GatewayScreen} from '#app'

import type {ServerId} from './contract.ts'
import type {ServerRow} from './screen.ts'

import {entryRow, heading, page, section, system, titled} from '#ai-proxy/iphone.ts'
import type {PhoneHost} from '#ai-proxy/iphone.ts'

function serverTile(scheme: Scheme, row: ServerRow) {
	const palette = palettes[scheme]
	return LogoTile<never>(system, {
		...row.mark,
		scheme,
		symbol: 'link',
		tint: Boolean.match(row.item.problem === undefined, {onFalse: () => palette.error, onTrue: () => palette.secondary})
	})
}

// The action that mends a server, as the system's bordered button.
function mend(screen: GatewayScreen, label: string, id: ServerId) {
	return screen.connect(
		system
			.Button<never>()
			.prop('label', label)
			.prop('modifiers', [buttonStyle('bordered'), neutralTint, disabled(screen.busy)]),
		'buttonPress',
		id
	)
}

// A server's row: its logo, name and state, with the action that fixes it below when it needs one.
export function serverRow(
	h: PhoneHost,
	screen: GatewayScreen,
	scheme: Scheme,
	row: ServerRow,
	options: {
		readonly chevron: boolean
		readonly color: string
		readonly id: string
		// What follows the server's own line.
		readonly more: string
		readonly select: Parameters<typeof entryRow>[2]['select']
	}
) {
	return entryRow(h, scheme, {
		action: Option.getOrUndefined(Option.map(Option.fromUndefinedOr(row.action), label => mend(screen, label, row.id))),
		chevron: options.chevron,
		color: options.color,
		id: options.id,
		line: row.item.problem?.reason ?? `${row.item.summary ?? row.item.line} · ${options.more}`,
		problem: row.item.problem !== undefined,
		select: options.select,
		tile: serverTile(scheme, row),
		title: row.item.title
	})
}

// A server's page: its name, how it is connected, its host and the action that mends it. Until the directory is read nothing claims the server is gone.
export function serverDetail(screen: GatewayScreen, scheme: Scheme, id: ServerId) {
	return pipe(
		screen.servers.rows ?? [],
		Array.findFirst(item => item.id === id),
		Option.match({
			onNone: () => {
				if (screen.servers.rows !== undefined) {
					return unavailable(system, 'No longer connected', undefined, undefined, 'link')
				}
				if (screen.servers.problem === undefined) return loading(system)
				if (screen.servers.retry) return failed(system, screen.servers.problem, screen.retry)
				return unavailable(system, screen.servers.problem, undefined, undefined, 'exclamationmark.triangle')
			},
			onSome: (row: ServerRow) =>
				page(`server:${id}`, [
					section(
						'heading',
						'',
						heading(scheme, {
							cover: serverTile(scheme, row),
							line: Array.join([row.state, row.detail], ' · '),
							problem: row.item.problem !== undefined
						})
					),
					// A failed connect says so in place, with Retry for the action.
					row.action !== undefined &&
						section(
							'action',
							'',
							system
								.Stack<never>()
								.key('action')
								.prop('spacing', 12)
								.children(
									row.failure !== undefined && titled(row.failure, ''),
									system.Spacer<never>(),
									mend(
										screen,
										Boolean.match(row.failure === undefined, {
											onFalse: Function.constant('Retry'),
											onTrue: Function.constant(row.action)
										}),
										id
									)
								)
						)
				])
		})
	)
}
