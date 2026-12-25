// The computer's thumbs: its riders keep near one person, wave, and run to where that one comes down.
import {Array, HashSet, Option, Order, pipe} from 'effect'
import type {Array as Arrays} from 'effect'

import type {Figure} from './figure.ts'
import type {Game} from './game.ts'

import {clamp} from '#rig/space.ts'

// The computer looks up twenty times a second.
const BLINK = 0.05

export class Friends {
	private readonly game: Game
	private think = 0

	constructor(game: Game) {
		this.game = game
	}

	// The computer's riders keep near the first of these people, and run for all of them.
	step(dt: number, people: Arrays.NonEmptyReadonlyArray<Figure>, riders: readonly Figure[]) {
		this.think -= dt
		if (this.think <= 0) {
			this.think = BLINK
			this.look(people, riders)
		}
		const next = this.game.giants.next(people[0].rider.s)
		const early = next.s - people[0].rider.s < 230 && !this.game.giants.isBroken(next) ? next.early : 0
		for (const friend of riders) {
			// Whoever left while they stood on somebody gets off.
			friend.rider.stand(Option.none())
			friend.follow(people[0], this.game.time, dt, early)
			const giant = this.game.giants.next(friend.rider.s + 6)
			if (!this.game.giants.isBroken(giant) && (!giant.isTrial || giant.early > 0)) giant.duck(friend.rider, dt)
			this.game.ride(friend, dt)
			this.game.meet(friend, dt, Option.some(people[0].rider))
		}
	}

	private look(people: Arrays.NonEmptyReadonlyArray<Figure>, riders: readonly Figure[]) {
		for (const friend of riders) {
			friend.drive.steer({
				aim: clamp((friend.lane + people[0].home - friend.rider.x) / 9, -0.7, 0.7),
				hold: this.game.pilot.holds(friend.rider, this.game.giants.next(friend.rider.s + 6))
			})
		}
		// Whoever needs riders has their own share of them, who was flicked off last before everybody else.
		const helped = pipe(
			people,
			Array.flatMap(person =>
				Option.toArray(Option.map(this.game.helps(person), computer => ({help: computer.help, person})))
			),
			Array.sortWith(one => one.person.rider.hurt, Order.Number),
			Array.take(riders.length)
		)
		Array.forEach(helped, (one, share) => {
			one.help(
				one.person,
				Array.filter(riders, (_, n) => n % helped.length === share)
			)
		})
		const places = HashSet.fromIterable(Array.map(helped, one => one.person.place))
		for (const person of people) if (!HashSet.has(places, person.place)) this.rescue(person, riders)
	}

	// The friend nearest to where you come down runs there, if there is a chance at all. Only a bad landing needs help.
	private rescue(leader: Figure, riders: readonly Figure[]) {
		if (!leader.rider.air || !leader.rider.sure || leader.rider.vy >= 6) return
		if (leader.rider.thrown <= 3 || leader.rode <= 5) return
		if (this.game.giants.next(leader.rider.s).isLow(leader.rider)) return
		const seconds = this.game.pilot.landing(leader.rider)
		const s = this.game.pilot.ghost.s
		const x = this.game.pilot.ghost.x
		if (seconds <= 0.15 || this.game.land.slope(x, s) <= -0.12) return
		for (const friend of riders) {
			const pace = (s - friend.rider.s) / seconds
			if (
				!friend.rider.air &&
				pace > 18 &&
				pace < 92 &&
				Math.abs(pace - friend.rider.along) < 34 &&
				!Array.some(riders, other => (other !== friend || other.under.isSure) && other.under.until > this.game.time)
			) {
				friend.under.isSure = false
				friend.under.s = s
				friend.under.x = x
				friend.under.until = this.game.time + seconds
			}
		}
	}
}
