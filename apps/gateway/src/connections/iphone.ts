import {Array, Option} from 'effect'

import type {heroMetrics} from '@deslop/components/native/hero'
import type {chartCell} from '@deslop/components/native/pane'
import {list, row, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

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

// A server's page under its chart: each tool it lists, by the name its discovery gave.
export function serverDetail(options: {
	readonly chart: ReturnType<typeof chartCell<never>>
	readonly hero: ReturnType<typeof heroMetrics<never>>
	readonly id: ServerId
	readonly names: readonly string[]
}) {
	return list<never>(system, {
		key: `server:${options.id}`,
		rows: [
			options.hero,
			options.chart,
			Array.isReadonlyArrayNonEmpty(options.names) &&
				section<never>(
					system,
					'tools',
					'Tools',
					Array.map(options.names, name => row<never>(system, {id: `tool:${name}`, mono: true, name}))
				)
		]
	})
}
