// Too tall for one: some giants hold their heart so high that only a friend gets you there. They ride ahead with their arms up, you dive onto one, and they throw you at the heart. Whoever was flicked off is thrown again.
import {Array, Number, Option, pipe} from 'effect'

import type {RuleKind} from './rule.ts'
import {lands} from './throw.ts'

import {flung} from '#game/effects.ts'
import type {Figure} from '#game/figure.ts'
import type {Game} from '#game/game.ts'
import type {Rider} from '#game/rider.ts'
import type {Giant} from '#giants/giant.ts'
import {TALL} from '#giants/tall.ts'
import {clamp} from '#rig/space.ts'
import {Word} from '#room/contract.ts'

// Metres before a giant from which friends come together, and from which a throw still reaches its heart.
const SEEN = 295
const NEAR = 20
// Coming down at least this fast, or with the thumb down, is a dive: drifting onto the computer's rider stays an ordinary hop.
const DIVE = -34
// Seconds after a miss in which you are thrown again, at a giant of any size.
const AGAIN = 5
// Seconds with the thumb off the glass after which nobody helps: the phone lies on a table.
const AWAY = 8
// Metres a second: no wind blows anybody faster through the air, or it would carry them up to the heart.
const CARRIED = 66
// Metres above the lowest of them from which it blows people down again.
const ABOVE = 25
// How much further than the computer's riders people catch each other.
const GENEROUS = 1.7

// On the way back from a giant they were too slow for.
function isFlicked(rider: Rider) {
	return rider.air && rider.vs < 0
}

function isAway(figure: Figure) {
	return figure.idle > AWAY
}

// The giant a friend would throw this rider at.
function ahead(game: Game, rider: Rider) {
	const here = game.giants.next(rider.s)
	const isAgain = rider.hurt < AGAIN && here.still > game.time
	const giant = isAgain ? here : game.giants.next(rider.s + NEAR)
	return giant.s - rider.s < SEEN && (giant.isTall || isAgain) && !game.giants.isBroken(giant)
		? Option.some(giant)
		: Option.none()
}

// The other people who ride along.
function crew(game: Game, figure: Figure) {
	return Array.filter(
		game.others(figure),
		friend => game.isPerson(friend.place) && !isAway(friend) && Math.abs(friend.rider.s - figure.rider.s) < SEEN
	)
}

type Way = {readonly across: number; readonly along: number; readonly away: number}

// The way down to a friend on the grass, in metres a second, if they are near enough.
function wayTo(rider: Rider, friend: Rider) {
	const high = rider.y - friend.y
	const left = clamp(high / Number.max(8, -rider.vy), 0.05, 1)
	const along = friend.s - rider.s + (friend.vs - rider.vs) * left
	const across = friend.x - rider.x
	const away = Math.hypot(along / 16, across / 9)
	return !friend.air && Number.between(high, {maximum: 30, minimum: 0.4}) && away < 1
		? Option.some({across: across / left, along: along / left, away})
		: Option.none()
}

function wayDown(game: Game, figure: Figure) {
	const ways = Array.getSomes(Array.map(game.others(figure), friend => wayTo(figure.rider, friend.rider)))
	return Array.reduce(ways, Array.head(ways), (best, way) => Option.map(best, one => (way.away < one.away ? way : one)))
}

// Off into the heart, if the thumb stays up, whatever a gift does to its weight now. Says whether it is within reach.
function aim(rider: Rider, giant: Giant, gravity: number) {
	const along = giant.s - giant.front - rider.s
	if (!Number.between(along, {maximum: 150, minimum: rider.hurt < AGAIN ? 4 : NEAR})) return false
	const seconds = clamp(along / 62, 0.95, 2.2)
	const up = Number.decrement(giant.y + giant.heart - rider.y)
	rider.fling({
		rise: seconds * 0.6,
		vs: along / seconds,
		vx: (giant.x - rider.x) / seconds,
		vy: up / seconds + (gravity * seconds) / 2
	})
	return true
}

// Before a tall giant people come together: a wind from behind for the last, from ahead for the first, from above for whoever leaves the others far below.
function gather(rider: Rider, friends: readonly Figure[], dt: number) {
	const far = Array.reduce(friends, 0, (most, friend) => Number.max(most, friend.rider.s - rider.s))
	const near = Array.reduce(friends, 0, (least, friend) => Number.min(least, friend.rider.s - rider.s))
	const low = Array.reduce(friends, rider.y, (least, friend) => Number.min(least, friend.rider.y))
	const push = Number.clamp((far - 5) * 1.6, {maximum: 60, minimum: 0})
	const brake = rider.vs > 48 && push === 0 ? Number.clamp((-near - 12) * 0.5, {maximum: 24, minimum: 0}) : 0
	const isCarried = rider.air && rider.vs > CARRIED
	const down = rider.air && rider.thrown > 3 ? Number.clamp((rider.y - low - ABOVE) * 3, {maximum: 60, minimum: 0}) : 0
	rider.nudge(isCarried ? (CARRIED - rider.vs) * Number.min(1, dt * 6) : (push - brake) * dt, 0, -down * dt)
}

// The last bit is done for you, so two people find each other without talking: whoever falls steers to the friend below, and that one comes to meet them, arms up.
function steer(rider: Rider, way: Way, dt: number) {
	rider.nudge(clamp(way.along, -60, 60) * 2 * dt, clamp((way.across - rider.vx) * 6, -60, 60) * dt, 0)
}
function meet(game: Game, figure: Figure, dt: number) {
	if (figure.rider.air) {
		if (figure.rider.vy > 0 || figure.rider.thrown < 0.5) return
		Option.map(wayDown(game, figure), way => {
			steer(figure.rider, way, dt)
		})
		return
	}
	for (const friend of crew(game, figure)) {
		if (friend.rider.vy < 0) {
			Option.map(wayTo(friend.rider, figure.rider), way => {
				figure.wave(game.time + 0.1)
				steer(figure.rider, {across: -way.across, along: -way.along, away: way.away}, dt)
			})
		}
	}
}

// The computer's riders keep ahead of this person, arms up. The first is there when they come down, or when they were flicked off, unless another person is.
function run(game: Game, person: Figure, riders: readonly Figure[]) {
	const rider = person.rider
	const isBack = isFlicked(rider)
	const isFalling = rider.air && rider.vy < 6 && rider.thrown > 0.7
	const seconds = isFalling ? game.pilot.landing(rider) : 0
	const s: number = game.pilot.ghost.s
	const x: number = game.pilot.ghost.x
	const isMet =
		!isBack &&
		Array.some(
			crew(game, person),
			friend => !friend.rider.air && Number.between(friend.rider.s - rider.s, {maximum: 40, minimum: -10})
		)
	Array.forEach(riders, (friend, n) => {
		friend.wave(game.time + 0.2)
		friend.drive.steer({aim: 0, hold: true})
		if (n === 0 && isFalling && !isMet) {
			// Too far away to get there: it comes in from behind the camera.
			if (isBack && Math.abs(friend.rider.s - s) > 40 * seconds + 10) friend.appear(s - 30 * seconds, x, 30)
			friend.run(s, x, game.time + seconds)
		} else {
			// The first is right before you, on the grass a little beside your way so nobody rides through it.
			const beside = rider.air ? 0 : friend.lane * 0.6
			const near = rider.s + rider.vs * 0.25 + (isMet ? 14 : 3)
			friend.run(near + 8 * n, rider.x + (n === 0 && !isMet ? beside : friend.lane), game.time + 0.25)
		}
	})
}

export const tall: RuleKind = {
	id: TALL,
	name: 'Too tall for one',
	rule: game => {
		// Every phone does the same with it.
		function thrown(figure: Figure, friend: Figure, giant: Giant) {
			giant.wait(game.time + 2.5)
			figure.thrownAt(giant.n, friend.place)
			friend.carried(game.time)
			flung(game, figure.rider, friend.rider)
		}
		return {
			computer: Option.some({
				help: (person, riders) => {
					run(game, person, riders)
				},
				holds: figure =>
					figure.rider.air &&
					figure.rider.vy < 4 &&
					figure.rider.thrown > 0.7 &&
					Option.isSome(ahead(game, figure.rider)) &&
					Option.isSome(wayDown(game, figure)),
				needs: person => !isAway(person) && Option.isSome(ahead(game, person.rider))
			}),
			// Somebody threw the one it comes from, or was flicked off when it is about themselves.
			hear: (friend, from, values) => {
				// Only a giant around here: no number makes this phone work out the land up to there.
				const first = Number.max(0, Number.decrement(game.giants.next(friend.rider.s).n))
				for (const n of Array.intersection(Array.range(first, first + 3), values)) {
					if (friend.place === from) game.giants.get(n).wait(game.time + AGAIN)
					else thrown(game.figure(from), friend, game.giants.get(n))
				}
			},
			step: (figure, dt) => {
				const rider = figure.rider
				// Flicked off in this very frame: high, head over heels, and the giant waits for the next try.
				if (rider.hurt < dt) {
					rider.fling({rise: 0.8, vs: -17, vx: rider.vx, vy: 23})
					figure.somersault()
					const giant = game.giants.next(rider.s)
					giant.wait(game.time + AGAIN)
					game.tell(figure, Word.make({rule: TALL, to: figure.place, values: [giant.n]}))
				}
				Option.map(ahead(game, rider), giant => {
					for (const friend of game.others(figure)) {
						if (Number.between(friend.rider.s - rider.s, {maximum: 60, minimum: 0})) {
							friend.wave(game.time + 0.1)
						}
					}
					if (isAway(figure)) return
					if (!isFlicked(rider)) {
						gather(rider, crew(game, figure), dt)
					}
					meet(game, figure, dt)
					const isDive = rider.hold || rider.vy < DIVE
					pipe(
						game.others(figure),
						Array.findFirst(friend =>
							game.isPerson(friend.place) ? lands(rider, friend.rider, GENEROUS) : isDive && lands(rider, friend.rider)
						),
						Option.filter(() => aim(rider, giant, game.choice.sliders.gravity)),
						Option.map(friend => {
							figure.somersault()
							thrown(figure, friend, giant)
							game.tell(figure, Word.make({rule: TALL, to: friend.place, values: [giant.n]}))
						})
					)
				})
			}
		}
	}
}
