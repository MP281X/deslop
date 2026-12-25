// What the air is full of when something happens. The one place that throws strokes about.
import {Array, Number} from 'effect'

import type {Game} from './game.ts'
import {FAST} from './rider.ts'
import type {Rider} from './rider.ts'
import {MADE} from './strokes.ts'

import type {Giant} from '#giants/giant.ts'
import {clamp} from '#rig/space.ts'
import type {Vector} from '#rig/space.ts'

const GREEN: readonly Vector[] = [
	[0.37, 0.62, 0.18],
	[0.2, 0.46, 0.19],
	[0.62, 0.77, 0.2],
	[0.93, 0.6, 0.2]
]
const RED: readonly Vector[] = [
	[1, 0.27, 0.15],
	[1, 0.52, 0.2],
	[1, 0.85, 0.5],
	[0.75, 0.13, 0.12]
]
const GOLD: Vector = [0.93, 0.6, 0.2]
const CLOTH: Vector = [0.42, 0.4, 0.72]
const PALE: Vector = [1, 0.96, 0.86]
const HONEY: Vector = [1, 0.76, 0.3]
const WIND: Vector = [0.93, 0.97, 1]

function oneOf(game: Game, list: readonly Vector[]) {
	return list[Math.floor(game.dice.next() * list.length)] ?? PALE
}

// Earth and grass at a landing; a clean one on a falling slope also leaves gold.
export function landed(game: Game, rider: Rider) {
	for (const _ of Array.range(1, Math.ceil(clamp(rider.landed * 0.5, 2, 16)))) {
		game.strokes.put({
			at: [rider.s + game.dice.between(-1, 1), rider.x + game.dice.between(-1, 1), rider.y + 0.3],
			by: [
				rider.vs * game.dice.between(0.3, 0.75),
				game.dice.between(-7, 7),
				game.dice.between(4, 9) + rider.landed * 0.16
			],
			colour: oneOf(game, GREEN),
			life: game.dice.between(0.35, 0.6),
			long: game.dice.between(0.35, 0.8),
			made: MADE.earth,
			wide: 0.1
		})
	}
	if (!rider.clean || rider.along <= 44) return
	for (const _ of Array.range(1, 8)) {
		game.strokes.put({
			at: [rider.s, rider.x + game.dice.between(-0.8, 0.8), rider.y + 0.2],
			by: [rider.vs * game.dice.between(0.5, 0.9), game.dice.between(-3, 3), game.dice.between(3, 8)],
			colour: GOLD,
			falls: 12,
			life: 0.45,
			long: game.dice.between(0.8, 1.6),
			made: MADE.earth,
			wide: 0.09
		})
	}
}

// The heart's splinters.
export function shattered(game: Game, giant: Giant, rider: Rider) {
	for (const _ of Array.range(1, 70)) {
		const along = Math.cos(game.dice.next() * 6.28)
		const around = game.dice.next() * 6.28
		const speed = game.dice.between(12, 46)
		game.strokes.put({
			at: [giant.s - giant.front, giant.x + giant.aside, giant.y + giant.heart],
			by: [
				rider.vs * game.dice.between(0.2, 1.05) + along * speed * 0.4,
				Math.cos(around) * speed,
				Math.sin(around) * speed + 9
			],
			colour: oneOf(game, RED),
			drag: 1.1,
			falls: 24,
			life: game.dice.between(0.6, 1.5),
			long: game.dice.between(0.9, 2.6),
			wide: game.dice.between(0.18, 0.42)
		})
	}
}

// One of a giant's own colours.
function paintOf(giant: Giant, nth: number) {
	const [red = 1, green = 1, blue = 1] = giant.body.colours(giant.n).subarray(nth * 3, nth * 3 + 3)
	return [red, green, blue] satisfies Vector
}

// A part of it is gone.
export function splintered(game: Game, giant: Giant, rider: Rider) {
	for (const n of Array.range(1, 12)) {
		const around = game.dice.next() * 6.28
		const speed = game.dice.between(8, 26)
		game.strokes.put({
			at: [rider.s + 2, rider.x, rider.y + 1.4],
			by: [rider.vs * game.dice.between(0.4, 1), Math.cos(around) * speed, Math.sin(around) * speed + 5],
			colour: paintOf(giant, [0, 3, 4, 9][n % 4] ?? 0),
			falls: 24,
			life: game.dice.between(0.4, 0.9),
			long: game.dice.between(0.8, 2),
			wide: game.dice.between(0.12, 0.3)
		})
	}
}

// Off a giant, or flicked away by it.
export function bumped(game: Game, rider: Rider, giant: Giant) {
	const colour = giant.isTrial ? paintOf(giant, 3) : CLOTH
	game.jolt(0.5)
	for (const _ of Array.range(1, 14)) {
		game.strokes.put({
			at: [rider.s + 2, rider.x, Number.increment(rider.y)],
			by: [game.dice.between(-14, 2), game.dice.between(-12, 12), game.dice.between(-4, 14)],
			colour,
			life: 0.5,
			long: game.dice.between(0.6, 1.3),
			wide: 0.16
		})
	}
}

// A giant comes down again.
export function stomped(game: Game, giant: Giant) {
	game.jolt(0.8)
	for (const _ of Array.range(1, 40)) {
		const around = game.dice.next() * 6.28
		game.strokes.put({
			at: [giant.s + Math.cos(around) * 9, giant.x + Math.sin(around) * 11, Number.increment(giant.y)],
			by: [
				Math.cos(around) * game.dice.between(6, 26) + 8,
				Math.sin(around) * game.dice.between(8, 26),
				game.dice.between(5, 20)
			],
			colour: oneOf(game, GREEN),
			life: game.dice.between(0.5, 1),
			long: game.dice.between(0.8, 2.2),
			made: MADE.earth,
			wide: 0.2
		})
	}
}

// Up from a friend.
export function hopped(game: Game, rider: Rider) {
	game.jolt(0.25)
	for (const n of Array.range(1, 16)) {
		game.strokes.put({
			at: [rider.s, rider.x, rider.y + 0.5],
			by: [rider.vs * game.dice.between(0.6, 1), game.dice.between(-13, 13), game.dice.between(-3, 9)],
			colour: n % 2 === 0 ? PALE : HONEY,
			falls: 8,
			life: 0.42,
			long: game.dice.between(0.8, 1.7),
			wide: 0.13
		})
	}
}

// Thrown at a heart: a ring of pale strokes bursts from the friend's arms.
export function flung(game: Game, rider: Rider, friend: Rider) {
	game.jolt(0.45)
	for (const n of Array.range(1, 26)) {
		const around = game.dice.next() * 6.28
		const speed = game.dice.between(6, 16)
		game.strokes.put({
			at: [friend.s + Math.cos(around), friend.x + Math.sin(around), rider.y - 0.5],
			by: [friend.vs * 0.8 + Math.cos(around) * speed, Math.sin(around) * speed, game.dice.between(1, 9)],
			colour: n % 2 === 0 ? PALE : HONEY,
			falls: 8,
			life: 0.45,
			long: game.dice.between(0.8, 1.8),
			wide: 0.14
		})
	}
}

// Speed shows: grass flies up behind the board, long pale strokes hang in the air.
export function rushed(game: Game, rider: Rider, dt: number) {
	const speed = rider.speed()
	if (!rider.air && speed > 34 && game.dice.next() < dt * speed * 0.5) {
		game.strokes.put({
			at: [Number.decrement(rider.s), rider.x + game.dice.between(-0.5, 0.5), rider.y + 0.2],
			by: [rider.vs * 0.45, game.dice.between(-4, 4), game.dice.between(3, 8)],
			colour: oneOf(game, GREEN),
			life: 0.4,
			long: game.dice.between(0.3, 0.7),
			made: MADE.earth,
			wide: 0.085
		})
	}
	if (speed <= FAST || game.dice.next() >= dt * 26) return
	const around = game.dice.between(-2.6, 2.6)
	const high = Number.max(
		rider.y + 2 + Math.cos(around) * game.dice.between(3, 13),
		game.land.height(rider.x, rider.s + 40) + 2
	)
	game.strokes.put({
		at: [rider.s + game.dice.between(26, 52), rider.x + Math.sin(around) * game.dice.between(5, 15), high],
		by: [rider.vs * 0.12, 0, rider.vy * 0.12],
		colour: WIND,
		drag: 0,
		falls: 0,
		life: 0.8,
		long: game.dice.between(3, 7),
		made: MADE.wind,
		wide: 0.045
	})
}
