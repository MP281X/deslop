// The computer's thumbs: its riders keep near one person, wave, and run to where that one comes down.
import {Array} from 'effect'

import type {Figure} from './figure.ts'
import type {Game} from './game.ts'

import {clamp} from '#rig/space.ts'

// The computer looks up twenty times a second.
const BLINK = 0.05

export class Friends {
	private readonly game: Game
	private think = 0

	public constructor(game: Game) {
		this.game = game
	}

	// `leader` is the one the computer's riders keep near.
	public step(dt: number, leader: Figure, riders: readonly Figure[]) {
		this.think -= dt
		if (this.think <= 0) {
			this.think = BLINK
			this.look(leader, riders)
		}
		for (const friend of riders) {
			friend.follow(leader, this.game.time, dt)
			const giant = this.game.giants.next(friend.rider.s + 6)
			if (!this.game.giants.isBroken(giant)) giant.duck(friend.rider, dt)
			this.game.ride(friend, dt)
		}
	}

	private look(leader: Figure, riders: readonly Figure[]) {
		// Arms up: land on me.
		if (leader.rider.air && leader.rider.vy < 4) {
			for (const friend of this.game.others(leader)) {
				if (
					leader.rider.y - friend.rider.y > 2 &&
					Math.abs(friend.rider.s - leader.rider.s) < 26 &&
					Math.abs(friend.rider.x - leader.rider.x) < 10
				) {
					friend.waveUntil = this.game.time + 0.25
				}
			}
		}
		this.rescue(leader, riders)
		for (const friend of riders) {
			friend.drive.steer({
				aim: clamp((friend.lane + leader.home - friend.rider.x) / 9, -0.7, 0.7),
				hold: this.game.pilot.holds(friend.rider, this.game.giants.next(friend.rider.s + 6))
			})
		}
	}

	// The friend nearest to where you come down runs there, if there is a chance at all. Only a bad landing needs help.
	private rescue(leader: Figure, riders: readonly Figure[]) {
		if (!leader.rider.air || !leader.rider.sure || leader.rider.vy >= 6) return
		if (leader.rider.thrown <= 3 || leader.rode <= 5) return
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
				!Array.some(riders, other => other !== friend && other.under.until > this.game.time)
			) {
				friend.under.s = s
				friend.under.x = x
				friend.under.until = this.game.time + seconds
			}
		}
	}
}
