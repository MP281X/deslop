import {assert, it} from '@effect/vitest'

import {Array, Function, Number, Option, Record, pipe} from 'effect'

import type {Act} from './act.ts'
import {Game} from './game.ts'
import type {EnemyName} from './kinds.ts'
import {ENEMY_KINDS, numberOfEnemy} from './kinds.ts'
import type {Motion} from './motion.ts'
import {ActorInput, FRIENDS, HZ, Word} from './wire.ts'

import {createTestLand, testEncounter} from '#test/land.ts'

// Steps before it strikes.
const WAITS = 12
const HOME = {x: 0, y: 0, yaw: 0, z: 0}
const FIELD = {...createTestLand(), floor: Function.constant(0), ground: Function.constant(0), near: () => []}
// Every red blow there is, whoever strikes it: a new one is held to it as soon as it is written.
const RED = Array.flatMap(ENEMY_KINDS, kind =>
	pipe(
		Record.values<string, Motion>(kind.motions),
		Array.filter(move => move.warn === 'red' && move.power > 0),
		Array.map(move => ({move: move.name, name: kind.name}))
	)
)
const PLACES = Array.cartesianWith([1.3, 2.4, 3.6], [-0.45, 0.4], (far, aside) => ({aside, far}))
const JUMP = {way: 0, word: Word.Jump}
const DODGES = Array.map([0, Math.PI / 2, Math.PI, -Math.PI / 2], way => ({way, word: Word.Dodge}))
// Seconds before the blow, each way out of it.
const IN_TIME = Array.cartesianWith([0.05, 0.12], [...DODGES, JUMP], (early, answer) => ({...answer, early}))
// Early enough for a jump to be over again, and just too late.
const LATE = Array.map([0.8, -0.03], early => ({...JUMP, early}))

type Case = {readonly aside: number; readonly far: number; readonly move: string; readonly name: typeof EnemyName.Type}

// It strikes in earnest, and he answers in that step, if at all: in which step it met him.
function meets(row: Case, answer: {readonly at: number; readonly way: number; readonly word: number}) {
	const game = new Game({...FIELD, encounters: [testEncounter(HOME, {population: [row.name], radius: 19})]})
	game.join(0, Option.some({...HOME, yaw: Math.PI, z: row.far}))
	game.join(FRIENDS, Option.some(HOME), {ground: 0, kind: numberOfEnemy(row.name), nth: 0})
	const hero = Option.getOrThrow(game.m.fighter(0))
	const foe = Option.getOrThrow(game.m.fighter(FRIENDS))
	const input = new ActorInput()
	input.lock = FRIENDS
	return pipe(
		Array.range(0, 3 * HZ),
		Array.findFirst(tick => {
			if (tick < WAITS) {
				foe.place.put(0, 0, 0)
				foe.yaw = row.aside
				foe.start('')
			}
			if (tick === WAITS) {
				foe.tear.lies = 0
				foe.strike(row.move)
			}
			const act: Act = foe.act
			if (tick > WAITS && (act.name !== row.move || act.t > act.def.bite[1] + 0.1)) return true
			if (tick === answer.at) {
				input.word = answer.word
				input.way = hero.wayTo(foe) + answer.way
			}
			game.step([input])
			input.done()
			return hero.hp < hero.full
		}),
		Option.filter(() => hero.hp < hero.full)
	)
}

it.each(RED)('$name $move is got out of by a dash any way and by a jump, in time and not else', blow => {
	const struck = pipe(
		PLACES,
		Array.map(place => ({...place, ...blow})),
		Array.map(row => Option.map(meets(row, {...JUMP, at: -1}), at => ({...row, at}))),
		Array.getSomes
	)
	assert.isAbove(struck.length, 0)
	for (const row of struck) {
		const caught = Array.filter([...IN_TIME, ...LATE], answer =>
			Option.isSome(meets(row, {...answer, at: Number.round(row.at - answer.early * HZ, 0)}))
		)
		assert.deepStrictEqual(caught, LATE, `${row.far} m, turned ${row.aside}`)
	}
})
