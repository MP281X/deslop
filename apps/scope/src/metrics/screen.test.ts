import {assert, it} from '@effect/vitest'

import {Array, Option} from 'effect'

import {ScopeRoute} from '#reads'

import {metricRows, selectedRow} from './screen.ts'

import {AppName} from '#telemetry/contract.ts'

function summary(app: string, name: string, state: {readonly failing: boolean}) {
	return {
		app: AppName.make(app),
		failing: state.failing,
		kind: 'counter' as const,
		monotonic: true,
		name,
		series: 1,
		unit: '',
		value: Option.some({atLeast: false, value: 1})
	}
}

it('lists failing metrics first, then by app and name', () => {
	const rows = metricRows(
		Option.some({
			metrics: [
				summary('trips', 'b.calls', {failing: false}),
				summary('trips', 'a.calls', {failing: true}),
				summary('auth', 'z.checks', {failing: false}),
				summary('auth', 'y.checks', {failing: true})
			]
		}),
		''
	)
	assert.deepStrictEqual(
		Array.map(rows, row => row.id),
		['metric:auth:y.checks', 'metric:trips:a.calls', 'metric:auth:z.checks', 'metric:trips:b.calls']
	)
})

it('selects the open metric’s row, and nothing on the list itself', () => {
	const metric = Option.getOrThrow(ScopeRoute.parse('/?source=trips&metric=rpc.requests')).search
	assert.deepStrictEqual(
		selectedRow(metric, {active: Option.some('operation:trips:server:Push.round'), opened: true}),
		Option.some('metric:trips:rpc.requests')
	)
	const home = Option.getOrThrow(ScopeRoute.parse('/')).search
	assert.deepStrictEqual(
		selectedRow(home, {active: Option.some('operation:trips:server:Push.round'), opened: false}),
		Option.none()
	)
})
