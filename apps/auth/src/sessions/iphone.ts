import {Option, pipe} from 'effect'

import type {ToolbarActionOptions} from '@deslop/components/model'
import type {heroMetrics} from '@deslop/components/native/hero'
import type {chartCell} from '@deslop/components/native/pane'
import {list, row, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import {browserMarks, deviceSymbol} from './shared.ts'

import type {BoardRow} from '#home/screen.ts'

// A session's logo on the neutral tile: its browser mark with the device symbol at its corner, or the device symbol alone when the browser has no mark; this browser is in the app's colour.
export function SessionTile(scheme: Scheme, session: BoardRow) {
	const device = deviceSymbol(session.device)
	return LogoTile<never>(system, {
		scheme,
		tint: session.current ? palettes[scheme].accent.auth : palettes[scheme].secondary,
		...pipe(
			session.browser,
			Option.liftPredicate(name => name === 'Chrome' || name === 'Safari'),
			Option.match({onNone: () => ({symbol: device}), onSome: name => ({badge: device, source: browserMarks[name]})})
		)
	})
}

// The one way to end another browser session: the detail's toolbar asks, the alert confirms. Ending it is destructive, so it carries the system's trash.
export function endAction(session: BoardRow) {
	return {id: `end:${session.id}`, label: 'End session', nativeSymbol: 'trash'} satisfies ToolbarActionOptions
}

// A session's page: KPI strip over its chart and where it is from.
export function sessionDetail(options: {
	readonly chart: ReturnType<typeof chartCell<never>>
	readonly hero: ReturnType<typeof heroMetrics<never>>
	readonly session: BoardRow
}) {
	return list<never>(system, {
		key: `session:${options.session.id}`,
		rows: [
			options.hero,
			options.chart,
			section<never>(system, 'session', '', [
				row<never>(system, {id: 'address', name: 'Address', value: options.session.address})
			])
		]
	})
}
