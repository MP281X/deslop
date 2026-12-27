// The brush marks under the thumbs: ink with a bone edge. The one on the right says what it does: a tap hits, up jumps, the sides dodge.
import {Array, Function, MutableHashMap, Number, Option, Predicate, Struct, pipe} from 'effect'

import type {Finger} from './finger.ts'
import type {Point, Shapes} from './shapes.ts'
import {INK, PALE, RED, Sheet} from './sheet.ts'
import type {Thumbs, Gesture, Way} from './thumbs.ts'

import type {Sign} from '#rules/body.ts'
import {clamp, soft} from '#rules/math.ts'

const CALM = 0.8
const UPWARD: readonly Way[] = ['up', 'upleft', 'upright']
const LEFTWARD: readonly Way[] = ['down', 'downleft', 'left', 'upleft']
const RIGHTWARD: readonly Way[] = ['down', 'downright', 'right', 'upright']

type Stroke = {readonly far: number; readonly from: Point; readonly to: Point}

// A sheet while a finger draws on it, and for a moment after.
type Live = {readonly sheet: Sheet; readonly stroke: Option.Option<Stroke>; readonly until: number}

type Lit = {readonly at: number; readonly finger: number; readonly isHeavy: boolean; readonly way: Option.Option<Way>}

type Warning = {readonly at: number; readonly isLesson: boolean; readonly sign: Sign}

const freeOf = Array.differenceWith<Sheet>((one, two) => one === two)

function inkFor(way: Option.Option<Way>, ways: readonly Way[]) {
	return Option.exists(way, one => Array.contains(ways, one)) ? RED : INK
}

export class Marks {
	readonly box = document.createElement('div')
	private readonly cue: Sheet
	private cueSize = 0
	private readonly live = MutableHashMap.empty<string, Live>()
	private lit: Lit = {at: -Infinity, finger: 0, isHeavy: false, way: Option.none()}
	private readonly mark: Sheet
	private readonly pool: readonly Sheet[]
	private readonly shapes: Shapes
	private readonly stick: Sheet
	private readonly still = matchMedia('(prefers-reduced-motion: reduce)')
	private readonly thumbs: Thumbs
	private warning = Option.none<Warning>()
	private wasDown = false
	canStrike = false

	constructor(host: HTMLElement, thumbs: Thumbs, shapes: Shapes) {
		this.thumbs = thumbs
		this.shapes = shapes
		this.box.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;contain:strict'
		host.append(this.box)
		this.stick = new Sheet(this.box)
		this.mark = new Sheet(this.box)
		this.cue = new Sheet(this.box)
		this.pool = Array.makeBy(3, () => new Sheet(this.box))
	}

	size(density: number) {
		this.stick.size(density, 84)
		this.mark.size(density, this.thumbs.mark.r + 38)
		this.cue.size(density, 130)
		MutableHashMap.clear(this.live)
		// The sheets get their memory and the brush its first forms before a fingertip lands.
		this.stick.draw('warm', () => {
			this.stick.cut([
				{fill: INK, path: this.shapes.fixed('ring', {wide: 50, x: 0, y: 0})},
				{fill: INK, path: this.shapes.trail([0, 0], [17, -47], {weight: 15})}
			])
		})
		for (const sheet of this.pool) {
			sheet.size(density, 160)
			sheet.draw('warm', () => {
				sheet.cut([
					{fill: INK, path: this.shapes.trail([0, 0], [72, 8], {weight: 30})},
					{fill: INK, path: this.shapes.path('splash', {wide: 25, x: 0, y: 0})}
				])
			})
			sheet.draw('empty', () => {
				sheet.cut([])
			})
		}
	}

	said(gesture: Gesture, now: number) {
		if (gesture.word === 'release') return
		this.lit = {
			at: now,
			finger: gesture.finger.id,
			isHeavy: gesture.word === 'heavy' || gesture.word === 'charge',
			way: gesture.way
		}
	}

	// The enemy lifts its blade: the mark that answers it lights and grows. White: up. Red: the sides. In a lesson a thumb shows how.
	warn(sign: Option.Option<Sign>, now: number, lesson: {readonly isLesson: boolean}) {
		this.warning = Option.map(sign, one => ({
			at: pipe(
				this.warning,
				Option.filter(warning => warning.sign === one),
				Option.match({onNone: () => now, onSome: warning => warning.at})
			),
			isLesson: lesson.isLesson,
			sign: one
		}))
	}

	draw(now: number, how: {readonly isAir: boolean}) {
		this.drawMark(now, how)
		this.drawCue(now)
		this.drawStick()
		this.drawStrokes(now)
	}

	private get fingers() {
		return Array.fromIterable(MutableHashMap.values(this.thumbs.fingers))
	}

	private drawMark(now: number, how: {readonly isAir: boolean}) {
		const mark: Thumbs['mark'] = this.thumbs.mark
		const r: number = mark.r
		const isDown = Array.some(this.fingers, finger => finger.isOnMark)
		// What was heard stays red for a moment.
		const isLit = now - this.lit.at < 240
		const way = Option.filter(this.lit.way, () => isLit)
		const isHeld = this.lit.isHeavy && MutableHashMap.has(this.thumbs.fingers, this.lit.finger)
		const isHeavy = this.lit.isHeavy && (isHeld || isLit)
		const sign = Option.map(this.warning, warning => warning.sign)
		const isWarned = Option.isSome(sign)
		// Loaded: it jumps out past the thumb at once and stays there.
		const jump = this.still.matches ? 0 : 0.08 * (1 - soft(now - this.lit.at, 0, 160))
		const pressed = isDown ? 0.93 : 1
		const size = Number.round(r * (isHeld ? 1.1 + jump : pressed), 0)
		const isActive = isDown || isLit
		const strength = isActive ? 1 : CALM
		const wait = isWarned ? 70 : 220
		this.mark.put(mark.x, mark.y)
		this.mark.show(isWarned && !isLit && !isHeld ? 0.5 : strength, isActive ? 0 : wait)
		const named = Option.getOrElse(sign, Function.constant(''))
		const said = Option.getOrElse(way, Function.constant(''))
		this.mark.draw(`${isDown},${said},${isHeavy},${size},${how.isAir},${r},${named},${this.canStrike}`, () => {
			if (this.canStrike && !isHeavy) {
				this.mark.cut([
					{fill: INK, path: this.shapes.fixed('ring', {turn: 0.5, wide: size, x: 0, y: 0})},
					{fill: isDown ? RED : '#ffbe58', path: this.shapes.fixed('hit', {wide: r * 0.9, x: 0, y: 0})}
				])
				return
			}
			const ring = isHeavy ? RED : INK
			this.mark.cut([
				{fill: ring, path: this.shapes.fixed('ring', {turn: 0.5, wide: size, x: 0, y: 0})},
				{fill: ring, path: this.shapes.fixed('ring', {turn: 2.6, wide: size, x: 0, y: 0})},
				{fill: isDown ? RED : INK, path: this.shapes.fixed('hit', {wide: r * 0.5, x: 0, y: 3})},
				...(how.isAir || Option.contains(sign, 'white')
					? []
					: [{fill: inkFor(way, UPWARD), path: this.shapes.fixed('jump', {wide: 15, x: 0, y: -r})}]),
				...(Option.contains(sign, 'red')
					? []
					: [
							{fill: inkFor(way, LEFTWARD), path: this.shapes.fixed('dodge', {wide: 15, x: -r, y: 0})},
							{fill: inkFor(way, RIGHTWARD), path: this.shapes.fixed('dodge', {turn: Math.PI, wide: 15, x: r, y: 0})}
						])
			])
		})
	}

	private drawCue(now: number) {
		const warning = Option.getOrUndefined(this.warning)
		if (Predicate.isUndefined(warning)) {
			this.cue.show(0, 140)
			return
		}
		const mark: Thumbs['mark'] = this.thumbs.mark
		const by = mark.r / 62
		const age = now - warning.at
		const isWhite = warning.sign === 'white'
		const isSaid =
			this.lit.at > warning.at && Option.exists(this.lit.way, way => Array.contains(UPWARD, way) === isWhite)
		// Big at once, then a little more with every picture; it holds still once the flick was heard.
		if (!isSaid) {
			const grown = 15 + (isWhite ? 11 : 8) * soft(age, 0, 90) + (isWhite ? 8 : 4) * clamp(age / 540)
			this.cueSize = this.still.matches ? 25 : Number.round(grown, 0)
		}
		const size = this.cueSize * by
		const part = (age % 800) / 800
		const isShown = warning.isLesson && !isSaid && !this.still.matches
		this.cue.put(mark.x, mark.y)
		this.cue.show(1)
		this.cue.draw(`${warning.sign},${size},${isSaid},${isShown ? Number.round(part * 60, 0) : ''}`, () => {
			if (isWhite) this.drawUpward(size, {isSaid, part: Option.filter(Option.some(part), () => isShown)})
			else this.drawAside(size)
		})
	}

	private drawAside(size: number) {
		const by = this.thumbs.mark.r / 62
		const r: number = this.thumbs.mark.r
		this.cue.cut([
			{fill: RED, path: this.shapes.fixed('dodge', {wide: size, x: -r - (size - 15 * by) * 0.6, y: 0})},
			{fill: RED, path: this.shapes.fixed('dodge', {turn: Math.PI, wide: size, x: Number.min(r, 84 * by - size), y: 0})}
		])
	}

	private drawUpward(size: number, how: {readonly isSaid: boolean; readonly part: Option.Option<number>}) {
		const by = this.thumbs.mark.r / 62
		const r: number = this.thumbs.mark.r
		const top = -r - size * 0.4
		const arrow = {
			fill: how.isSaid ? RED : PALE,
			path: this.shapes.fixed('jump', {wide: size, x: 0, y: -r - (size - 15 * by) * 0.8})
		}
		this.cue.cut([
			...Option.match(how.part, {
				onNone: () => [],
				onSome: part => {
					const to = soft(part, 0.04, 0.4)
					const tip = {turn: 0.4, wide: 20, x: 4 - 7 * to, y: 16 + (top - 16) * to}
					const from = soft(part, 0.5, 0.85)
					return [
						{fill: INK, path: this.shapes.trail([4, 16], [-3, top], {from, to, weight: 24})},
						...(part < 0.5 ? [{fill: RED, path: this.shapes.path('splash', tip)}] : [])
					]
				}
			}),
			arrow
		])
	}

	private drawStick() {
		const finger = Option.getOrUndefined(Array.findFirst(this.fingers, one => one.kind === 'stick'))
		const sheet = this.stick
		if (Predicate.isUndefined(finger)) {
			if (this.wasDown) sheet.show(0)
			this.wasDown = false
			sheet.put(this.thumbs.rest.x, this.thumbs.rest.y)
			sheet.show(CALM, 220)
			sheet.draw('rest', () => {
				sheet.cut([{fill: INK, path: this.shapes.fixed('ring', {wide: 42, x: 0, y: 0})}])
			})
			return
		}
		this.wasDown = true
		// The brush points where you run and grows with how fast.
		const far: number = finger.far
		const long = Number.round(Number.min(62, far * 1.5) * 2, 0) / 2
		const turn = Number.round(Math.atan2(finger.y - finger.fromY, finger.x - finger.fromX) * 90, 0) / 90
		sheet.put(clamp(finger.fromX, 52, this.box.clientWidth - 52), clamp(finger.fromY, 52, this.box.clientHeight - 52))
		sheet.show(1)
		sheet.draw(far > 5 ? `${long} ${turn}` : 'down', () => {
			const to = [Math.cos(turn) * long, Math.sin(turn) * long] as const
			sheet.cut([
				{fill: INK, path: this.shapes.fixed('ring', {wide: 50, x: 0, y: 0})},
				...(far > 5 ? [{fill: INK, path: this.shapes.trail([0, 0], to, {weight: 15})}] : [])
			])
		})
	}

	// The sheet a stroke already draws on, or one nobody uses.
	private sheetFor(key: string) {
		const used = this.live.pipe(MutableHashMap.values, Array.fromIterable, Array.map(Struct.get('sheet')))
		return this.live.pipe(
			MutableHashMap.get(key),
			Option.map(Struct.get('sheet')),
			Option.orElse(() => Array.head(freeOf(this.pool, used)))
		)
	}

	// What the acting thumb does right now, and for a moment after it did.
	private drawStrokes(now: number) {
		for (const finger of this.fingers) {
			if (finger.kind === 'look') this.drawLook(finger, now)
			else if (finger.kind !== 'stick' && finger.kind !== 'eye') this.drawStroke(finger, now)
		}
		for (const entry of Array.fromIterable(this.live)) {
			if (entry[1].until !== now) this.drawRest(entry[0], entry[1], now)
		}
	}

	private drawLook(finger: Finger, now: number) {
		const key = `${finger.id}look`
		Option.map(this.sheetFor(key), sheet => {
			MutableHashMap.set(this.live, key, {sheet, stroke: Option.none(), until: now})
			sheet.put(finger.x, finger.y)
			sheet.show(1)
			sheet.draw(`look${Number.round(now / 33, 0)}`, () => {
				sheet.cut([{fill: INK, path: this.shapes.path('ring', {turn: now / 500, wide: 34, x: 0, y: 0})}])
			})
		})
	}

	private drawStroke(finger: Finger, now: number) {
		const far: number = finger.far
		const isStroke = far > 7 && (finger.kind === 'spent' || finger.speed > 0.12)
		if (!isStroke && (finger.round > 0 || now - finger.since > 400)) return
		const key = `${finger.id} ${finger.round} ${finger.since}`
		Option.map(this.sheetFor(key), sheet => {
			const from: Point = [finger.fromX, finger.fromY]
			MutableHashMap.set(this.live, key, {
				sheet,
				stroke: Option.some<Stroke>({far, from, to: [finger.x, finger.y]}),
				until: now
			})
			sheet.put(from[0], from[1])
			sheet.show(1)
			const by = Number.min(1, 150 / Number.max(1, far))
			const x = (finger.x - from[0]) * by
			const y = (finger.y - from[1]) * by
			sheet.draw(isStroke ? `${Number.round(x * 2, 0)} ${Number.round(y * 2, 0)}` : 'land', () => {
				sheet.cut([
					isStroke
						? {fill: INK, path: this.shapes.trail([0, 0], [x, y], {weight: 24})}
						: {fill: RED, path: this.shapes.fixed('splash', {turn: 0.4, wide: 26, x: 0, y: 0})}
				])
			})
		})
	}

	// A stroke runs out where it began, a touch spreads and pales.
	private drawRest(key: string, live: Live, now: number) {
		const gone = clamp((now - live.until) / 360)
		const sheet: Sheet = live.sheet
		const stroke = Option.getOrUndefined(live.stroke)
		if (gone >= 1 || Predicate.isUndefined(stroke)) {
			sheet.show(0)
			sheet.forget()
			MutableHashMap.remove(this.live, key)
			return
		}
		if (stroke.far <= 7) {
			sheet.draw(`s${Number.round(gone * 20, 0)}`, () => {
				const spread = {to: 1 - gone * 0.85, turn: 0.4 + gone * 0.3, wide: 30 + gone * 22, x: 0, y: 0}
				sheet.cut([{fill: RED, path: this.shapes.path('splash', spread)}])
			})
			return
		}
		const by = Number.min(1, 132 / stroke.far) * 1.2
		const to = [(stroke.to[0] - stroke.from[0]) * by, (stroke.to[1] - stroke.from[1]) * by] as const
		sheet.draw(`t${Number.round(gone * 40, 0)}`, () => {
			const how = {from: soft(gone, 0.1, 1), weight: 24 * (1 - gone * 0.5)}
			sheet.cut([{fill: INK, path: this.shapes.trail([0, 0], to, how)}])
		})
	}

	dispose() {
		this.box.remove()
	}
}
