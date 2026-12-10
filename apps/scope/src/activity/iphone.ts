import {Array, Option} from 'effect'

import {momentLabel, ticksOf} from '@deslop/components/board'
import type {MirrorOptions} from '@deslop/components/native/mirror'
import type {SwiftUI} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import type {MirrorBar} from '@deslop/components/slots'
import type {Scheme} from '@deslop/components/styles'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {appTextColor} from './screen.ts'
import type {Board} from './screen.ts'
import {sourceMark} from './shared.ts'

// An app's logo on the neutral tile every row shares, or a terminal glyph in the app's colour.
export function appTile(system: SwiftUI, scheme: Scheme, app: string, apps: readonly string[]) {
	return LogoTile<never>(system, {
		...Option.match(Option.fromUndefinedOr(sourceMark(app)), {onNone: () => ({}), onSome: source => ({source})}),
		scheme,
		symbol: 'terminal',
		tint: appTextColor(scheme, app, apps)
	})
}

// Bars over a board's moments: time along the foot, and a finger across them names each moment.
export function boardChart(
	board: Board,
	range: TimeFrame,
	bars: {readonly down: readonly MirrorBar[]; readonly up: readonly MirrorBar[]}
) {
	return {
		down: bars.down,
		readouts: Array.makeBy(board.moments.length, index => momentLabel(board, range, index)),
		slots: board.moments.length,
		span: range,
		ticks: Array.filter(ticksOf(board, range), (_tick, index) => index % 2 === 0),
		up: bars.up
	} satisfies MirrorOptions
}
