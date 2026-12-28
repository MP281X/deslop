// What a fighter has to know, as few strokes of a pen: his life, the enemy's, his friends', whom he is locked to, and a
// mark above each thumb.
import {Array, HashSet, MutableHashMap, Number, Option, Struct, pipe} from 'effect'

import {loadOf} from './fight-finger.ts'
import {Phase} from './finger.ts'
import type {Finger} from './finger.ts'
import type {Said} from './glass.ts'
import {Feet} from './lens.ts'
import type {Lens, Spot} from './lens.ts'
import {Ink} from './strokes.ts'
import type {Dot, Strokes} from './strokes.ts'
import type {Touch} from './touch.ts'

import type {Fighter} from '#rules/fighter.ts'
import {clamp, ease, forRange, larger, lerp, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'
import {FRIENDS, Word} from '#rules/wire.ts'

// Milliseconds a life is drawn on in.
const DRAW = 100
// Milliseconds what was lost stays before it shrinks, and shrinks.
const HOLD = 170
const SHRINK = 230
// Milliseconds after which a flick's mark is gone.
const GONE = 200
// Points a flick's mark keeps from the edge.
const AWAY = 27
// Two strokes that lean to one another and never meet; the second is a little shorter and lower.
const WINGS = [
	{ax: -19, ay: 10.5, bx: -5, by: -11.5, half: 2.2, late: 0, lean: -1, seed: 3},
	{ax: 4.6, ay: -9.5, bx: 17.5, by: 7.5, half: 1.9, late: 18, lean: 1, seed: 8}
] as const

// How far the life stroke sits above the head.
const ABOVE = new Vec(0, 0.5, 0)

export type Standing = {
	// Where he is shown, which is not always where his body is.
	readonly at: Spot
	readonly body: Fighter
	// Only the confirmed body can sink into the street.
	readonly ink: number
	// What is left of his life, 0 to 1.
	readonly left: number
	// 0 is who plays here, else one more than his slot.
	readonly nth: number
}

export type Sheet = {
	readonly at: number
	// The chest of whom he is locked to.
	readonly held: Option.Option<Spot>
	readonly lens: Lens
	readonly living: readonly {
		readonly head: Spot
		// Bone for himself, red for an enemy, teal for a friend.
		readonly ink: number
		// 0 to 1.
		readonly left: number
		readonly nth: number
		readonly place: Spot
	}[]
	// Keys or a controller: nothing for thumbs.
	readonly quiet: boolean
	// Reduced motion: strokes are simply there.
	readonly still: boolean
}

type Living = Sheet['living'][number]

function out(share: number) {
	return 1 - (1 - share) ** 3
}

// How much is left of a life, and until when what a blow took still shows.
class Life {
	readonly since: number
	private hit = -Infinity
	private now: number
	private was: number

	constructor(left: number, at: number) {
		this.since = at
		this.now = left
		this.was = left
	}

	tell(left: number, scene: Sheet) {
		if (left < this.now - 1e-4) {
			this.was = larger(this.now, this.lost(scene))
			this.hit = scene.at
		} else if (left > this.now + 1e-4) {
			this.was = left
			this.hit = -Infinity
		}
		this.now = left
		return left
	}

	lost(scene: Sheet) {
		const gone = scene.at - this.hit
		if (!Number.between(gone, {maximum: HOLD + SHRINK, minimum: 0})) return this.now
		return scene.still || gone < HOLD ? this.was : lerp(this.was, this.now, ease((gone - HOLD) / SHRINK))
	}
}

// Where a thumb flicked, and which way.
class Flick {
	at: Dot
	readonly ink: number
	readonly seed: number
	readonly since: number
	readonly way: number
	private readonly finger: Finger

	constructor(said: Said, options: {readonly lean: number; readonly seed: number; readonly since: number}) {
		this.at = Struct.pick(said.finger, ['x', 'y'])
		this.finger = said.finger
		// Up is white, aside and back are red.
		this.ink = said.word === Word.Parry ? Ink.Bone : Ink.Red
		this.seed = options.seed
		this.since = options.since
		this.way = said.way + options.lean
	}

	// It stays with its thumb as long as that is on the glass.
	follow(touch: Touch) {
		if (Array.some(touch.fingers, finger => finger === this.finger)) this.at = Struct.pick(this.finger, ['x', 'y'])
	}
}

function turned(at: Dot, way: number, by: Dot) {
	return {
		x: at.x + by.x * Math.cos(way) - by.y * Math.sin(way),
		y: at.y + by.x * Math.sin(way) + by.y * Math.cos(way)
	} satisfies Dot
}

// Above a head; only a locked enemy waits at the edge of the picture.
function over(one: Living, lens: Lens) {
	const spot = lens.project(one.head)
	const isFoe = one.ink === Ink.Red
	const k = clamp(5.5 / larger(spot.far, 1), isFoe ? 0.85 : 0.62, 1.15)
	const half = (isFoe ? 44 : 25) * k
	const isBehind = spot.far < 0.1
	const beside = spot.x > lens.wide / 2 ? -99 : lens.wide + 99
	if (!isFoe) return {k, x: spot.x, y: spot.y}
	const x = isBehind ? beside : spot.x
	return {
		k,
		x: clamp(x, lens.left + 12 + half, lens.wide - lens.right - 12 - half),
		// Not under his own.
		y: clamp(isBehind ? lens.high * 0.45 : spot.y, lens.top + 14 + (x < lens.wide * 0.5 ? 28 : 0), lens.high * 0.62)
	}
}

// The network position and the posed bones both include altitude. Shift only by the correction between them.
export function shiftOf(one: Standing) {
	return new Vec(one.at.x - one.body.place.x, one.at.y - (one.body.place.y + one.body.alt), one.at.z - one.body.place.z)
}

// His own life, whom he is locked to, and his friends'.
export function livesOf(standing: readonly Standing[], lock: number) {
	const foe = Number.increment(lock)
	return {
		held: pipe(
			standing,
			Array.findFirst(one => one.nth === foe && one.nth > 0),
			Option.map(one => shiftOf(one).add(one.body.rig.chest.at))
		),
		living: pipe(
			standing,
			Array.filter(one => one.nth <= FRIENDS || one.nth === foe),
			Array.map(one => {
				const other = one.nth === foe ? Ink.Red : Ink.Teal
				return {
					head: shiftOf(one).add(one.body.rig.head.at).add(ABOVE),
					ink: one.nth === 0 ? Ink.Bone : other,
					left: one.left,
					nth: one.nth,
					place: one.at
				}
			})
		)
	}
}

export class Marks {
	private readonly strokes: Strokes
	private readonly touch: Touch
	// Since when the hint at the start waits; none once the view was turned.
	private hint = Option.some(Infinity)
	private flicks: readonly Flick[] = []
	private flicked = 0
	private readonly lives = MutableHashMap.empty<number, Life>()
	// Where the thumbs rested last.
	private rest = {fight: {x: 0, y: 0}, walk: {x: 0, y: 0}}
	private wide = 0

	constructor(touch: Touch, strokes: Strokes) {
		this.touch = touch
		this.strokes = strokes
	}

	hear(said: Said, at: number) {
		if (said.finger.still || (said.word !== Word.Parry && said.word !== Word.Dodge)) return
		this.flicks = pipe(
			this.flicks,
			Array.append(new Flick(said, {lean: this.touch.glass.lean, seed: this.flicked % 4, since: at})),
			Array.takeRight(4)
		)
		this.flicked = Number.increment(this.flicked)
	}

	write(scene: Sheet) {
		this.strokes.clear()
		const there = HashSet.fromIterable(Array.map(scene.living, Struct.get('nth')))
		for (const nth of Array.fromIterable(MutableHashMap.keys(this.lives))) {
			if (!HashSet.has(there, nth)) MutableHashMap.remove(this.lives, nth)
		}
		for (const one of scene.living) this.life(one, scene)
		pipe(
			scene.held,
			Option.flatMap(chest => scene.lens.sees(chest)),
			Option.map(spot => {
				this.strokes.dot(spot, {alpha: 1, half: 3.6})
			})
		)
		if (!scene.quiet) this.thumbs(scene)
	}

	// The body is already back on deck. Leave the middle of the splash clear.
	foam(hero: Fighter, lens: Lens) {
		const u = (hero.time - hero.ground.splash) / 0.54
		if (!Number.between(u, {maximum: 1, minimum: 0})) return
		const spot = lens.project(hero.ground.foam)
		if (spot.far < 0.2) return
		const r = lens.high / larger(3, spot.far)
		forRange(0, 20, i => {
			const k = i * 2.4
			const d = (i % 2 === 1 ? 1 : -1) * r * (0.46 + 0.48 * u + 0.25 * Math.sin(k))
			const y = spot.y + 0.16 * r * Math.cos(k)
			const up = r * (0.26 + 0.1 * (i % 4)) * (1 - u)
			this.strokes.add({
				alpha: 1 - u,
				by: {x: spot.x + d * 0.85, y: y - up * 1.35},
				end: 1,
				from: {x: spot.x + d * 0.76, y},
				half: 2.4,
				ink: i % 4 === 0 ? Ink.Teal : Ink.Bone,
				rim: 0.6,
				seed: i,
				start: 0,
				tear: 1,
				to: {x: spot.x + d * 1.28, y: y - up * 0.68}
			})
			if (i % 3 === 0) {
				this.strokes.add({
					alpha: 1 - u,
					by: {x: spot.x + d * 1.42, y: y - up * 0.86},
					end: 1,
					from: {x: spot.x + d * 1.38, y: y - up * 0.81},
					half: 2,
					ink: Ink.Bone,
					rim: 0.5,
					seed: i,
					start: 0,
					tear: 0.5,
					to: {x: spot.x + d * 1.46, y: y - up * 0.84}
				})
			}
		})
	}

	private life(one: Living, scene: Sheet) {
		const life = pipe(
			this.lives,
			MutableHashMap.get(one.nth),
			Option.getOrElse(() => {
				const made = new Life(one.left, scene.at)
				MutableHashMap.set(this.lives, one.nth, made)
				return made
			})
		)
		if (one.ink === Ink.Bone) {
			const at = {x: scene.lens.left + 18, y: larger(scene.lens.top + 8, 20)}
			this.bar(life, {at, half: 2.8, k: 1.75, long: clamp(scene.lens.wide * 0.3, 112, 200), one}, scene)
			return
		}
		if (one.ink === Ink.Teal && !scene.lens.holds(one.head)) return
		const spot = over(one, scene.lens)
		const long = (one.ink === Ink.Red ? 88 : 50) * spot.k
		const half = (one.ink === Ink.Red ? 3.4 : 1.6) * spot.k
		this.bar(life, {at: {x: spot.x - long / 2, y: spot.y - 6}, half, k: spot.k, long, one}, scene)
	}

	// One stroke, as long as what is left, with a thin dark edge.
	private bar(
		life: Life,
		look: {readonly at: Dot; readonly half: number; readonly k: number; readonly long: number; readonly one: Living},
		scene: Sheet
	) {
		const left = life.tell(look.one.left, scene)
		const on = scene.still ? 1 : out(clamp((scene.at - life.since) / DRAW))
		const lost = smaller(on, life.lost(scene))
		const line = {
			alpha: 1,
			by: {x: look.at.x + look.long * 0.45, y: look.at.y + 1.1 * look.k},
			from: look.at,
			half: look.half,
			rim: 1.1,
			to: {x: look.at.x + look.long, y: look.at.y - 0.7 * look.k}
		}
		const seed = look.one.nth * 3.7 + 2
		if (lost > left + 0.002) {
			this.strokes.add({
				...line,
				end: lost,
				ink: look.one.ink === Ink.Red ? Ink.Bone : Ink.Red,
				seed,
				start: larger(0, left - 0.006),
				tear: 1.7 * look.k
			})
		}
		if (left > 0.002) {
			this.strokes.add({
				...line,
				end: smaller(on, larger(left, 0.03)),
				ink: look.one.ink,
				seed,
				start: 0,
				tear: 2.2 * look.k
			})
		}
	}

	private thumbs(scene: Sheet) {
		const feet = new Feet(
			scene.lens,
			pipe(
				scene.living,
				Array.filter(one => one.ink !== Ink.Teal),
				Array.map(Struct.get('place'))
			)
		)
		if (this.wide !== scene.lens.wide) {
			this.wide = scene.lens.wide
			this.rest = {
				fight: {
					x: scene.lens.wide - scene.lens.right - smaller(100, scene.lens.wide * 0.24),
					y: scene.lens.high - smaller(300, scene.lens.high * 0.55)
				},
				walk: {
					x: scene.lens.left + smaller(104, scene.lens.wide * 0.24),
					y: scene.lens.high - smaller(262, scene.lens.high * 0.5)
				}
			}
		}
		this.arc(scene)
		const on = Array.filter(this.touch.fingers, finger => finger.phase !== Phase.Ignored && !finger.still)
		for (const finger of on) this.thumb(finger, scene, feet)
		const walks = Array.some(on, finger => finger.phase === Phase.Stick)
		const fights = Array.some(on, finger => finger.phase !== Phase.Stick)
		if (!walks) this.idle(this.rest.walk, feet)
		if (!fights) this.idle(this.rest.fight, feet)
		this.flicks = Array.filter(this.flicks, flick => scene.at - flick.since < GONE)
		for (const flick of this.flicks) this.flick(flick, scene, feet)
	}

	private idle(at: Dot, feet: Feet) {
		this.strokes.dot({x: feet.clear(at, 8), y: at.y}, {alpha: 0.34, half: 1.9})
	}

	// Above the thumb, where it does not hide it.
	private thumb(finger: Finger, scene: Sheet, feet: Feet) {
		const at = {
			x: clamp(finger.x, scene.lens.left + 24, scene.lens.wide - scene.lens.right - 24),
			y: clamp(finger.y - 62, scene.lens.top + 60, scene.lens.high - scene.lens.low - 24)
		}
		if (finger.phase === Phase.Stick) {
			this.rest = {...this.rest, walk: at}
			const y = -this.touch.stick.y
			this.strokes.dot(
				{x: feet.clear(at, 16) + this.touch.stick.x * 7, y: at.y + y * 7},
				{alpha: 1, half: 2.9, x: this.touch.stick.x * 9, y: y * 9}
			)
			return
		}
		this.rest = {...this.rest, fight: at}
		if (finger.phase === Phase.Spent) return
		this.strokes.dot({x: feet.clear(at, 8), y: at.y}, {alpha: 1, half: 2.9 + 1.7 * loadOf(finger, scene.at)})
	}

	// Once, at the start: the view is turned by an arc as a thumb draws it. Bent, so that nobody takes it for a life.
	private arc(scene: Sheet) {
		this.hint = pipe(
			this.hint,
			Option.filter(() => !this.touch.view.turning),
			Option.map(since => smaller(since, scene.at))
		)
		Option.map(this.hint, since => {
			const share = (scene.at - since - 900) / 1500
			if (share <= 0 || share >= 1) return
			const inner = scene.lens.wide - scene.lens.right
			const long = smaller(150, scene.lens.wide * 0.34)
			const x = smaller(inner - smaller(100, scene.lens.wide * 0.24), inner - 16 - long / 2)
			const y = scene.lens.high - smaller(300, scene.lens.high * 0.55) - 24
			this.strokes.add({
				alpha: 0.6,
				by: {x: x - long * 0.06, y: y - long * 0.56},
				end: scene.still ? 1 : ease(share * 1.7),
				from: {x: x - long / 2, y: y + 4},
				half: 1.9,
				ink: Ink.Bone,
				rim: 0.8,
				seed: 5,
				start: scene.still ? 0 : ease(share * 1.7 - 0.7),
				tear: 3,
				to: {x: x + long / 2, y}
			})
		})
	}

	// On like a pen in 85 ms, off from its start by 200, and it runs on the way the thumb went.
	private flick(flick: Flick, scene: Sheet, feet: Feet) {
		flick.follow(this.touch)
		const gone = scene.at - flick.since
		const go = scene.still ? 0 : 20 * out(gone / GONE)
		const spot = {
			x: clamp(flick.at.x, scene.lens.left + AWAY, scene.lens.wide - scene.lens.right - AWAY),
			y: clamp(flick.at.y - 66, scene.lens.top + AWAY + 40, scene.lens.high - scene.lens.low - AWAY)
		}
		const at = {
			x: clamp(
				feet.clear(spot, AWAY) + Math.sin(flick.way) * go,
				scene.lens.left + 22,
				scene.lens.wide - scene.lens.right - 22
			),
			y: spot.y - Math.cos(flick.way) * go
		}
		for (const wing of WINGS) {
			this.strokes.add({
				alpha: 1,
				by: turned(at, flick.way, {x: (wing.ax + wing.bx) / 2 + wing.lean * 1.6, y: (wing.ay + wing.by) / 2 - 1.4}),
				end: scene.still ? 1 : out(clamp((gone + 9 - wing.late) / 82)),
				from: turned(at, flick.way, {x: wing.ax, y: wing.ay}),
				half: wing.half,
				ink: flick.ink,
				rim: 0.85,
				seed: flick.seed + wing.seed,
				start: scene.still ? 0 : ease((gone - 118 - wing.late * 0.7) / 62),
				tear: 3,
				to: turned(at, flick.way, {x: wing.bx, y: wing.by})
			})
		}
	}
}
