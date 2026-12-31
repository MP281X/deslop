import {assert, it} from '@effect/vitest'

import {Number} from 'effect'

import {TILES, paper} from './plans.ts'

import {ENEMY_KINDS} from '#rules/kinds.ts'

it.each([
	{name: 'folded', room: 480, wide: 320},
	{name: 'folded, tall', room: 760, wide: 402},
	{name: 'folded, on its side', room: 300, wide: 480},
	{name: 'on its side', room: 300, wide: 844},
	{name: 'open', room: 1000, wide: 744}
])('shows every enemy and Clear at once, each wide enough for a finger: $name', screen => {
	assert.strictEqual(TILES, Number.increment(ENEMY_KINDS.length))
	const plan = paper(screen.wide, screen.room)
	assert.isAtLeast(plan.faces[2] / plan.faceColumns, 44)
	assert.isAtLeast(plan.faceHeight, 44)
	assert.strictEqual(plan.faces[3], plan.faceHeight * (TILES / plan.faceColumns))
	assert.isAtMost(plan.high, screen.room)
})
