import {Array, HashSet, MutableHashMap, Number, Option, Result, String, Struct, pipe} from 'effect'

import {Bow} from './bow.ts'
import {loadOf} from './fight-finger.ts'
import {Phase} from './finger.ts'
import type {Finger} from './finger.ts'
import {zonesOf} from './glass.ts'
import type {Said} from './glass.ts'
import {FAR, nudge, placeLabels, writeName} from './labels.ts'
import type {LabelBox} from './labels.ts'
import {Feet} from './lens.ts'
import type {Lens} from './lens.ts'
import {drawn} from './strokes.ts'
import type {Dot, Strokes} from './strokes.ts'
import {heroOf, shiftOf} from './subject.ts'
import type {Standing} from './subject.ts'
import type {Touch} from './touch.ts'

// What a fighter has to know, as few strokes of a pen: his life, the enemy's, his friends', whom he is locked to, and a
// mark above each thumb.
import {dyesOf} from '#figure/dyes.ts'
import {Ink, WEIGHT} from '#menu/ink.ts'
import {CORNER} from '#menu/plans.ts'
import {hand} from '#menu/settings.ts'
import type {Fighter} from '#rules/fighter.ts'
import {clamp, ease, forRange, larger, lerp, smaller} from '#rules/math.ts'
import type {Spot} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'
import {FRIENDS, Word} from '#rules/wire.ts'

// Milliseconds a life is drawn on in.
const DRAW = 100
// Milliseconds what was lost stays before it shrinks, longer than from one cut to the next, and shrinks.
const HOLD = 560
const SHRINK = 260
// Milliseconds after which a flick's mark is gone.
const GONE = 200
// Points a flick's mark keeps from the edge.
const AWAY = 27
// Two strokes that lean to one another and never meet; the second is a little shorter and lower.
const WINGS = [
	{ax: -19, ay: 10.5, bx: -5, by: -11.5, half: WEIGHT.rule, late: 0, lean: -1, seed: 3},
	{ax: 4.6, ay: -9.5, bx: 17.5, by: 7.5, half: WEIGHT.rule - 0.3, late: 18, lean: 1, seed: 8}
] as const

// Metres the life stroke sits above the top of the head.
const ABOVE = 0.14
const UP = new Vec(0, 1, 0)

export type Sheet = {
	readonly at: number
	// The chest of whom he is locked to.
	readonly held: Option.Option<Spot>
	readonly lens: Lens
	readonly living: readonly {
		readonly down: boolean
		// His cloak's, the second a stroke across it; an enemy's are dark, for bright red is a blow to get out of.
		readonly dyes: {readonly main: number; readonly trim: number}
		readonly head: Spot
		// 0 to 1.
		readonly left: number
		readonly name: string
		readonly nth: number
		readonly place: Spot
	}[]
	// Keys or a controller: nothing for thumbs.
	readonly quiet: boolean
	// Reduced motion: strokes are simply there.
	readonly still: boolean
}

type Living = Sheet['living'][number]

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

// Where the thumbs rest until they have been on the glass.
function restsOf(lens: Lens) {
	const zones = zonesOf(lens, {leftHand: hand.left})
	return {
		fight: {
			x: clamp((zones.fight.x0 + zones.fight.x1) / 2, lens.left + 24, lens.wide - lens.right - 24),
			y: clamp((zones.fight.y0 + zones.fight.y1) / 2 - 62, lens.top + 60, lens.high - lens.low - 24)
		},
		walk: {
			x: clamp((zones.walk.x0 + zones.walk.x1) / 2, lens.left + 24, lens.wide - lens.right - 24),
			y: clamp((zones.walk.y0 + zones.walk.y1) / 2 - 62, lens.top + 60, lens.high - lens.low - 24)
		}
	}
}

// Keep each stroke attached to its head.
function over(one: Living, lens: Lens) {
	const head = lens.project(one.head)
	// At point-blank range a tall foe's head can pass behind the eye.
	// Keep the stroke above the visible body instead of mirroring it.
	const spot = head.far >= 0.3 ? head : {...lens.project(one.place), y: lens.top}
	return {
		far: spot.far,
		k: clamp(5.5 / larger(spot.far, 1), one.nth > FRIENDS ? 0.85 : 0.62, 1.15),
		x: spot.x,
		y: spot.y
	}
}

function lifeBar(one: Living, lens: Lens) {
	if (one.nth === 0) {
		return Option.some({
			at: {x: lens.left + 18, y: larger(lens.corner + 20, 20)},
			half: WEIGHT.wash / 2,
			long: lens.life
		})
	}
	const enemy = one.nth > FRIENDS
	// Enemies have already passed the chest/frustum and occlusion tests. Their
	// heads can be above the frame when the camera closes in or a blow lifts them.
	if (!enemy && !lens.holds(one.head)) return Option.none()
	const spot = over(one, lens)
	const long = (enemy ? 88 : 50) * spot.k
	const half = larger(2.6, (enemy ? 4.8 : 3.5) * spot.k)
	return Option.some({at: {x: spot.x - long / 2, y: spot.y - 6}, half, long})
}

// Where the chest of whom he is locked to is, behind a rock too: there he has to know it most.
export function heldOf(standing: readonly Standing[], lock: number) {
	return pipe(
		standing,
		Array.findFirst(one => one.nth === Number.increment(lock) && one.nth > 0 && !one.body.dead),
		Option.map(one => shiftOf(one).add(one.body.rig.chest.at))
	)
}

// His own life, whom he is locked to, and his friends'.
export function livesOf(standing: readonly Standing[], lock: number) {
	const foe = Number.increment(lock)
	return {
		living: pipe(
			standing,
			Array.filter(
				one =>
					one.nth <= FRIENDS ||
					(!one.body.dead &&
						!one.body.carved &&
						(one.nth === foe || one.body.sees || one.body.hook.towed || one.body.open || one.left < 1))
			),
			Array.sortWith(Struct.get('nth'), Number.Order),
			Array.map(one => ({
				down: one.down,
				dyes: Option.getOrElse(dyesOf(one.colour), () => ({main: Ink.Blood, trim: Ink.Blood})),
				head: shiftOf(one)
					.add(one.body.rig.head.at)
					.add(UP, one.body.rig.build.head1.y + one.body.rig.build.radii.head + ABOVE),
				left: one.left,
				name: one.nth > 0 && one.nth <= FRIENDS ? one.name : '',
				nth: one.nth,
				place: one.at
			}))
		)
	}
}

export class Marks {
	private readonly bow = new Bow()
	private readonly bars = Array.empty<LabelBox>()
	private readonly strokes: Strokes
	private readonly touch: Touch
	// Since when the hint at the start waits; none once the view was turned.
	private hint = Option.some(Infinity)
	private flicks: readonly Flick[] = []
	private flicked = 0
	private readonly lives = MutableHashMap.empty<number, Life>()
	// The mark of the thumb that flicks, and where the thumbs rested last.
	private fight: Dot = {x: 0, y: 0}
	private high = 0
	private leftHand = false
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
		// Reserve the FPS paper and menu button before placing any overhead ink.
		const right = scene.lens.wide - scene.lens.right
		this.bars.length = 0
		this.bars[0] = {x0: right - CORNER, x1: right, y0: 0, y1: scene.lens.top + 52}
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

	takeRefused() {
		const refused = this.bow.refused
		this.bow.refused = false
		return refused
	}

	// A flick that is refused leaves no mark of a dash.
	see(me: Fighter, at: number) {
		if (this.bow.see(me, at)) this.flicks = Array.filter(this.flicks, flick => flick.ink !== Ink.Red)
	}

	dash(me: Fighter, scene: Sheet) {
		Option.map(heroOf(scene.living), one => {
			this.bow.draw(this.strokes, me, {...this.bowAt(one, scene), ink: one.dyes.main}, scene)
		})
	}

	private bowAt(one: Living, scene: Sheet) {
		if (!scene.quiet) return {at: {x: this.fight.x, y: this.fight.y + 12}, long: 48}
		const feet = scene.lens.project(one.place)
		const metre = scene.lens.metre(larger(feet.far, 1))
		return {
			at: {x: feet.x, y: smaller(feet.y + metre * 0.12, scene.lens.high - scene.lens.low - 24)},
			long: clamp(metre * 0.7, 48, 84)
		}
	}

	// The body is already back on deck. Leave the middle of the splash clear.
	foam(hero: Fighter, lens: Lens, eye: Vec) {
		const u = (hero.time - hero.ground.splash) / 0.54
		if (!Number.between(u, {maximum: 1, minimum: 0})) return
		// Foam is on the water, not the glass. Hide it behind a quay, a bank or a deck.
		const along = new Vec()
		for (const step of Array.range(0, 23)) {
			along.between(hero.ground.foam, eye, step / 24)
			if (hero.land.floor(along.x, along.z, eye.y) > along.y) return
		}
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
				from: {x: spot.x + d * 0.76, y},
				half: 2.4,
				ink: i % 4 === 0 ? Ink.Teal : Ink.Bone,
				rim: 0.6,
				seed: i,
				tear: 1,
				to: {x: spot.x + d * 1.28, y: y - up * 0.68}
			})
			if (i % 3 === 0) {
				this.strokes.add({
					alpha: 1 - u,
					by: {x: spot.x + d * 1.42, y: y - up * 0.86},
					from: {x: spot.x + d * 1.38, y: y - up * 0.81},
					half: 2,
					ink: Ink.Bone,
					rim: 0.5,
					seed: i,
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
		Option.map(lifeBar(one, scene.lens), bar => {
			const left = life.tell(one.left, scene)
			const on = scene.still ? 1 : drawn(clamp((scene.at - life.since) / DRAW))
			// A living fighter always has room for colour before the end tick.
			const cut = left > 0 ? larger(4 / bar.long, smaller(on, left)) : 0
			const pad = Number.increment(bar.half * 1.6)
			const span = bar.long / 2 + bar.half
			const cx =
				one.nth === 0
					? bar.at.x + bar.long / 2
					: clamp(bar.at.x + bar.long / 2, scene.lens.left + span, scene.lens.wide - scene.lens.right - span)
			const size = {h: pad * 2, w: span * 2}
			const bottom = scene.lens.high - scene.lens.low
			const top = clamp(bar.at.y - pad, scene.lens.top, bottom - size.h)
			// A crowd stacks into the space above the fight, not down over
			// faces and the grapple prompt. Fall back only at the top edge.
			const above = nudge({...size, x: cx, y: top}, this.bars, {up: true})
			const row = above >= scene.lens.top ? above : nudge({...size, x: cx, y: top}, this.bars, {up: false})
			const y = one.nth === 0 ? bar.at.y : pad + row
			this.bars[this.bars.length] = {x0: cx - span, x1: cx + span, y0: y - pad, y1: y + pad}
			this.strokes.life(
				{x: cx - bar.long / 2, y},
				{
					...one.dyes,
					half: bar.half,
					left: cut,
					long: bar.long,
					lost: smaller(on, life.lost(scene)),
					seed: one.nth * 3.7 + 2
				}
			)
		})
	}

	// Drawn last so dense friend names can never starve other marks.
	labels(scene: Sheet) {
		this.strokes.lettering = this.strokes.count
		const placed = placeLabels(
			Array.filterMap(scene.living, one => {
				if (one.nth <= 0 || one.nth > FRIENDS || String.isEmpty(one.name) || !scene.lens.holds(one.head)) {
					return Result.failVoid
				}
				const spot = over(one, scene.lens)
				return spot.far <= FAR
					? Result.succeed({down: one.down, far: spot.far, name: one.name, one, x: spot.x, y: spot.y})
					: Result.failVoid
			}),
			this.bars,
			scene.lens
		)
		for (const entry of placed) {
			const name = {dye: entry.item.one.dyes.main, nth: entry.item.one.nth, text: entry.item.one.name}
			writeName(this.strokes, name, entry, entry.metrics)
		}
	}

	private thumbs(scene: Sheet) {
		const feet = new Feet(
			scene.lens,
			pipe(
				scene.living,
				Array.filter(one => one.nth === 0 || one.nth > FRIENDS),
				Array.map(Struct.get('place'))
			)
		)
		if (this.wide !== scene.lens.wide || this.high !== scene.lens.high || this.leftHand !== hand.left) {
			this.wide = scene.lens.wide
			this.high = scene.lens.high
			this.leftHand = hand.left
			this.rest = restsOf(scene.lens)
		}
		this.arc(scene)
		const on = Array.filter(this.touch.fingers, finger => finger.phase !== Phase.Ignored && !finger.still)
		for (const finger of on) this.thumb(finger, scene, feet)
		const walks = Array.some(on, finger => finger.phase === Phase.Stick)
		const fights = Array.some(on, finger => finger.phase !== Phase.Stick)
		if (!walks) this.idle(this.rest.walk, feet)
		if (!fights) this.idle(this.rest.fight, feet)
		if (this.bow.loose) this.fight = {x: feet.clear(this.rest.fight, 26), y: this.rest.fight.y}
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
			const rest = restsOf(scene.lens).fight
			const long = smaller(150, scene.lens.wide * 0.34)
			const x = clamp(rest.x, scene.lens.left + 16 + long / 2, scene.lens.wide - scene.lens.right - 16 - long / 2)
			const y = rest.y - 24
			this.strokes.add({
				alpha: 0.6,
				by: {x: x - long * 0.06, y: y - long * 0.56},
				end: scene.still ? 1 : ease(share * 1.7),
				from: {x: x - long / 2, y: y + 4},
				half: 1.9,
				ink: Ink.Bone,
				rim: WEIGHT.hair,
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
		const go = scene.still ? 0 : 20 * drawn(gone / GONE)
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
				by: turned(at, flick.way, {x: (wing.ax + wing.bx) / 2 + wing.lean * 1.6, y: (wing.ay + wing.by) / 2 - 1.4}),
				end: scene.still ? 1 : drawn(clamp((gone + 9 - wing.late) / 82)),
				from: turned(at, flick.way, {x: wing.ax, y: wing.ay}),
				half: wing.half,
				ink: flick.ink,
				rim: WEIGHT.hair,
				seed: flick.seed + wing.seed,
				start: scene.still ? 0 : ease((gone - 118 - wing.late * 0.7) / 62),
				tear: 3,
				to: turned(at, flick.way, {x: wing.bx, y: wing.by})
			})
		}
	}
}
