import {Function, Option, pipe} from 'effect'

import type {ToolbarActionOptions} from '@deslop/components/model'
import {system} from '@deslop/components/native/grouped'
import type {chartCell} from '@deslop/components/native/pane'
import {list, row, section} from '@deslop/components/native/pane'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import {browserMarks} from './shared.ts'

import type {BoardRow} from '#home/screen.ts'

// A session's logo on the neutral tile: the browser's own where it has one, else the kind of device it runs on; this browser is in the app's colour.
export function SessionTile(scheme: Scheme, session: BoardRow) {
	return LogoTile<never>(system, {
		scheme,
		tint: session.current ? palettes[scheme].accent.auth : palettes[scheme].secondary,
		...pipe(
			session.browser,
			Option.liftPredicate(name => name === 'Chrome' || name === 'Safari'),
			Option.match({
				onNone: () => ({
					symbol:
						session.device === 'iPhone' || session.device === 'iPad' || session.device === 'Android'
							? 'iphone'
							: 'desktopcomputer'
				}),
				onSome: name => ({source: browserMarks[name]})
			})
		)
	})
}

// The one way to end another browser session: the detail's toolbar asks, the alert confirms. Ending it is destructive, so it carries the system's trash.
export function endAction(session: BoardRow) {
	return {id: `end:${session.id}`, label: 'End session', nativeSymbol: 'trash'} satisfies ToolbarActionOptions
}

// A session's page under its chart: where it is from and when it last did anything.
export function sessionDetail(options: {
	readonly chart: ReturnType<typeof chartCell<never>>
	readonly session: BoardRow
}) {
	return list<never>(system, {
		key: `session:${options.session.id}`,
		rows: [
			options.chart,
			section<never>(system, 'session', '', [
				row<never>(system, {id: 'address', name: 'Address', value: options.session.address}),
				row<never>(system, {
					id: 'active',
					name: 'Last active',
					value: Option.getOrElse(options.session.seen, Function.constant('—'))
				})
			])
		]
	})
}
