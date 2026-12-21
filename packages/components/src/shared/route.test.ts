import {assert, it} from '@effect/vitest'

import {Array, Function, Option, Struct} from 'effect'

import {fitRouteLabels} from './route.ts'
import type {RouteSpot} from './route.ts'

// Each stop's start, or -1 for a stop that gave up its labels.
function starts(found: readonly Option.Option<RouteSpot>[]) {
	return Array.map(found, spot => Option.match(spot, {onNone: Function.constant(-1), onSome: Struct.get('start')}))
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
	assert.deepStrictEqual(starts(fitRouteLabels(labels, 100)), [0, -1, -1, 54])
})

// Where two ends sit and how wide they run on a strip 100 wide, when nothing sits between them.
function ends(first: number, final: number) {
	return Array.map(
		fitRouteLabels(
			[
				{alert: false, place: 0, width: first},
				{alert: false, place: 1, width: final}
			],
			100
		),
		Option.getOrThrow
	)
}

it('cuts the ends short rather than letting them overlap where even they cannot both fit', () => {
	assert.deepStrictEqual(ends(60, 60), [
		{start: 0, width: 46},
		{start: 54, width: 46}
	])
	assert.deepStrictEqual(ends(20, 90), [
		{start: 0, width: 20},
		{start: 28, width: 72}
	])
	assert.deepStrictEqual(ends(90, 20), [
		{start: 0, width: 72},
		{start: 80, width: 20}
	])
})
