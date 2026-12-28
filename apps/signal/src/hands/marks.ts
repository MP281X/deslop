import {Array, HashSet, MutableHashMap, Number, Option, Result, String, Struct, pipe} from 'effect'

import {loadOf} from './fight-finger.ts'
import {Phase} from './finger.ts'
import type {Finger} from './finger.ts'
import type {Said} from './glass.ts'
import {Feet} from './lens.ts'
import type {Lens, Spot} from './lens.ts'
import {Ink} from './strokes.ts'
import type {Dot, Strokes} from './strokes.ts'
import {shiftOf} from './subject.ts'
import type {Standing} from './subject.ts'
import type {Touch} from './touch.ts'

// What a fighter has to know, as few strokes of a pen: his life, the enemy's, his friends', whom he is locked to, and a
// mark above each thumb.
import {dyesOf} from '#figure/dyes.ts'
import {GLYPHS, glyphStep} from '#menu/glyphs.ts'
import {hand} from '#menu/settings.ts'
import {PAUSE} from '#rules/fighter.ts'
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
// Milliseconds the bow of a dash stays once it is whole.
const WHOLE = 220
// Seconds a dash asked for too early shakes it.
const SHAKES = 0.18
// Points a flick's mark keeps from the edge.
const AWAY = 27
// Metres past which a friend's name is no longer drawn.
const FAR = 25
// Padding around a placed name box so crowded labels never touch.
const LABEL_PAD_X = 6
const LABEL_PAD_Y = 5
// Two strokes that lean to one another and never meet; the second is a little shorter and lower.
const WINGS = [
	{ax: -19, ay: 10.5, bx: -5, by: -11.5, half: 2.2, late: 0, lean: -1, seed: 3},
	{ax: 4.6, ay: -9.5, bx: 17.5, by: 7.5, half: 1.9, late: 18, lean: 1, seed: 8}
] as const

// How far the life stroke sits above the head.
const ABOVE = new Vec(0, 0.5, 0)

export type Sheet = {
	readonly at: number
	// The chest of whom he is locked to.
	readonly held: Option.Option<Spot>
	readonly lens: Lens
	readonly living: readonly {
		readonly down: boolean
		// His cloak's, the second a stroke across it; an enemy's are red.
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

export type LabelBox = {readonly x0: number; readonly x1: number; readonly y0: number; readonly y1: number}

export type LabelRequest = {
	readonly down: boolean
	readonly far: number
	readonly name: string
	readonly x: number
	readonly y: number
}

function overlaps(a: LabelBox, b: LabelBox) {
	return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0
}

// Keep dark cloak dyes (petrol, violet) readable on dark walls and night while staying in the same colour.
function nameInk(dye: number) {
	if (dye <= 3) return dye
	const r = Math.floor(dye / 65_536) % 256
	const g = Math.floor(dye / 256) % 256
	const b = dye % 256
	const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255
	if (lum >= 0.52) return dye
	const lift = clamp((0.52 - lum) / 0.52, 0, 0.42)
	const nr = Number.round(lerp(r, 246, lift), 0)
	const ng = Number.round(lerp(g, 237, lift), 0)
	const nb = Number.round(lerp(b, 224, lift), 0)
	return nr * 65_536 + ng * 256 + nb
}

export function nameMetrics(far: number, options: {readonly down: boolean}) {
	const near = clamp((FAR - far) / (FAR - 3))
	const fade = clamp((FAR - far) / 4)
	return {
		alpha: (options.down ? 0.96 : 0.85) * fade,
		half: options.down ? lerp(1.4, 1.6, near) : lerp(0.98, 1.24, near),
		rim: options.down ? 1.15 : lerp(0.9, 1.04, near),
		unit: options.down ? lerp(2.55, 2.95, near) : lerp(1.9, 2.28, near)
	}
}

function boxOf(cx: number, y: number, size: {readonly h: number; readonly w: number}) {
	return {
		x0: cx - size.w / 2 - LABEL_PAD_X,
		x1: cx + size.w / 2 + LABEL_PAD_X,
		y0: y - LABEL_PAD_Y,
		y1: y + size.h + LABEL_PAD_Y
	} satisfies LabelBox
}

function nudge(
	cx: number,
	startY: number,
	size: {readonly h: number; readonly w: number},
	occupied: readonly LabelBox[],
	options: {readonly up: boolean}
) {
	const pos = {y: startY}
	forRange(0, 16, () => {
		const cur = boxOf(cx, pos.y, size)
		const hits = Array.filter(occupied, box => overlaps(cur, box))
		if (Array.isReadonlyArrayEmpty(hits)) return
		pos.y = options.up
			? Array.reduce(hits, Infinity, (low, box) => smaller(low, box.y0)) - size.h - (LABEL_PAD_Y + 0.5)
			: Array.reduce(hits, -Infinity, (high, box) => larger(high, box.y1)) + (LABEL_PAD_Y + 0.5)
	})
	return pos.y
}

// Place friend names nearest-first so crowded names stack cleanly and never cover each other or life strokes.
export function placeLabels<T extends LabelRequest>(
	items: readonly T[],
	bars: readonly LabelBox[],
	bounds: {
		readonly high: number
		readonly left: number
		readonly right: number
		readonly top: number
		readonly wide: number
	}
) {
	const occupied = Array.copy(bars)
	return pipe(
		items,
		// Coarse 2 m buckets preserve stable seat order for neighbours so close friends never swap rows on jitter.
		Array.sortWith(item => Math.floor(item.far / 2), Number.Order),
		Array.map(item => {
			const metrics = nameMetrics(item.far, {down: item.down})
			const width = pipe(
				item.name,
				String.split(''),
				Array.map(ch => glyphStep(ch, metrics.unit)),
				Number.sumAll,
				sum => larger(0, sum - 1.43 * metrics.unit)
			)
			const height = 6 * metrics.unit
			const minX = bounds.left + width / 2 + LABEL_PAD_X
			const maxX = larger(minX, bounds.wide - bounds.right - width / 2 - LABEL_PAD_X)
			const cx = clamp(item.x, minX, maxX)
			const size = {h: height, w: width}
			const minY = bounds.top + 6
			const upY = nudge(cx, item.y - (item.down ? 18 : 15) - height, size, occupied, {up: true})
			const chosenY =
				upY >= minY
					? upY
					: smaller(
							nudge(cx, larger(item.y + 8, minY), size, occupied, {up: false}),
							larger(minY, bounds.high - height - 6)
						)
			const box = boxOf(cx, chosenY, size)
			occupied[occupied.length] = box
			return {box, item, metrics, x: cx - width / 2, y: chosenY}
		})
	)
}

// Keep each stroke attached to its head.
function over(one: Living, lens: Lens) {
	const spot = lens.project(one.head)
	return {
		far: spot.far,
		k: clamp(5.5 / larger(spot.far, 1), one.nth > FRIENDS ? 0.85 : 0.62, 1.15),
		x: spot.x,
		y: spot.y
	}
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
			Array.map(one => ({
				down: one.down,
				dyes: Option.getOrElse(dyesOf(one.colour), () => ({main: Ink.Red, trim: Ink.Red})),
				head: shiftOf(one).add(one.body.rig.head.at).add(ABOVE),
				left: one.left,
				name: one.nth > 0 && one.nth <= FRIENDS ? one.name : '',
				nth: one.nth,
				place: one.at
			}))
		)
	}
}

function bowLine(at: Dot, long: number) {
	return {
		by: {x: at.x, y: at.y + long * 0.3},
		from: {x: at.x - long / 2, y: at.y},
		rim: 1.2,
		seed: 6,
		to: {x: at.x + long / 2, y: at.y}
	}
}

// A dash comes back as a bow in his colour, drawn from one end to the other: under the mark of the thumb that flicks, or at
// his feet. Asked for too early, it shakes and goes pale; whole again, it springs open, even as the next dash begins.
class Bow {
	// Its place is free to follow the thumb: not while it is drawn.
	loose = true
	// He asked too early since this was last read.
	refused = false
	private denied = -Infinity
	private left = 0
	private whole = -Infinity

	see(me: Fighter, at: number) {
		const begins = me.pause > this.left
		if (this.left > 0 && (begins || me.pause === 0) && !me.dead) this.whole = at
		this.left = me.pause
		this.loose = begins || me.pause === 0
		const again = me.denied !== this.denied && me.time - me.denied < SHAKES
		this.denied = me.denied
		if (again) this.refused = true
		return again
	}

	draw(
		strokes: Strokes,
		me: Fighter,
		look: {readonly at: Dot; readonly ink: number; readonly long: number},
		scene: Sheet
	) {
		if (me.dead) return
		const gone = (scene.at - this.whole) / WHOLE
		if (gone < 1) {
			const wide = look.long * (scene.still ? 1 : 1 + 0.5 * out(gone))
			strokes.add({
				...bowLine(look.at, wide),
				alpha: 1 - gone ** 2,
				end: 1,
				half: 3.4,
				ink: look.ink,
				start: 0,
				tear: 1.6
			})
		}
		if (this.left === 0) return
		const share = 1 - this.left / PAUSE
		const shakes = clamp(1 - (me.time - me.denied) / SHAKES)
		const aside = scene.still ? 0 : 9 * shakes * Math.sin(shakes * 16)
		const line = bowLine({x: look.at.x + aside, y: look.at.y}, look.long)
		strokes.add({...line, alpha: 0.75, end: 1, half: 1.3 + 2 * shakes, ink: Ink.Bone, start: share, tear: 1})
		const ink = shakes > 0.4 ? Ink.Bone : look.ink
		strokes.add({...line, alpha: 1, end: share, half: 3.2 + 1.4 * shakes, ink, start: 0, tear: 1.6})
	}
}

export class Marks {
	private readonly bow = new Bow()
	private readonly strokes: Strokes
	private readonly touch: Touch
	// Since when the hint at the start waits; none once the view was turned.
	private hint = Option.some(Infinity)
	private flicks: readonly Flick[] = []
	private flicked = 0
	private readonly lives = MutableHashMap.empty<number, Life>()
	// The mark of the thumb that flicks, and where the thumbs rested last.
	private fight: Dot = {x: 0, y: 0}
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
		pipe(
			scene.living,
			Array.findFirst(one => one.nth === 0),
			Option.map(one => {
				this.bow.draw(this.strokes, me, {...this.bowAt(one, scene), ink: one.dyes.main}, scene)
			})
		)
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
		if (one.nth === 0) {
			const at = {x: scene.lens.left + 18, y: larger(scene.lens.corner + 8, 20)}
			this.bar(life, {at, half: 2.8, k: 1.75, long: scene.lens.life, one}, scene)
			return
		}
		if (!scene.lens.holds(one.head)) return
		const spot = over(one, scene.lens)
		const long = (one.nth > FRIENDS ? 88 : 50) * spot.k
		const half = (one.nth > FRIENDS ? 3.4 : 1.6) * spot.k
		this.bar(life, {at: {x: spot.x - long / 2, y: spot.y - 6}, half, k: spot.k, long, one}, scene)
	}

	// Drawn last so dense friend names can never starve life bars, lock dots, thumb marks, arrows, hook signs or foam.
	labels(scene: Sheet) {
		const bars = Array.filterMap(scene.living, one => {
			if (one.nth === 0) {
				const y = larger(scene.lens.corner + 8, 20)
				return Result.succeed({
					x0: scene.lens.left + 14,
					x1: scene.lens.left + 22 + scene.lens.life,
					y0: y - 7,
					y1: y + 7
				})
			}
			if (one.nth < 0 || !scene.lens.holds(one.head)) return Result.failVoid
			const spot = over(one, scene.lens)
			const long = (one.nth > FRIENDS ? 88 : 50) * spot.k
			const pad = (one.nth > FRIENDS ? 3.4 : 1.6) * spot.k + 3
			return Result.succeed({
				x0: spot.x - long / 2 - 4,
				x1: spot.x + long / 2 + 4,
				y0: spot.y - 6 - pad,
				y1: spot.y - 6 + pad
			})
		})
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
			bars,
			scene.lens
		)
		for (const entry of placed) this.drawLabel(entry.item.one, entry.x, entry.y, entry.metrics)
	}

	private drawLabel(
		one: Living,
		startX: number,
		baseY: number,
		metrics: {readonly alpha: number; readonly half: number; readonly rim: number; readonly unit: number}
	) {
		const ink = nameInk(one.dyes.main)
		const cursor = {x: startX}
		pipe(
			one.name,
			String.split(''),
			Array.forEach((letter, nth) => {
				const glyph = GLYPHS[letter] ?? ''
				if (String.isNonEmpty(glyph)) {
					this.glyph(glyph, {
						alpha: metrics.alpha,
						half: metrics.half,
						ink,
						rim: metrics.rim,
						seed: one.nth * 19 + nth * 7,
						unit: metrics.unit,
						x: cursor.x,
						y: baseY
					})
				}
				cursor.x += glyphStep(letter, metrics.unit)
			})
		)
	}

	private glyph(
		glyph: string,
		style: {
			readonly alpha: number
			readonly half: number
			readonly ink: number
			readonly rim: number
			readonly seed: number
			readonly unit: number
			readonly x: number
			readonly y: number
		}
	) {
		for (const path of String.split(glyph, ' ')) {
			const points = path.length / 2
			forRange(0, Number.decrement(points), index => {
				const i = index * 2
				const ax = style.x + ((Option.getOrUndefined(String.codePointAt(path, i)) ?? 48) - 48) * style.unit * 0.78
				const ay =
					style.y + ((Option.getOrUndefined(String.codePointAt(path, Number.increment(i))) ?? 48) - 48) * style.unit
				const bx = style.x + ((Option.getOrUndefined(String.codePointAt(path, i + 2)) ?? 48) - 48) * style.unit * 0.78
				const by = style.y + ((Option.getOrUndefined(String.codePointAt(path, i + 3)) ?? 48) - 48) * style.unit
				const bend = ((style.seed + index * 13) % 5) - 2
				this.strokes.add({
					alpha: style.alpha,
					by: {x: (ax + bx) * 0.5 + bend * 0.1 * style.unit, y: (ay + by) * 0.5 - bend * 0.08 * style.unit},
					end: 1,
					from: {x: ax, y: ay},
					half: style.half,
					ink: style.ink,
					rim: style.rim,
					seed: style.seed + index,
					start: 0,
					tear: 0,
					to: {x: bx, y: by}
				})
			})
		}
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
			this.strokes.add({...line, end: lost, ink: Ink.Bone, seed, start: larger(0, left - 0.006), tear: 1.7 * look.k})
		}
		if (left > 0.002) {
			const end = smaller(on, larger(left, 0.03))
			this.strokes.add({...line, end, ink: look.one.dyes.main, seed, start: 0, tear: 2.2 * look.k})
			if (look.one.dyes.trim !== look.one.dyes.main && end > 0.18) {
				this.strokes.add({
					...line,
					end: smaller(0.3, end),
					ink: look.one.dyes.trim,
					rim: 0,
					seed,
					start: 0.18,
					tear: 0.35 * look.k
				})
			}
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
			const inner = scene.lens.wide - scene.lens.right
			const long = smaller(150, scene.lens.wide * 0.34)
			const from = smaller(inner - smaller(100, scene.lens.wide * 0.24), inner - 16 - long / 2)
			const x = hand.left ? scene.lens.wide - from : from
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
