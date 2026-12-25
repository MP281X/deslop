// The rules of one game: the land, the giants, four riders and what they do to each other, for the choice it is given. Numbers only: no page, no drawing, no network.
import {Array, Equal, HashSet, Number, Option, Order, Predicate, Struct, pipe} from 'effect'

import {Dice} from './dice.ts'
import {bumped, done, landed, shattered, sparked, splintered, stomped, tossed} from './effects.ts'
import {Figure} from './figure.ts'
import {Pilot} from './pilot.ts'
import type {Feat, Rider} from './rider.ts'
import {Strokes} from './strokes.ts'
import type {Variant} from './variant.ts'

import {Crowd, PARTS} from '#giants/crowd.ts'
import type {Around, Giant} from '#giants/giant.ts'
import {GIANTS} from '#giants/list.ts'
import {TALL} from '#giants/tall.ts'
import {NOTHING} from '#gifts/gift.ts'
import type {Touch} from '#gifts/gift.ts'
import {GIFTS} from '#gifts/list.ts'
import {Ground, SEAM} from '#land/ground.ts'
import {LAND} from '#land/list.ts'
import {clamp} from '#rig/space.ts'
import {HEARTS, PLACES, GameState, Section, Won, changed} from '#room/contract.ts'
import type {Changed, Choice, Place, Run, VariantId, Word} from '#room/contract.ts'
import {STEERINGS} from '#steering/list.ts'
import {TOGETHER} from '#together/list.ts'
import type {Rule} from '#together/rule.ts'

// How far behind the last rider the way is forgotten.
const BEHIND = 500
// Land and giants change no sooner than so many metres after the last time.
const APART = 150
// How far behind a rider a giant still has to do with them, the largest one too.
const LONG = 95
// Somebody who just began breaks a heart at less speed: first they have to learn what it is for.
const FIRST = {fast: 0.8}
// The longest step of a rider nobody here rides.
export const STEP = 1 / 60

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

// Without giants there is no game, so with none this version knows it is the first.
function some<Kind extends Variant>(list: readonly [Kind, ...Kind[]], ids: readonly VariantId[]) {
	const chosen = on(list, ids)
	return Array.isReadonlyArrayNonEmpty(chosen) ? chosen : [list[0]]
}

// Metres before a giant of life-size within which nobody is thrown up by a gift.
const CLEAR = 100

// The way as this choice has it, from this giant, so many metres on and so high up. A land that is the same as `before` just goes on.
function sectionOf(
	choice: Choice,
	start: {readonly first: number; readonly from: number; readonly up: number},
	before = Option.none<Section['land']>()
) {
	const hasTall = Array.contains(choice.several.together, TALL)
	const land = pipe(
		before,
		Option.filter(old => old.id === choice.one.land && old.hasTall === hasTall),
		Option.getOrElse(() => ({...start, hasTall, id: choice.one.land}))
	)
	return Section.make({first: start.first, from: start.from, giants: choice.several.giants, land})
}

// A giant, or a part of it, that breaks, and when.
export type Burst = {readonly at: number; readonly giant: Giant; readonly part: number}

export type Played = {readonly id: VariantId; readonly rule: Rule}

export abstract class Game {
	choice: Choice
	readonly dice: Dice
	readonly land = new Ground(LAND[0])
	readonly giants = new Crowd(this.land)
	readonly pilot = new Pilot(STEERINGS[0], this.land)
	readonly strokes: Strokes
	readonly figures: readonly [Figure, ...Figure[]]
	// By place, the other three.
	private readonly rest: readonly (readonly Figure[])[]
	// The people, by place. The computer rides the others.
	people: readonly Place[] = [0]
	// Seconds since it began, the same on every machine.
	time = 0
	// How hard the ground shakes.
	shake = 0
	// It works out what somebody did a moment ago: that is not seen again.
	isLate = false

	run: typeof Run.Type
	// How much news it had.
	heard = 0
	// What was agreed on and begins in a moment, the first one first.
	coming: readonly Changed[] = []
	// The last hearts and whose they were, the newest at the end.
	won: readonly Won[] = []
	protected sections: Array.NonEmptyReadonlyArray<Section>
	// Who the giants see.
	private readonly around: Around
	protected rules: readonly Played[] = []
	private gifts: readonly {readonly carrier: Figure; readonly touch: Touch}[] = []
	// The choice that everything above follows.
	private played = Option.none<Choice>()

	protected constructor(run: typeof Run.Type, choice: Choice, seed: number) {
		this.run = run
		this.choice = choice
		this.sections = [sectionOf(choice, {first: 0, from: 0, up: 0})]
		this.dice = new Dice(seed)
		this.strokes = new Strokes(this.land, this.dice)
		this.figures = Array.map(PLACES, place => new Figure(place, STEERINGS[0], this.land))
		this.around = {all: Array.map(this.figures, figure => figure.rider), now: 0, people: []}
		this.rest = Array.map(this.figures, figure => Array.filter(this.figures, other => other !== figure))
		this.choose(choice)
		this.sit(this.people)
	}

	protected sit(people: readonly Place[]) {
		this.people = people
		this.around.people = Array.map(people, place => this.figure(place).rider)
	}

	isPerson(place: Place) {
		return Array.contains(this.people, place)
	}

	// Where the last of all four is.
	private last() {
		return Array.reduce(this.figures, Infinity, (least, figure) => Number.min(least, figure.rider.s))
	}

	// The rule that wants riders of the computer for this person now.
	helps(person: Figure) {
		return pipe(
			this.rules,
			Array.map((played: Played) => Option.filter(played.rule.computer, one => one.needs(person))),
			Option.firstSomeOf
		)
	}

	// Whether the computer's thumb would hold for this rider.
	holds(figure: Figure) {
		return (
			Array.some(this.rules, played => Option.exists(played.rule.computer, one => one.holds(figure))) ||
			this.pilot.hunts(figure.rider, this.giants.next(figure.rider.s + 6))
		)
	}

	// What a rule has to say about a rider to every other machine.
	abstract readonly tell: (from: Figure, word: Word) => void
	// Whether anybody here sees what happens around this rider.
	abstract readonly isNear: (figure: Figure) => boolean

	others(figure: Figure) {
		return this.rest[figure.place] ?? []
	}

	// Whose shoulders this rider can land on: before a giant one has to come down on, only those of people.
	carriers(figure: Figure) {
		const isLow = this.giants.next(figure.rider.s).isLow(figure.rider)
		return Array.filter(this.others(figure), other => !isLow || this.isPerson(other.place))
	}

	figure(place: Place) {
		return this.figures[place] ?? this.figures[0]
	}

	jolt(hard: number) {
		this.shake = Number.max(this.shake, hard)
	}

	// As long as giants too tall for one stand on the way, there is somebody to throw you.
	private follow() {
		const more = Array.some(this.sections, section => section.land.hasTall) ? [TALL] : []
		const kinds = on(TOGETHER, [...this.choice.several.together, ...more])
		// While the same rules go on, whoever stands on somebody stays there.
		if (kinds.length === this.rules.length && Array.every(kinds, (kind, n) => kind.id === this.rules[n]?.id)) return
		for (const figure of this.figures) figure.rider.stand(Option.none())
		this.rules = Array.map(kinds, kind => ({id: kind.id, rule: kind.rule(this)}))
	}

	private give() {
		this.gifts = Array.flatMap(this.figures, carrier => {
			const given = Array.filter(GIFTS, gift => gift.id === this.choice.gifts[carrier.place])
			carrier.wear(NOTHING)
			return Array.map(given, gift => {
				carrier.wear(gift)
				return {carrier, touch: gift.give(carrier, this)}
			})
		})
	}

	// Rules and gifts remember nothing of the game before.
	protected begin() {
		this.rules = []
		this.follow()
		this.give()
	}

	private lay(sections: Array.NonEmptyReadonlyArray<Section>, kept: number) {
		this.sections = sections
		const lands = Array.map(sections, section => ({
			first: section.land.first,
			from: section.land.from,
			hasTall: section.land.hasTall,
			trail: picked(LAND, section.land.id),
			up: section.land.up
		}))
		// Where only the giants change the land goes on.
		const [first, ...others] = lands
		this.land.lay([first, ...Array.filter(others, (land, n) => land.from !== lands[n]?.from)])
		this.giants.line(
			Array.map(sections, section => {
				const kinds = some(GIANTS, section.giants)
				return {
					first: section.first,
					from: section.land.first,
					high: section.land.hasTall ? Array.filter(kinds, kind => kind.isHigh) : [],
					kinds
				}
			}),
			kept
		)
	}

	// Other land or giants from so many metres on. What begins shortly before and nobody has reached never comes, so there are few at a time.
	private build(choice: Choice, from: number) {
		const [base, ...others] = this.sections
		const isNew = from > 0
		const stay = Array.takeWhile(others, section => section.from < from - APART)
		this.lay([base, ...stay], others[stay.length]?.first ?? Infinity)
		const first = isNew ? this.giants.next(from).n : 0
		const section = sectionOf(
			choice,
			{first, from, up: isNew ? this.land.base(from) : 0},
			isNew ? Option.some(Array.lastNonEmpty([base, ...stay]).land) : Option.none()
		)
		this.lay(isNew ? [base, ...stay, section] : [section], first)
	}

	// Takes another choice, in the middle of a ride. What stays the same is left alone: somebody else's slider never starts your steering anew. Land and giants are new from so many metres on.
	choose(choice: Choice, from = 0) {
		this.choice = choice
		const isOther = (read: (choice: Choice) => unknown) =>
			!Option.exists(this.played, was => Equal.equals(read(was), read(choice)))
		if (isOther(next => next.one.steering)) {
			const steering = picked(STEERINGS, choice.one.steering)
			this.pilot.steer(steering)
			for (const figure of this.figures) figure.drive = steering.drive(figure.rider, this.land)
		}
		if (isOther(next => [next.one.land, next.several.giants, Array.contains(next.several.together, TALL)])) {
			this.build(choice, from)
		}
		if (isOther(next => next.several.together)) {
			this.follow()
		}
		if (isOther(next => next.gifts)) this.give()
		this.played = Option.some(choice)
	}

	// What was agreed on begins now, on every machine at the same moment. The way behind everybody is forgotten.
	protected agree(now: number) {
		for (const next of this.coming) if (next.at <= now) this.choose(changed(this.choice, next.change), next.from)
		if (Array.isReadonlyArrayNonEmpty(this.coming)) this.coming = Array.filter(this.coming, next => next.at > now)
		const [, second, ...others] = this.sections
		if (Predicate.isUndefined(second)) return
		if (second.from + SEAM >= this.last() - BEHIND) return
		this.lay([second, ...others], Infinity)
		this.follow()
	}

	// Everything another machine needs to go on with it.
	save() {
		const behind = this.giants.next(this.last() - BEHIND).n
		return GameState.make({
			broke: pipe(
				Array.fromIterable(this.giants.broke),
				Array.filter(broken => broken >= behind * PARTS),
				Array.takeRight(64)
			),
			choice: this.choice,
			coming: this.coming,
			heard: this.heard,
			run: this.run,
			seconds: this.time,
			sections: this.sections,
			won: this.won
		})
	}

	load(ride: GameState) {
		if (this.run !== ride.run) {
			this.run = ride.run
			this.giants.heal()
			this.begin()
		}
		for (const broken of ride.broke) this.giants.take(broken)
		this.heard = ride.heard
		this.coming = ride.coming
		// None broke later than now, whatever a phone says.
		this.won = Array.map(ride.won, won => Won.make(Struct.assign(won, {at: Number.min(won.at, ride.seconds)})))
		this.time = ride.seconds
		this.choose(ride.choice, 0)
		if (Equal.equals(this.sections, ride.sections)) return
		this.lay(ride.sections, 0)
		this.follow()
	}

	// Somebody else's rider goes on by the same rules, and by the computer's thumb when there is no news of it.
	protected carry(figure: Figure, dt: number) {
		if (figure.wait(dt)) {
			figure.drive.steer({
				aim: clamp((figure.home - figure.rider.x) / 14, -0.6, 0.6),
				hold: this.pilot.holds(figure.rider, this.giants.next(figure.rider.s + 6))
			})
		}
		const slowed = dt * figure.slow
		if (slowed > 0) this.ride(figure, slowed)
		figure.quicken(slowed)
	}

	// What its machine said was true so many seconds ago.
	protected catchUp(figure: Figure, seconds: number) {
		const left = clamp(seconds, 0, 0.6)
		this.isLate = left >= 0.0005
		if (!this.isLate) return
		this.carry(figure, Number.min(left, STEP))
		this.catchUp(figure, left - STEP)
	}

	// What a rule says somebody did to a rider: every machine does it to its own picture of that rider.
	protected obey(word: Word, from: Place) {
		for (const played of this.rules) {
			if (played.id === word.rule) played.rule.hear(this.figure(word.to), from, word.values)
		}
	}

	// One step of any rider: what the sliders say, bent by the gifts and drawn by friends. Who stands on somebody goes where they go.
	ride(figure: Figure, dt: number) {
		if (figure.begin(dt, this.choice.sliders) && !this.isLate && this.isNear(figure)) sparked(this, figure, 18)
		if (Option.isSome(figure.rider.on)) return
		if (figure.isNew()) figure.rider.bend(FIRST)
		// Whose gift throws it the highest. What somebody new carries does nothing yet, to nobody.
		const thrown = {by: figure, up: 0}
		for (const gift of this.gifts) {
			if (!figure.isNew() && !gift.carrier.isNew()) gift.touch(figure, dt)
			if (figure.rider.tossed.up > thrown.up) {
				thrown.by = gift.carrier
				thrown.up = figure.rider.tossed.up
			}
		}
		if (thrown.up > 0) this.toss(figure, thrown.by)
		for (const played of this.rules) played.rule.pull(figure, dt)
		figure.drive.step(dt)
		if (figure.rider.landed > 0) this.lands(figure)
		Option.map(figure.rider.did, feat => {
			this.does(figure, feat)
		})
	}

	// Up into the air by a friend's gift: never past the heart just ahead, never out of a friend's hands, and the computer's rider who runs to catch somebody stays below.
	private toss(figure: Figure, by: Figure) {
		if (figure.under.until > this.time || figure.isStruck(this.time)) return
		const giant = this.giants.next(figure.rider.s - 7)
		if (giant.s - Number.max(giant.grown * CLEAR, giant.low) < figure.rider.s) return
		const more = Number.max(0, figure.rider.tossed.along - figure.rider.vs)
		figure.rider.nudge(more, 0, 0)
		// Only if it is faster than how you rise already, and gets away from a hill that rises too.
		if (!this.pilot.launch(figure.rider, figure.rider.tossed.up, {gain: 5, steps: 18})) {
			figure.rider.nudge(-more, 0, 0)
			return
		}
		// Seen once, also when a late word repeats it.
		if (figure.flip === 0 && this.isNear(figure)) {
			tossed(this, figure.rider, by)
			by.greet(this.time)
		}
		figure.somersault()
	}

	// Whether a friend throws this rider somewhere better than up.
	throws(figure: Figure, friend: Figure) {
		return Array.some(this.rules, (played: Played) => played.rule.throws(figure, friend))
	}

	// What the person this machine rides does to the others.
	protected play(figure: Figure, dt: number) {
		for (const played of this.rules) played.rule.step(figure, dt)
	}

	// Everybody has moved: who is tied to somebody comes along.
	protected tie(dt: number) {
		for (const played of this.rules) played.rule.tie(dt)
	}

	protected lands(figure: Figure) {
		landed(this, figure.rider)
	}

	// What the land did with it.
	protected does(figure: Figure, feat: Feat) {
		if (feat === 'cap') figure.somersault()
		done(this, figure.rider, feat)
	}

	// What the giant next to this rider does to them. The computer's rider leaves the heart to the people, bumps only into a giant it comes early to, and knocks out only what helps this one.
	meet(figure: Figure, dt: number, person = Option.none<Rider>()) {
		const giant = this.giants.next(figure.rider.s - LONG)
		if (this.giants.isBroken(giant) || Option.isSome(figure.rider.on)) return
		const met = giant.meet(figure.rider, dt)
		const isLeft = Option.exists(person, rider =>
			Predicate.isNumber(met) ? !giant.helps(met, rider) : met !== 'bounces' || giant.early === 0
		)
		if (met === 'misses' || isLeft) return
		giant.answer(figure.rider, met, this.time)
		if (met === 'breaks') this.shatter({at: this.time, giant, part: 0}, figure)
		else if (Predicate.isNumber(met)) this.shatter({at: this.time, giant, part: met}, figure)
		else if (met === 'bounces') this.baffle(giant, figure)
	}

	// The heart is still there, and somebody feels it.
	protected baffle(giant: Giant, by: Figure) {
		bumped(this, by.rider, giant)
	}

	// The giants around everybody move: a friend's hops on this phone too.
	protected stir(figure: Figure, dt: number) {
		const first = this.giants.next(figure.rider.s - LONG).n
		this.around.now = this.time
		for (const n of Array.range(first, first + 3)) {
			const giant = this.giants.get(n)
			const isUp = giant.up > 0
			giant.move(dt, this.around)
			if (isUp && giant.up === 0 && !this.giants.isBroken(giant) && figure.rider.s > giant.s) {
				const high = figure.rider.y - this.land.height(figure.rider.x, figure.rider.s)
				if (figure.rider.s - giant.s < 60 && high < 6) figure.rider.stomp()
				stomped(this, giant)
			}
		}
	}

	// Whose heart it was, as far as this machine knows.
	protected heart(giant: number) {
		return Array.findFirst(this.won, won => won.giant === giant)
	}

	// Whose heart it is. The server knows best, if two broke it at once.
	protected win(heart: Won) {
		this.won = pipe(
			this.won,
			Array.filter(won => won.giant !== heart.giant),
			Array.append(heart),
			Array.sortWith(Struct.get('at'), Order.Number),
			Array.takeRight(HEARTS)
		)
	}

	// A giant, or a part of it, breaks once. Says whether it was this time.
	protected shatter(burst: Burst, by: Figure) {
		if (this.giants.isBroken(burst.giant, burst.part)) return false
		this.giants.take(burst.giant.n * PARTS + burst.part)
		if (burst.part > 0) {
			splintered(this, burst.giant, by.rider)
			return true
		}
		if (Option.isNone(this.heart(burst.giant.n))) {
			this.win(Won.make({at: burst.at, giant: burst.giant.n, place: by.place}))
		}
		shattered(this, burst.giant, by.rider)
		for (const played of this.rules) played.rule.broke(burst.giant, by)
		return true
	}
}
