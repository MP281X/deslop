// The hands of the player: hears them, draws their marks and shows what they can do, each lesson until it was done once.
import {Array, Function, MutableHashMap, MutableHashSet, Number, Option, Schema, pipe} from 'effect'

import {INK, Ink, RED, rise} from './ink.ts'
import type {Cap, Mark} from './ink.ts'
import {Input} from './input.ts'
import type {InputHost, Press} from './input.ts'
import type {Finger, Touch} from './touch.ts'

import {clamp, hyp2} from '#rules/math.ts'

const THUMB_WORDS: Readonly<Record<Lesson, string>> = {
	across: 'Flick fast sideways to cut',
	dodge: 'Tap to dodge',
	down: 'Flick down to strike hard',
	hit: 'Tap to hit',
	hold: 'Hold in the air for the rope',
	jump: 'Flick up to jump',
	look: 'Slide to look',
	run: 'Drag to run'
}
const KEY_WORDS: Readonly<Record<Lesson, string>> = {
	across: 'Run sideways and hit',
	dodge: 'Dodge',
	down: 'Hold to strike hard',
	hit: 'Hit',
	hold: 'Hold in the air for the rope',
	jump: 'Jump',
	look: 'Look around',
	run: 'Run'
}
const KEY_CAPS: Readonly<Record<Lesson, readonly DrawnKey[]>> = {
	across: [
		['A', -1.35, 0, 1],
		['mouse', 0, 0, 0.72],
		['D', 1.35, 0, 1]
	],
	dodge: [['shift', 0, 0, 1.25]],
	down: [['mouse', 0, 0, 0.72]],
	hit: [['mouse', 0, 0, 0.72]],
	hold: [['bar', 0, 0, 2.1]],
	jump: [['bar', 0, 0, 2.1]],
	look: [['wheel', 0, 0, 0.72]],
	run: [
		['W', 0, -1, 1],
		['A', -1, 0, 1],
		['S', 0, 0, 1],
		['D', 1, 0, 1]
	]
}
const PAD_CAPS: Readonly<Record<Lesson, readonly DrawnKey[]>> = {
	across: [
		['stick', -0.7, 0, 1],
		['X', 0.7, 0, 1]
	],
	dodge: [['B', 0, 0, 1]],
	down: [['X', 0, 0, 1]],
	hit: [['X', 0, 0, 1]],
	hold: [['A', 0, 0, 1]],
	jump: [['A', 0, 0, 1]],
	look: [['stick', 0, 0, 1]],
	run: [['stick', 0, 0, 1]]
}

export type Lesson = typeof Lesson.Type
export const Lesson = Schema.Literals(['run', 'look', 'hit', 'dodge', 'jump', 'down', 'hold', 'across'])

type Trail = {age: number; readonly f: Finger}
type DrawnKey = readonly [cap: Cap, x: number, y: number, wide: number]

function lessonOf(press: Press, side: number) {
	if (press.button === 'lock') return Option.none<Lesson>()
	if (press.isHeld) return Option.some<Lesson>(press.button === 'jump' ? 'hold' : 'down')
	if (
		Option.exists(press.stroke, way => way === 'left' || way === 'right') ||
		(press.button === 'hit' && Option.isNone(press.stroke) && Math.abs(side) > 0.7)
	) {
		return Option.some<Lesson>('across')
	}
	return Option.some<Lesson>(Option.contains(press.stroke, 'down') ? 'down' : press.button)
}

export type HandsHost = InputHost & {
	// May this lesson be shown now?
	readonly fits: (lesson: Lesson) => boolean
	readonly learned: (lessons: readonly Lesson[]) => void
}

export class Hands {
	readonly ink: Ink
	readonly input: Input
	private readonly host: HandsHost
	private readonly done = MutableHashSet.empty<Lesson>()
	private readonly turns = MutableHashMap.empty<Lesson, number>()
	private shown: Option.Option<Lesson> = Option.none()
	private shownFor = 0
	private time = 0
	private ran = 0
	private looked = 0
	private low = 0
	private side = {x: 0, y: 0}
	private trails: readonly Trail[] = []
	private seen: Option.Option<Finger> = Option.none()

	constructor(
		canvas: HTMLElement,
		ink: HTMLCanvasElement,
		options: {readonly host: HandsHost; readonly known: readonly string[]}
	) {
		this.host = options.host
		this.ink = new Ink(ink)
		this.input = new Input(canvas, {
			...options.host,
			device: device => {
				this.shownFor = 0
				options.host.device(device)
			}
		})
		for (const lesson of Array.intersection(Lesson.literals, options.known)) MutableHashSet.add(this.done, lesson)
	}

	size(w: number, h: number, options: {readonly d: number; readonly low: number}) {
		this.low = options.low
		this.ink.size(w, h, options.d)
		this.input.touch.size(w, h, options.low)
	}

	// Shows every lesson again, one after another.
	again() {
		MutableHashSet.clear(this.done)
		MutableHashMap.clear(this.turns)
		this.shown = Option.none()
		this.shownFor = 0
		this.ran = 0
		this.looked = 0
	}

	private did(lesson: Lesson) {
		if (MutableHashSet.has(this.done, lesson)) return
		MutableHashSet.add(this.done, lesson)
		if (Option.contains(this.shown, lesson)) {
			this.shown = Option.none()
			this.shownFor = -0.4
		}
		this.host.learned(Array.fromIterable(this.done))
	}

	// Once a picture; your own body first, for in the air a hand that holds means the rope.
	read(dt: number, me: {readonly ground: boolean}) {
		this.input.touch.air = !me.ground
		const frame = this.input.read(dt)
		for (const press of frame.press) {
			Option.map(lessonOf(press, frame.x), lesson => {
				this.did(lesson)
				if (press.button === 'hit') this.did('hit')
			})
		}
		if (hyp2(frame.x, frame.y) > 0.3) this.ran += dt
		this.looked += hyp2(frame.look.x, frame.look.y)
		if (this.ran > 0.5) this.did('run')
		if (this.looked > 0.25) this.did('look')
		this.side = {x: frame.x, y: frame.y}
		return frame
	}

	draw(dt: number, lock: Option.Option<{readonly size: number; readonly x: number; readonly y: number}>) {
		this.time += dt
		this.ink.begin()
		Option.map(lock, at => {
			this.ink.put('lock', at.x, at.y, at.size)
		})
		if (this.input.device === 'touch') this.drawThumbs(dt)
		this.teach(dt)
	}

	private drawThumbs(dt: number) {
		const now = performance.now()
		const mark: Touch['mark'] = this.input.touch.mark
		const age = (now - mark.hitAt) / 1000
		const isDown = Array.some(this.input.touch.list, f => f.k === 'mark')
		this.ink.put('dodge', mark.x, mark.y, mark.r * (isDown ? 0.9 : 1), {
			ink: isDown ? RED : INK,
			to: age < 0.34 ? rise(0, 0.3, age) : 1,
			turn: hyp2(this.side.x, this.side.y) > 0.3 ? Math.atan2(-this.side.y, this.side.x) - 0.35 : 0
		})
		if (age < 0.18) this.ink.put('splash', mark.x, mark.y, mark.r * (0.9 + age * 3), {ink: RED, turn: 0.4})
		if (!Array.some(this.input.touch.list, f => f.k === 'stick')) {
			this.ink.put('ring', this.input.touch.rest.x, this.input.touch.rest.y, 42)
		}
		for (const f of this.input.touch.list) this.drawFinger(f, now)
		this.drawTrails(dt)
	}

	private drawFinger(f: Finger, now: number) {
		if (f.k === 'stick') {
			const k = Number.min(1.5, 62 / Number.max(1, f.far))
			this.ink.put('ring', f.x0, f.y0, 50)
			if (f.far > 5) this.ink.trail([f.x0, f.y0], [f.x0 + (f.x - f.x0) * k, f.y0 + (f.y - f.y0) * k], 15)
		} else if (f.k === 'look') {
			this.ink.put('ring', f.x, f.y, 34, {turn: this.time * 2})
		} else if (f.k === 'rope') {
			this.ink.put('ring', f.x, f.y, 40, {turn: this.time * 3})
			this.ink.put('splash', f.x, f.y, 18)
		} else if (f.k !== 'mark') {
			if (f.far > 8) this.ink.trail([f.x0, f.y0], [f.x, f.y], 24)
			else if (!f.isAgain && now - f.t < 400) this.ink.put('splash', f.x0, f.y0, 26)
		}
	}

	// A stroke stays for a moment after the finger is gone.
	private drawTrails(dt: number) {
		const last = this.input.touch.done
		if (last !== this.seen) {
			this.seen = last
			this.trails = [
				...this.trails,
				...pipe(
					last,
					Option.filter(f => f.k === 'read'),
					Option.map(f => ({age: 0, f})),
					Option.toArray
				)
			]
		}
		for (const trail of this.trails) {
			trail.age += dt
			const k = clamp(trail.age / 0.36)
			const f: Finger = trail.f
			if (f.far < 13) {
				this.ink.put('splash', f.x0, f.y0, 34 + k * 22, {to: 1 - k * 0.85, turn: k * 0.3})
			} else {
				this.ink.trail([f.x0, f.y0], [f.x + (f.x - f.x0) * 0.2, f.y + (f.y - f.y0) * 0.2], 24 * (1 - k * 0.5), {
					from: rise(0.1, 1, k)
				})
			}
		}
		this.trails = Array.filter(this.trails, trail => trail.age < 0.36)
	}

	// The first that makes sense and was never done. After eight seconds without it another gets its turn.
	private next() {
		return pipe(
			Lesson.literals,
			Array.filter(lesson => !MutableHashSet.has(this.done, lesson) && this.canShow(lesson)),
			Array.reduce(Option.none<Lesson>(), (best, lesson) =>
				Option.exists(best, one => this.turnsOf(one) <= this.turnsOf(lesson)) ? best : Option.some(lesson)
			)
		)
	}

	private turnsOf(lesson: Lesson) {
		return pipe(this.turns, MutableHashMap.get(lesson), Option.getOrElse(Function.constant(0)))
	}

	private canShow(lesson: Lesson) {
		return (lesson !== 'hold' || this.input.touch.air) && this.host.fits(lesson)
	}

	private teach(dt: number) {
		this.shownFor += dt
		if (this.shownFor < 0) return
		if (this.shownFor >= 8) {
			Option.map(this.shown, lesson => {
				MutableHashMap.set(this.turns, lesson, Number.increment(this.turnsOf(lesson)))
			})
			this.shown = Option.none()
		}
		this.shown = pipe(
			this.shown,
			Option.filter(lesson => this.canShow(lesson) || this.shownFor < 1.9),
			Option.orElse(() => {
				this.shownFor = 0
				return this.next()
			})
		)
		Option.map(this.shown, lesson => {
			if (this.input.device === 'touch') this.showGesture(lesson)
			else this.showKeys(lesson)
		})
	}

	// The thumb that shows it.
	private tip(x: number, y: number, at: {readonly isDown: boolean}) {
		this.ink.put('splash', x, y, at.isDown ? 21 : 15, {ink: at.isDown ? RED : INK, turn: 0.4})
	}

	private showGesture(lesson: Lesson) {
		const home: Touch['home'] = this.input.touch.home
		const mark: Touch['mark'] = this.input.touch.mark
		const rest: Touch['rest'] = this.input.touch.rest
		const slow = lesson === 'look' ? 2.8 : 1.6
		const p = (this.shownFor % slow) / slow
		const to = rise(0.14, 0.4, p)
		const from = rise(0.62, 0.92, p)
		if (lesson === 'run') {
			this.ink.say(THUMB_WORDS.run, rest.x, rest.y + 64)
			this.showStroke([rest.x, rest.y], [rest.x + 5, rest.y - 78], {from, p, to})
			return
		}
		if (lesson === 'dodge') {
			this.ink.say(THUMB_WORDS.dodge, mark.x, mark.y - mark.r - 20)
			this.ink.put('splash', mark.x, mark.y, mark.r * (0.8 + p * 0.7), {ink: RED, to: 1 - from})
			return
		}
		this.ink.say(THUMB_WORDS[lesson], home.x, home.y - (lesson === 'jump' || lesson === 'down' ? 100 : 62))
		if (Array.some(this.input.touch.list, f => f.k !== 'stick')) return
		const side = Math.floor(this.shownFor / slow) % 2 === 1 ? -80 : 80
		const strokes = {across: [-side, 6, side, -8], down: [-4, -74, 8, 78], jump: [12, 74, -8, -78]} as const
		if (lesson === 'look') {
			this.showLook(home, p)
		} else if (lesson === 'hit' || lesson === 'hold') {
			this.showTouch(home, {from, isHold: lesson === 'hold', p})
		} else {
			const way = strokes[lesson]
			this.showStroke([home.x + way[0], home.y + way[1]], [home.x + way[2], home.y + way[3]], {from, p, to})
		}
	}

	private showLook(home: Touch['home'], p: number) {
		const x = home.x + Math.sin(p * Math.PI * 2) * 66
		this.ink.trail([home.x - 84, home.y], [home.x + 84, home.y], 12)
		this.ink.put('ring', x, home.y, 34, {turn: p * 6})
		this.tip(x, home.y, {isDown: true})
	}

	private showTouch(home: Touch['home'], how: {readonly from: number; readonly isHold: boolean; readonly p: number}) {
		this.ink.put('ring', home.x, home.y, how.isHold ? 48 : 26 + 34 * rise(0.1, 0.24, how.p), {
			to: how.isHold ? rise(0.08, 0.3, how.p) : 1 - how.from,
			turn: how.isHold ? this.time * 3 : 0.6
		})
		this.tip(home.x, home.y, {isDown: how.isHold || (how.p > 0.1 && how.p < 0.3)})
	}

	private showStroke(
		a: readonly [number, number],
		b: readonly [number, number],
		how: {readonly from: number; readonly p: number; readonly to: number}
	) {
		this.ink.trail(a, b, 30, {from: how.from, to: how.to})
		if (how.p < 0.5) this.tip(a[0] + (b[0] - a[0]) * how.to, a[1] + (b[1] - a[1]) * how.to, {isDown: how.p > 0.06})
	}

	// On a computer or with a controller: the same picture, and the key that does it.
	private showKeys(lesson: Lesson) {
		const isPad = this.input.device === 'pad'
		const caps = isPad ? PAD_CAPS[lesson] : KEY_CAPS[lesson]
		// Beside the hero, who stands in the middle.
		const x = this.ink.w * 0.78
		const y = this.ink.h - 44 - this.low
		const top = y - (lesson === 'run' && !isPad ? 92 : 62)
		const p = (this.shownFor % 1.4) / 1.4
		const isPressed = p > 0.06 && p < (lesson === 'hold' || lesson === 'down' ? 0.7 : 0.26)
		const mark: Mark = lesson === 'run' ? 'ring' : lesson
		this.ink.say(KEY_WORDS[lesson], x, top - 40)
		this.ink.put(
			mark,
			x,
			top,
			27,
			lesson === 'run' ? {turn: this.time * 2} : {from: rise(0.72, 1, p), to: rise(0.05, 0.4, p)}
		)
		for (const cap of caps) {
			const isTurn = lesson !== 'run' || cap === caps[Math.floor(this.shownFor * 1.4) % caps.length]
			this.ink.key(cap[0], x + cap[1] * 47, y + cap[2] * 47, cap[3], {isDown: isPressed && isTurn, isRound: isPad})
		}
	}
}
