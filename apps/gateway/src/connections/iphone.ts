import {Option} from 'effect'

import {system} from '@deslop/components/native/grouped'
import {list, row, section} from '@deslop/components/native/pane'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {countFormat} from '@deslop/runtime/shared/format'

import type {ServerId} from './contract.ts'
import type {ServerRow} from './screen.ts'

// A server's logo, or a link symbol for one nobody has a logo for.
export function serverTile(scheme: Scheme, server: ServerRow) {
	return LogoTile<never>(system, {
		...Option.getOrUndefined(server.mark),
		scheme,
		symbol: 'link',
		tint: palettes[scheme].secondary
	})
}

// A server's page under its chart: how many tools it offers.
export function serverDetail(options: {
	readonly chart: ReturnType<typeof section<never>>
	readonly id: ServerId
	readonly tools: number
}) {
	return list<never>(system, {
		key: `server:${options.id}`,
		rows: [
			options.chart,
			section<never>(
				system,
				'tools',
				'',
				row<never>(system, {id: 'tools', name: 'Tools', value: countFormat.format(options.tools)})
			)
		]
	})
}
