// What you must know about yourself and the others, cut out of paper by hand: how many blows you can still take, and who needs you. Nothing else is ever written on the picture.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import {Sheet} from './sheet.ts'

import {FRIENDS} from '#rig/friends.ts'
import {clamp, damp} from '#rules/math.ts'
import {DOWN} from '#rules/sim.ts'
import type {Fighter, Sim} from '#rules/sim.ts'

const BONE = '#f5ecd6'
const INK = '#0e0918'
const PIECES = ['M7 5 25 3 28 26 15 34 4 22Z', 'M5 7 22 3 29 20 19 34 5 27Z', 'M4 4 26 6 27 24 13 33 6 25Z'] as const
const LEFT = 14
const TOP = 12
const FACE = 28
const ROW = 4
// Seconds of peace until they leave the picture.
const CALM = 1.6
// Eight faces in a square of 40, each cut differently: outline and eyes.
const FACES = [
	['M6 9 20 4 34 9 32 27 20 37 8 27Z', 'M12 17 18 19M28 17 22 19'],
	['M8 5 32 7 35 20 22 36 7 24Z', 'M12 15 17 15M23 17 29 16'],
	['M5 14 13 4 20 11 28 3 35 15 29 33 12 34Z', 'M12 19 17 17M28 19 23 17'],
	['M9 6 31 6 34 30 27 36 13 36 6 30Z', 'M12 18 17 18M23 18 28 18'],
	['M20 3 36 18 28 35 12 35 4 18Z', 'M13 21 18 19M27 21 22 19'],
	['M7 6 18 9 33 5 34 24 25 36 10 32Z', 'M13 17 17 20M27 16 23 19'],
	['M10 4 30 4 36 16 20 37 4 16Z', 'M13 14 18 17M27 14 22 17'],
	['M5 8 20 12 35 8 31 32 20 36 9 32Z', 'M12 20 18 20M22 20 28 20']
] as const
const COLOURS = Array.map(
	FRIENDS,
	friend =>
		`rgb(${pipe(
			friend.colour,
			Array.map(part => `${Number.round(part * 255, 0)}`),
			Array.join(' ')
		)})`
)
const FULL = PIECES.length
type Pen = {readonly colour: string; readonly wide: number}

export class Hud extends Sheet {
	private readonly isCalm = matchMedia('(prefers-reduced-motion: reduce)').matches
	private calm = CALM
	private seen = 0
	private time = 0
	private last = ''
	private left = 0
	private top = 0
	private lies: readonly number[] = []

	// `left`, `top`: how much of its edges the phone keeps for itself.
	fit(w: number, h: number, how: {readonly d: number; readonly left: number; readonly top: number}) {
		this.size(w, h, how.d)
		this.left = how.left
		this.top = how.top
		this.last = ''
	}

	draw(dt: number, sim: Sim) {
		const c = Option.getOrUndefined(this.ctx)
		if (Predicate.isUndefined(c)) return
		const others = Array.filter(sim.people, p => p !== sim.me)
		const isNeeded =
			(sim.boss.alive && sim.boss.s !== 'wait' && !sim.lost) ||
			sim.me.pieces < FULL ||
			Array.some(others, p => p.s === 'down')
		this.calm = isNeeded ? 0 : this.calm + dt
		this.time += dt
		const want = this.calm < CALM ? 1 : 0
		this.seen = Math.abs(want - this.seen) < 0.01 ? want : damp(this.seen, want, 12, dt)
		this.lies = Array.map(others, (p, i) => damp(this.lies[i] ?? 0, p.s === 'down' ? 1 : 0, 14, dt))
		const key = this.keyOf(sim.me, others)
		if (key === this.last) return
		this.last = key
		c.setTransform(this.d, 0, 0, this.d, 0, 0)
		c.clearRect(0, 0, this.w, this.h)
		if (this.seen === 0) return
		c.globalAlpha = this.seen
		c.lineJoin = 'miter'
		for (const i of Array.range(0, Number.decrement(FULL))) this.piece(sim.me, i)
		if (sim.me.s === 'down') this.wait(sim.me)
		Array.forEach(others, (p, i) => {
			this.face(p, i)
		})
		c.globalAlpha = 1
	}

	private keyOf(me: Fighter, others: readonly Fighter[]) {
		const beat = me.pieces === 1 && !this.isCalm ? Math.floor(this.time * 30) : 0
		const faces = Array.map(others, (p, i) =>
			Array.join(
				[
					`${p.id}`,
					`${p.pieces}`,
					`${Number.round((this.lies[i] ?? 0) * 20, 0)}`,
					`${p.s === 'down' ? Math.floor(p.t * 20) : 0}`
				],
				'.'
			)
		)
		return Array.join(
			[
				`${Number.round(this.seen * 20, 0)}`,
				`${me.pieces}`,
				`${me.bruise > 0 ? 1 : 0}`,
				`${me.s === 'down' ? Math.floor(me.t * 20) : -1}`,
				`${beat}`,
				...faces
			],
			','
		)
	}

	private line(path: Path2D, pen: Pen) {
		const c = Option.getOrUndefined(this.ctx)
		if (Predicate.isUndefined(c)) return
		c.strokeStyle = pen.colour
		c.lineWidth = pen.wide
		c.stroke(path)
	}

	private shape(path: Path2D, fill: string, pen: Pen) {
		const c = Option.getOrUndefined(this.ctx)
		if (Predicate.isUndefined(c)) return
		c.fillStyle = fill
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- CanvasRenderingContext2D.fill is the 2D canvas API, not Array.prototype.fill.
		c.fill(path)
		this.line(path, pen)
	}

	// You lie: how long a friend still has to reach you, in the red that friends have round their faces.
	private wait(me: Fighter) {
		const c = Option.getOrUndefined(this.ctx)
		if (Predicate.isUndefined(c)) return
		c.fillStyle = '#ff2a0c'
		c.fillRect(this.left + LEFT, TOP + this.top + 36, 94 * clamp(1 - me.t / DOWN), 4)
	}

	// The last one beats.
	private piece(me: Fighter, i: number) {
		const c = Option.getOrUndefined(this.ctx)
		if (Predicate.isUndefined(c)) return
		const path = PIECES[i] ?? PIECES[0]
		const isFull = i < me.pieces
		const beat = me.pieces === 1 && isFull && !this.isCalm ? 1 + 0.06 * (1 - Math.cos(this.time * 9)) : 1
		const k = (isFull ? 0.94 : 0.71) * beat
		c.save()
		c.translate(this.left + LEFT + i * 32 + 15, TOP + this.top + 17)
		c.scale(k, k)
		c.translate(-16, -18)
		this.shape(new Path2D(path), isFull ? BONE : INK, {colour: isFull ? INK : BONE, wide: isFull ? 3.4 : 1.6})
		if (isFull) {
			const isHurt = me.bruise > 0 && i === Number.decrement(me.pieces)
			c.globalAlpha = this.seen * (isHurt ? 1 : 0.35)
			// The cut across a piece that is still whole.
			this.line(new Path2D('M9 26 24 9'), {colour: INK, wide: isHurt ? 4 : 2.2})
			c.globalAlpha = this.seen
		}
		c.restore()
	}

	private face(p: Fighter, i: number) {
		const c = Option.getOrUndefined(this.ctx)
		if (Predicate.isUndefined(c)) return
		const face = FACES[p.id % FACES.length] ?? FACES[0]
		const lies = this.lies[i] ?? 0
		c.save()
		c.translate(
			this.left + LEFT + (i % ROW) * (FACE + 5) + FACE / 2,
			TOP + this.top + 42 + Math.floor(i / ROW) * (FACE + 5) + FACE / 2
		)
		c.scale(FACE / 46, FACE / 46)
		if (p.s === 'down') {
			c.beginPath()
			c.arc(0, 0, 23, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(1 - p.t / DOWN))
			// Red, for who needs you.
			c.strokeStyle = '#ff2a0c'
			c.lineWidth = 4.5
			c.stroke()
		}
		c.rotate(lies * 1.68)
		c.scale(1 - lies * 0.14, 1 - lies * 0.14)
		c.translate(-20, -20)
		this.shape(new Path2D(face[0]), COLOURS[p.id % COLOURS.length] ?? BONE, {colour: INK, wide: 4})
		this.line(new Path2D(face[1]), {colour: INK, wide: 4.4})
		// Nearly done for: a crack across the face.
		if (p.pieces < 2) this.line(new Path2D('M22 2 18 14 24 20 17 38'), {colour: INK, wide: 3})
		c.restore()
	}
}
