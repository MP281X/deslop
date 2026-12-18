import {assert, it} from '@effect/vitest'

import {Array, Option, Struct} from 'effect'

import {figureText, metricRows} from './screen.ts'

import {MetricFigure, MetricList, MetricSummary} from '#metrics/contract.ts'
import {AppName} from '#telemetry/contract.ts'

function summary(app: string, name: string, state: {readonly failing: boolean}) {
	return MetricSummary.make({
		app: AppName.make(app),
		failing: state.failing,
		kind: 'counter' as const,
		monotonic: true,
		name,
		series: 1,
		unit: '',
		value: Option.some(MetricFigure.make({atLeast: false, value: 1}))
	})
}

it('lists failing metrics first, then by app and name', () => {
	const rows = metricRows(
		Option.some(
			MetricList.make({
				metrics: [
					summary('trips', 'b.calls', {failing: false}),
					summary('trips', 'a.calls', {failing: true}),
					summary('gateway', 'z.checks', {failing: false}),
					summary('gateway', 'y.checks', {failing: true})
				]
			})
		),
		'',
		Option.none()
	)
	assert.deepStrictEqual(Array.map(rows, Struct.get('id')), [
		'metric:gateway:y.checks',
		'metric:trips:a.calls',
		'metric:gateway:z.checks',
		'metric:trips:b.calls'
	])
})

it('keeps a figure’s unit after one unbreakable space, durations and counts alike', () => {
	assert.strictEqual(figureText(Option.some(1500), 'B'), '1.5K\u00a0B')
	assert.strictEqual(figureText(Option.some(MetricFigure.make({atLeast: true, value: 120})), 'ms'), '≥120\u00a0ms')
	assert.strictEqual(figureText(Option.some(3), '1'), '3')
	assert.strictEqual(figureText(Option.none(), 'ms'), '—')
})
