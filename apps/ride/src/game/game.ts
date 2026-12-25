// The rules of one game: the land, the giants, four riders and what they do to each other, for the choice it is given. Numbers only: no page, no drawing, no network.
import {Array, Equal, HashSet, MutableHashSet, Number, Option, pipe} from 'effect'

import {Dice} from './dice.ts'
import {bumped, landed, shattered, stomped} from './effects.ts'
import {Figure} from './figure.ts'
import {Pilot} from './pilot.ts'
import {Strokes} from './strokes.ts'
import type {Variant} from './variant.ts'

import {Crowd} from '#giants/crowd.ts'
import type {Giant} from '#giants/giant.ts'
import {GIANTS} from '#giants/list.ts'
import type {Touch} from '#gifts/gift.ts'
import {GIFTS} from '#gifts/list.ts'
import {Ground} from '#land/ground.ts'
import {LAND} from '#land/list.ts'
import {PLACES} from '#room/contract.ts'
import type {Choice, Place, VariantId, Word} from '#room/contract.ts'
import {STEERINGS} from '#steering/list.ts'
import {TOGETHER} from '#together/list.ts'
import type {Rule} from '#together/rule.ts'

// Those of a list that are on. A name this version does not know is left out.
function on<Kind extends Variant>(list: readonly Kind[], ids: readonly VariantId[]) {
	const chosen = HashSet.fromIterable(ids)
	return Array.filter(list, variant => HashSet.has(chosen, variant.id))
}

// The one that is on, or the first.
export function picked<Kind extends Variant>(list: readonly [Kind, ...Kind[]], id: VariantId) {
	return pipe(
		list,
		Array.findFirst(variant => variant.id === id),
		Option.getOrElse(() => list[0])
	)
}

// Without land or giants there is no game, so with none this version knows it is the first.
function some<Kind extends Variant>(list: readonly [Kind, ...Kind[]], ids: readonly VariantId[]) {
	const chosen = on(list, ids)
	return Array.isReadonlyArrayNonEmpty(chosen) ? chosen : [list[0]]
}

export type Played = {readonly id: VariantId; readonly rule: Rule}

export abstract class Game {
	public choice: Choice
	public readonly dice: Dice
	public readonly land = new Ground([LAND[0]])
	public readonly giants = new Crowd(this.land)
	public readonly pilot = new Pilot(STEERINGS[0], this.land)
	public readonly strokes: Strokes
	public readonly figures: readonly [Figure, ...Figure[]]
	// Seconds since it began.
	public time = 0
	// How hard the ground shakes.
	public shake = 0

	protected rules: readonly Played[] = []
	private gifts: readonly Touch[] = []
	// The choice that everything above follows.
	private played = Option.none<Choice>()

	protected constructor(choice: Choice, seed: number) {
		this.choice = choice
		this.dice = new Dice(seed)
		this.strokes = new Strokes(this.land, this.dice)
		this.figures = Array.map(PLACES, place => new Figure(place, STEERINGS[0], this.land))
		this.choose(choice)
	}

	// What a rule has to tell a rider on another machine.
	public abstract tell(from: Figure, word: Word): void

	public others(figure: Figure) {
		return Array.filter(this.figures, other => other !== figure)
	}

	public figure(place: Place) {
		return this.figures[place] ?? this.figures[0]
	}

	public jolt(hard: number) {
		this.shake = Number.max(this.shake, hard)
	}

	private follow() {
		this.rules = Array.map(on(TOGETHER, this.choice.several.together), kind => ({id: kind.id, rule: kind.rule(this)}))
	}

	private give() {
		this.gifts = Array.flatMap(this.figures, carrier =>
			pipe(
				this.choice.gifts,
				Array.get(carrier.place),
				Option.flatMap(id => Array.findFirst(GIFTS, gift => gift.id === id)),
				Option.map(gift => gift.give(carrier.rider, this)),
				Option.toArray
			)
		)
	}

	// Rules and gifts remember nothing of the game before.
	protected begin() {
		this.follow()
		this.give()
	}

	// Takes another choice, in the middle of a ride. What stays the same is left alone: somebody else's slider never starts your steering anew.
	public choose(choice: Choice) {
		this.choice = choice
		const isOther = (read: (choice: Choice) => unknown) =>
			!Option.exists(this.played, was => Equal.equals(read(was), read(choice)))
		if (isOther(next => next.one.steering)) {
			const steering = picked(STEERINGS, choice.one.steering)
			this.pilot.steer(steering)
			for (const figure of this.figures) figure.drive = steering.drive(figure.rider, this.land)
		}
		if (isOther(next => next.several.land)) this.land.shapes = some(LAND, choice.several.land)
		if (isOther(next => [next.several.land, next.several.giants])) {
			this.giants.choose(some(GIANTS, choice.several.giants))
		}
		if (isOther(next => next.several.together)) {
			this.follow()
		}
		if (isOther(next => next.gifts)) this.give()
		this.played = Option.some(choice)
	}

	// One step of any rider: what the sliders say, bent by the gifts.
	public ride(figure: Figure, dt: number) {
		figure.rider.setFeel(this.choice.sliders)
		for (const touch of this.gifts) touch(figure.rider, dt)
		figure.drive.step(dt)
		if (figure.rider.landed > 0) this.lands(figure)
	}

	protected lands(figure: Figure) {
		landed(this, figure.rider)
	}

	// The giant next to this rider: through its heart, or off its chest.
	protected meet(figure: Figure, dt: number) {
		const giant = this.giants.next(figure.rider.s - 7)
		if (this.giants.isBroken(giant)) return
		const met = giant.meet(figure.rider, dt)
		if (met === 'breaks') {
			figure.rider.through()
			this.shatter(giant, figure)
		}
		if (met === 'bounces') {
			figure.rider.bounce()
			giant.hit = this.time
			bumped(this, figure.rider)
		}
	}

	// The two giants around this rider move.
	protected stir(figure: Figure, dt: number) {
		const first = this.giants.next(figure.rider.s - 60)
		for (const giant of [first, this.giants.get(Number.increment(first.n))]) {
			const isUp = giant.up > 0
			giant.move(dt, figure.rider, this.time)
			if (isUp && giant.up === 0 && !this.giants.isBroken(giant) && figure.rider.s > giant.s) {
				const high = figure.rider.y - this.land.height(figure.rider.x, figure.rider.s)
				if (figure.rider.s - giant.s < 60 && high < 6) figure.rider.stomp()
				stomped(this, giant)
			}
		}
	}

	// A giant breaks once. Says whether it was this time.
	protected shatter(giant: Giant, by: Figure) {
		if (this.giants.isBroken(giant)) return false
		MutableHashSet.add(this.giants.broke, giant.n)
		shattered(this, giant, by.rider)
		return true
	}
}
