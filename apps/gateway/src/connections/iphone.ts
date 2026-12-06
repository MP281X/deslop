import type {Native} from '@effect/ui-native'

import {Array, Boolean, Option, pipe} from 'effect'

import type {Destination} from '@deslop/components/model'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {GatewayScreen} from '#app'

import type {ServerId} from './contract.ts'
import type {ServerRow} from './screen.ts'

import {detailHeading, listRow, system} from '#ai-proxy/iphone.ts'
import type {PhoneUi} from '#ai-proxy/iphone.ts'

function tile(scheme: Scheme, row: ServerRow) {
	const palette = palettes[scheme]
	return LogoTile<never>(system, {
		...row.mark,
		scheme,
		symbol: 'link',
		tint: Boolean.match(row.item.problem === undefined, {onFalse: () => palette.error, onTrue: () => palette.secondary})
	})
}

// A server's row: its logo, name and state, with the action that fixes it beside it when it needs one.
export function serverRow(
	host: Native.H<never>,
	screen: GatewayScreen,
	scheme: Scheme,
	row: ServerRow,
	entry: Destination
) {
	return listRow(
		host,
		scheme,
		{
			active: false,
			cover: tile(scheme, row),
			item: {...row.item, id: entry.id},
			select: (el, event) => entry.press(el, event)
		},
		Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(row.action), label =>
				// The action that mends a server, as the system's borderless button.
				screen.connect(
					system
						.Button<never>()
						.prop('label', label)
						.prop('modifiers', [
							{$type: 'buttonStyle', style: 'borderless'},
							{$type: 'disabled', disabled: screen.busy}
						]),
					'buttonPress',
					row.id
				)
			)
		)
	)
}

// A server's page: its name, how it is connected, its host and the action that mends it. Until the directory is read nothing claims the server is gone.
export function serverDetail(host: Native.H<never>, screen: GatewayScreen, ui: PhoneUi, scheme: Scheme, id: ServerId) {
	return pipe(
		screen.servers.rows ?? [],
		Array.findFirst(item => item.id === id),
		Option.match({
			onNone: () => {
				if (screen.servers.rows === undefined) {
					return Boolean.match(screen.servers.problem === undefined, {
						onFalse: Array.empty,
						onTrue: () => [system.Progress<never>()]
					})
				}
				return [ui.empty(host, {line: 'No longer connected', mark: ''})]
			},
			onSome: (row: ServerRow) => [
				detailHeading(scheme, {
					cover: tile(scheme, row),
					line: Array.join([row.state, row.detail], ' · '),
					problem: row.item.problem !== undefined,
					title: row.item.title
				}),
				...pipe(
					Option.fromUndefinedOr(row.action),
					Option.map(label =>
						Option.match(Option.fromUndefinedOr(row.failure), {
							onNone: () =>
								ui.button(host, {disabled: screen.busy, label, press: (el, event) => screen.connect(el, event, id)}),
							// A failed connect says so in place, with Retry for the action.
							onSome: text => ui.notice(host, text, (el, event) => screen.connect(el, event, id))
						})
					),
					Option.toArray
				)
			]
		})
	)
}
