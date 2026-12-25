// What the air is full of when something happens. The one place that throws strokes about.
import {Array, Number} from 'effect'

import type {Figure} from './figure.ts'
import type {Game} from './game.ts'
import {FAST} from './rider.ts'
import type {Feat, Rider} from './rider.ts'
import {MADE} from './strokes.ts'

import type {Giant} from '#giants/giant.ts'
import {SCARVES, scarfOf} from '#rig/colours.ts'
import {clamp} from '#rig/space.ts'
import type {Vector} from '#rig/space.ts'

const PETALS: readonly Vector[] = [
	[1, 0.96, 0.92],
	[0.98, 0.42, 0.56],
	[0.74, 0.5, 0.95],
	[1, 0.8, 0.3]
]
// Of a land's paint: three tones of its ground and one of its warm patches.
const EARTH = [3, 2, 4, 6]
const RED: readonly Vector[] = [
	[1, 0.27, 0.15],
	[1, 0.52, 0.2],
	[1, 0.85, 0.5],
	[0.75, 0.13, 0.12]
]
const CLOTH: Vector = [0.42, 0.4, 0.72]
const PALE: Vector = [1, 0.96, 0.86]
const HONEY: Vector = [1, 0.76, 0.3]
// From the outside in.
const FIRE: readonly Vector[] = [
	[0.75, 0.13, 0.12],
	[1, 0.3, 0.15],
	[1, 0.58, 0.2],
	[1, 0.87, 0.5]
]
const WIND: Vector = [0.93, 0.97, 1]

const SPRAY: readonly Vector[] = [
	[1, 0.97, 0.88],
	[0.62, 0.86, 0.92],
	[0.27, 0.62, 0.8],
	[1, 1, 0.96]
]

function oneOf(game: Game, list: readonly Vector[]) {
	return list[Math.floor(game.dice.next() * list.length)] ?? PALE
}

// One of the colours of the ground under this place.
function earth(game: Game, s: number, nth = Math.floor(game.dice.next() * EARTH.length)) {
	const paint = game.land.here(s).paint
	const at = (EARTH[nth] ?? 0) * 3
	return [paint[at] ?? 0, paint[Number.increment(at)] ?? 0, paint[at + 2] ?? 0] satisfies Vector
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
			colour: earth(game, rider.s),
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
			colour: earth(game, rider.s, 3),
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
	// A bigger heart bursts wider.
	const wide = giant.size ** 0.5
	for (const _ of Array.range(1, 70)) {
		const along = Math.cos(game.dice.next() * 6.28)
		const around = game.dice.next() * 6.28
		const speed = game.dice.between(12, 46) * wide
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
			long: game.dice.between(0.9, 2.6) * wide,
			wide: game.dice.between(0.18, 0.42) * wide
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
	// In the colour of what they flew into: only a heart that breaks bursts red.
	const colour = giant.isTrial ? paintOf(giant, 0) : CLOTH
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

// A pale ring around a heart somebody is about to miss.
export function passed(game: Game, giant: Giant) {
	for (const n of Array.range(1, 34)) {
		game.strokes.put({
			at: [giant.s - giant.front, giant.x + giant.aside, giant.y + giant.heart],
			by: [0, 0, 0],
			colour: n % 3 === 0 ? HONEY : PALE,
			life: game.dice.between(0.22, 0.3),
			long: giant.reach * game.dice.between(0.3, 0.4),
			made: MADE.line,
			round: {angle: (n / 34) * 6.28, away: giant.reach * 1.5, turns: 0.6},
			wide: 0.4
		})
	}
}

// A giant comes down again.
export function stomped(game: Game, giant: Giant) {
	game.jolt(0.8)
	for (const _ of Array.range(1, 40)) {
		const around = game.dice.next() * 6.28
		game.strokes.put({
			at: [
				giant.s + Math.cos(around) * 9 * giant.size,
				giant.x + Math.sin(around) * 11 * giant.size,
				Number.increment(giant.y)
			],
			by: [
				Math.cos(around) * game.dice.between(6, 26) + 8,
				Math.sin(around) * game.dice.between(8, 26),
				game.dice.between(5, 20)
			],
			colour: earth(game, giant.s),
			life: game.dice.between(0.5, 1),
			long: game.dice.between(0.8, 2.2),
			made: MADE.earth,
			wide: 0.2
		})
	}
}

// Up from a friend.
export function hopped(game: Game, rider: Rider) {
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

// Up by a friend's gift: a jet in the colour of whoever did it.
export function tossed(game: Game, rider: Rider, by: Figure) {
	const own = scarfOf(by.place, by.person)
	for (const n of Array.range(1, 16)) {
		game.strokes.put({
			at: [rider.s + game.dice.between(-1, 1), rider.x + game.dice.between(-1, 1), rider.y],
			by: [rider.vs * 0.8, game.dice.between(-3, 3), game.dice.between(4, 20)],
			colour: n % 4 === 0 ? PALE : own,
			falls: 8,
			life: game.dice.between(0.4, 0.7),
			long: game.dice.between(1.2, 2.6),
			made: MADE.line,
			wide: 0.18
		})
	}
}

// A wave runs out through the ground from under a rider and along with it, so fast outwards, in its own colour.
export function ringed(game: Game, figure: Figure, out: number) {
	const own = scarfOf(figure.place, figure.person)
	// Behind the rider is the eye: there it stays low and ends soon.
	for (const n of Array.range(1, 56)) {
		const around = (n / 56) * 6.283
		const speed = out * game.dice.between(0.85, 1)
		game.strokes.put({
			at: [figure.rider.s + Math.cos(around) * 2, figure.rider.x + Math.sin(around) * 2, figure.rider.y + 0.4],
			by: [
				figure.rider.vs + Math.cos(around) * speed,
				Math.sin(around) * speed,
				Math.cos(around) < 0 ? game.dice.between(0, 2) : game.dice.between(5, 10)
			],
			colour: n % 3 === 0 ? PALE : own,
			life: game.dice.between(0.35, 0.55) * Number.min(1, 1 + Math.cos(around) * 0.7),
			long: game.dice.between(1.2, 2.6),
			wide: 0.3
		})
	}
}

// Flames from the whole body, or what is left of them behind a dive.
export function burned(game: Game, figure: Figure, dt: number) {
	// Not into the eye.
	if (
		game.isLate ||
		figure.near < 1 ||
		!game.isNear(figure) ||
		game.dice.next() >= dt * 46 ||
		!game.strokes.isRoomy()
	) {
		return
	}
	game.strokes.put({
		at: [
			figure.rider.s + game.dice.between(-0.5, 0.5),
			figure.rider.x + game.dice.between(-0.6, 0.6),
			figure.rider.y + game.dice.between(0.4, 2.8)
		],
		by: [figure.rider.vs * 0.76, game.dice.between(-2, 2), figure.rider.vy * 0.7 + game.dice.between(0, 4)],
		colour: oneOf(game, RED),
		drag: 0,
		falls: 0,
		life: game.dice.between(0.25, 0.42),
		long: game.dice.between(0.8, 2),
		wide: 0.2
	})
}

// A flower opens somewhere around, and stands there until the ride is past.
export function bloomed(game: Game, figure: Figure, dt: number) {
	if (game.isLate || !game.isNear(figure) || game.dice.next() >= dt * 15 || !game.strokes.isRoomy()) return
	const s = figure.rider.s + game.dice.between(10, 44)
	const x = figure.rider.x + game.dice.between(-6, 6)
	const y = game.land.height(x, s)
	const life = game.dice.between(1.2, 1.8)
	const colour = oneOf(game, PETALS)
	for (const side of [-0.35, 0, 0.35]) {
		game.strokes.put({
			at: [s, x + side, y + 1.1 - Math.abs(side) * 0.4],
			by: [0, side, 0.5],
			colour,
			drag: 0,
			falls: 0,
			life,
			long: 0.7,
			wide: 0.24
		})
	}
}

// Thrown at a heart: a ring of pale strokes bursts from the friend's arms.
export function flung(game: Game, rider: Rider, friend: Rider) {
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

// Water where they go in, come out or skip.
function crown(game: Game, rider: Rider) {
	const hard = 0.12 * Number.min(40, Math.abs(rider.vy))
	for (const _ of Array.range(1, 18)) {
		const around = game.dice.next() * 6.28
		const out = game.dice.between(4, 10) + hard
		game.strokes.put({
			at: [rider.s + Math.cos(around), rider.x + Math.sin(around), game.land.water(rider.s) + 0.2],
			by: [
				rider.vs * game.dice.between(0.3, 0.7) + Math.cos(around) * out * 0.6,
				Math.sin(around) * out,
				game.dice.between(4, 11) + hard * 1.6
			],
			colour: oneOf(game, SPRAY),
			falls: 30,
			life: game.dice.between(0.4, 0.75),
			long: game.dice.between(0.6, 1.5),
			wide: game.dice.between(0.1, 0.22)
		})
	}
}

// What the land does with a rider: water around them, dust off a soft cap, light off the bright band.
export function done(game: Game, rider: Rider, feat: Feat) {
	if (feat === 'dive' || feat === 'leap' || feat === 'skip') crown(game, rider)
	if (feat !== 'seam' && feat !== 'cap') return
	for (const n of Array.range(1, 13)) {
		const around = game.dice.next() * 6.28
		const out = game.dice.between(4, 10)
		game.strokes.put({
			at: [rider.s + Math.cos(around), rider.x + Math.sin(around), rider.y + 0.2],
			by: [
				rider.vs * game.dice.between(0.3, feat === 'seam' ? 1.05 : 0.7) + Math.cos(around) * out * 0.6,
				Math.sin(around) * out,
				game.dice.between(4, 11)
			],
			colour: n % 2 === 0 ? PALE : HONEY,
			falls: 15,
			life: game.dice.between(0.4, 0.75),
			long: game.dice.between(0.6, 1.5),
			wide: 0.12
		})
	}
}

// Speed shows: grass flies up behind the board, long pale strokes hang in the air.
export function rushed(game: Game, rider: Rider, dt: number) {
	const speed = rider.speed()
	const under = game.land.water(rider.s) - rider.y
	if (rider.wet && under > 1.5 && game.dice.next() < dt * 60) {
		// Bubbles.
		game.strokes.put({
			at: [
				rider.s - game.dice.between(0, 3),
				rider.x + game.dice.between(-1.2, 1.2),
				rider.y + game.dice.between(0, 1.6)
			],
			by: [rider.vs * 0.55, game.dice.between(-1.5, 1.5), game.dice.between(3, 7)],
			colour: WIND,
			falls: -14,
			life: game.dice.between(0.4, 0.8),
			long: game.dice.between(0.15, 0.35),
			wide: game.dice.between(0.08, 0.2)
		})
	}
	if (rider.isLit && !rider.air && game.dice.next() < dt * 70) {
		// The bright band sprays light to both sides.
		const side = game.dice.next() < 0.5 ? -1 : 1
		game.strokes.put({
			at: [rider.s - 0.6, rider.x + side * 0.5, rider.y + 0.15],
			by: [rider.vs * 0.75, side * game.dice.between(3, 9), game.dice.between(2, 7)],
			colour: PALE,
			falls: 14,
			life: 0.35,
			long: game.dice.between(0.9, 1.8),
			wide: 0.09
		})
	}
	if (!rider.air && speed > 34 && game.dice.next() < dt * speed * 0.5) {
		game.strokes.put({
			at: [Number.decrement(rider.s), rider.x + game.dice.between(-0.5, 0.5), rider.y + 0.2],
			by: [rider.vs * 0.45, game.dice.between(-4, 4), game.dice.between(3, 8)],
			colour: earth(game, rider.s),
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

// Something between friends: a star in this rider's colour.
export function sparked(game: Game, figure: Figure, fast: number) {
	for (const n of Array.range(1, 6 + fast)) {
		const around = game.dice.next() * 6.28
		const speed = game.dice.between(0.5, 1) * fast
		game.strokes.put({
			at: [Number.increment(figure.rider.s), figure.rider.x, figure.rider.y + 1.6],
			by: [figure.rider.vs * game.dice.between(0.8, 1.05), Math.cos(around) * speed, Math.sin(around) * speed + 2],
			colour: n % 3 === 0 ? PALE : (SCARVES[figure.place] ?? PALE),
			falls: 6,
			life: game.dice.between(0.35, 0.6),
			long: game.dice.between(0.7, 1.7),
			wide: 0.14
		})
	}
}

// A burning ring, `away` metres from its middle, that stands so many seconds; inside it a band in the colour of who flew through.
export function hooped(game: Game, at: Vector, by: Figure, ring: {readonly away: number; readonly life: number}) {
	Array.forEach([...FIRE, SCARVES[by.place] ?? PALE], (colour, band) => {
		for (const n of Array.range(1, 26)) {
			game.strokes.put({
				at,
				by: [0, 0, 0],
				colour,
				life: ring.life * game.dice.between(0.85, 1),
				long: ring.away * game.dice.between(0.2, 0.32),
				made: MADE.line,
				round: {angle: (n / 26) * 6.28, away: ring.away + 1.2 - band * 0.42 + game.dice.between(-0.2, 0.2), turns: 1.1},
				wide: 0.42
			})
		}
	})
}

// The wind that fetches somebody: it shoots past them from where they are, so it never lies before them.
export function gusted(game: Game, rider: Rider) {
	const around = game.dice.next() * 6.28
	const away = game.dice.between(2, 3.8)
	game.strokes.put({
		at: [rider.s + game.dice.between(0, 5), rider.x + Math.cos(around) * away, rider.y + 1.6 + Math.sin(around) * away],
		by: [rider.vs + game.dice.between(16, 30), -Math.cos(around) * 3, rider.vy - Math.sin(around) * 3],
		colour: WIND,
		drag: 0,
		falls: 0,
		life: 0.6,
		long: game.dice.between(1.6, 3.4),
		made: MADE.line,
		wide: 0.08
	})
}

// Drawn along on a friend's ribbon: streaks in the friend's colour shoot past towards them.
export function hauled(game: Game, figure: Figure, pull: {readonly by: Figure; readonly force: number}, dt: number) {
	if (
		pull.force <= 6 ||
		game.isLate ||
		!game.isNear(figure) ||
		game.dice.next() >= dt * 24 ||
		!game.strokes.isRoomy()
	) {
		return
	}
	const ahead = Number.max(4, pull.by.rider.apart(figure.rider))
	const from = [game.dice.between(-1, 1), game.dice.between(0, 2.4)] as const
	game.strokes.put({
		at: [figure.rider.s, figure.rider.x + from[0], figure.rider.y + from[1]],
		by: [
			pull.by.rider.vs + 34,
			((pull.by.rider.x - figure.rider.x - from[0]) * 34) / ahead + pull.by.rider.vx,
			((pull.by.rider.y + 1.6 - figure.rider.y - from[1]) * 34) / ahead + pull.by.rider.vy
		],
		colour: scarfOf(pull.by.place, pull.by.person),
		drag: 0,
		falls: 0,
		life: Number.min(0.7, ahead / 34),
		long: game.dice.between(1.2, 2.4),
		made: MADE.line,
		wide: 0.1
	})
}
