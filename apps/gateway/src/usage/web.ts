import {Array, Function, Number, Option, pipe} from 'effect'

import {figureText} from '@deslop/components/format'
import type {Range} from '@deslop/components/range'
import {Axis, Spark} from '@deslop/components/web/chart'
import {Block, BlockLabel, Readout} from '@deslop/components/web/detail'
import type {WebHost} from '@deslop/components/web/page'

import {USAGE_WORDS, spendContext} from './screen.ts'
import type {Usage} from './screen.ts'

// The span's spend as one figure over its bars, slot by slot, on the span's axis; until the span is read the same block stands with a dashed baseline, so nothing under it moves when it lands.
export function spendBlock(
	h: WebHost,
	usage: Option.Option<Usage>,
	range: Range,
	options: {readonly heading?: boolean} = {}
) {
	const label = `${USAGE_WORDS.spend} · ${range}`
	return Block(h, {key: 'spend', label}).children(
		options.heading === true && BlockLabel(h, {label}),
		Option.match(usage, {
			onNone: () => [
				Readout(h, {context: 'reading the span', value: '—'}),
				Spark(h, {label: `${label}, reading the span`, max: 1, pending: true, points: [], tall: true})
			],
			onSome: found => [
				Readout(h, {context: spendContext(found, range), value: figureText(found.total.spend)}),
				Spark(h, {
					bars: true,
					label: `${label}, ${figureText(found.total.spend)}${Option.match(found.peak, {onNone: Function.constant(''), onSome: peak => `, ${peak}`})}`,
					max: pipe(found.points, Array.reduce(0, Number.max), Number.max(1e-9)),
					points: Array.map(found.points, Option.some),
					tall: true
				})
			]
		}),
		Axis(h, [`−${range}`, '', 'Now'])
	)
}
