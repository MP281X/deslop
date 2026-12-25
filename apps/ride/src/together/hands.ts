// Fly close with your thumbs up and you take each other's hands: a chain of two, three, four, lighter with every one. Whoever presses lets go and dives.
import {Array, Function, Number, Option, Order, Result, pipe} from 'effect'

import {Rule} from './rule.ts'
import type {RuleKind} from './rule.ts'

import {sparked} from '#game/effects.ts'
import type {Figure} from '#game/figure.ts'
import type {Rider} from '#game/rider.ts'
import {clamp} from '#rig/space.ts'
import {PLACES, VariantId} from '#room/contract.ts'

// Seconds until you take hands again.
const REST = 2.5
// So near their place in the chain, in metres, they hold on.
const LINKED = 1.5

const ACROSS = Order.mapInput(Order.Number, (figure: Figure) => figure.rider.x)

// How long somebody holds hands, how long not, and how many they are.
class Link {
	held = 0
	// What the last step found: how many could be in the chain, and how far this one is from their place in it.
	private near = 1
	private away = 0
	private count = 1
	private free = REST

	isRested() {
		return this.free >= REST
	}

	find(near: number, away: number) {
		this.near = near
		this.away = away
	}

	// Says whether the chain has just become longer.
	pass(dt: number) {
		this.free += dt
		if (this.near < 2) {
			if (this.held > 0.3) this.free = 0
			this.held = 0
			this.count = 1
		} else {
			this.held = Number.max(0, this.held + (this.away < LINKED ? dt : -dt))
		}
		if (this.held < 0.25 || this.near <= this.count) return false
		this.count = this.near
		return true
	}
}

// To your place in the chain, which every phone finds alike: from left to right. Says how far away it is.
function draw(figure: Figure, chain: readonly Figure[], dt: number) {
	function mean(read: (one: Rider) => number) {
		return Number.sumAll(Array.map(chain, one => read(one.rider))) / chain.length
	}
	const place = pipe(
		chain,
		Array.findFirstIndex(one => one === figure),
		Option.getOrElse(Function.constant(0))
	)
	const along = mean(one => one.s) - figure.rider.s
	const across = mean(one => one.x) + (place - Number.decrement(chain.length) / 2) * 2.25 - figure.rider.x
	const up = mean(one => one.y) - figure.rider.y
	const away = Math.hypot(along, across, up)
	const share = clamp(dt * 5, 0, 1)
	figure.rider.nudge(
		(mean(one => one.vs) + clamp(along * 2.5, -16, 16) - figure.rider.vs) * share,
		(clamp(across * 4, -14, 14) - figure.rider.vx) * share,
		(mean(one => one.vy) + clamp(up * 2.5, -14, 14) - figure.rider.vy) * share +
			(away < LINKED ? Number.min(17, 4.9 * chain.length) * dt : 0)
	)
	return away
}

class Hands extends Rule {
	private readonly links = Array.map(PLACES, () => new Link())

	private isFree(figure: Figure) {
		return (
			figure.rider.air &&
			!figure.rider.hold &&
			figure.rider.thrown > 0.5 &&
			Option.isNone(figure.rider.on) &&
			this.game.isPerson(figure.place) &&
			!figure.isNew() &&
			pipe(
				this.links,
				Array.get(figure.place),
				Option.exists(link => link.isRested())
			)
		)
	}

	// These, and everybody near one of them who is near one of them.
	private gather(chain: readonly Figure[], rest: readonly Figure[]): readonly Figure[] {
		const [near, far] = Array.partition(rest, friend =>
			Array.some(chain, one => one.rider.away(friend.rider) < 15) ? Result.succeed(friend) : Result.fail(friend)
		)
		return Array.isReadonlyArrayEmpty(near) ? chain : this.gather([...chain, ...near], far)
	}

	override readonly pull = (figure: Figure, dt: number) => {
		pipe(
			this.links,
			Array.get(figure.place),
			Option.map(link => {
				const free = this.isFree(figure) ? Array.filter(this.game.others(figure), friend => this.isFree(friend)) : []
				const chain = this.gather([figure], free)
				link.find(chain.length, chain.length > 1 ? draw(figure, Array.sort(chain, ACROSS), dt) : 0)
			})
		)
	}

	// Once a frame, while the pull may come again for the time the news was on its way.
	override readonly tie = (dt: number) => {
		pipe(
			this.game.figures,
			Array.zip(this.links),
			Array.forEach(pair => {
				const [figure, link] = pair
				// Who stands on somebody was not asked.
				if (Option.isSome(figure.rider.on)) link.find(1, 0)
				if (link.pass(dt)) sparked(this.game, figure, 7)
				if (link.held > 0.05) figure.strike('hands', this.game.time + 0.1)
			})
		)
	}
}

export const hands: RuleKind = {id: VariantId.make('hands'), name: 'Hands', rule: game => new Hands(game)}
