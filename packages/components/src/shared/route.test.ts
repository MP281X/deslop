import {assert, it} from '@effect/vitest'

import {Array, Function, Option} from 'effect'

import {fitRouteLabels} from './route.ts'

// Each stop's start, or -1 for a stop that gave up its labels.
function starts(found: readonly Option.Option<number>[]) {
	return Array.map(found, Option.getOrElse(Function.constant(-1)))
}

it('keeps every label on its dot where the strip has room', () => {
	const labels = [
		{alert: false, place: 0, width: 50},
		{alert: false, place: 0.5, width: 60},
		{alert: false, place: 1, width: 50}
	]
	assert.deepStrictEqual(starts(fitRouteLabels(labels, 400)), [0, 170, 350])
})

it('nudges a crowded label along the strip rather than over its neighbour', () => {
	const labels = [
		{alert: false, place: 0, width: 50},
		{alert: false, place: 0.1, width: 60},
		{alert: false, place: 1, width: 50}
	]
	assert.deepStrictEqual(starts(fitRouteLabels(labels, 400)), [0, 58, 350])
})

it('drops a quiet middle stop before one that needs attention, and always keeps the ends', () => {
	const labels = [
		{alert: false, place: 0, width: 60},
		{alert: false, place: 0.3, width: 100},
		{alert: true, place: 0.45, width: 70},
		{alert: false, place: 1, width: 60}
	]
	assert.deepStrictEqual(starts(fitRouteLabels(labels, 300)), [0, -1, 100, 240])
	assert.deepStrictEqual(starts(fitRouteLabels(labels, 100)), [0, -1, -1, 40])
})
