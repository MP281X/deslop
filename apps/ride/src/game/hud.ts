// What the sky cannot say: your three health pieces, your friends' small ones, the shared chain, and hit numbers. Cut from paper by hand.
import {Array, Function, Number, Option, Predicate, Tuple, pipe} from 'effect'

import type {TouchOverlayState} from './input.ts'

import {clamp, rng} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import type {Fighter, Sim} from '#rules/sim.ts'

const GLYPHS: Readonly<Record<string, readonly (readonly number[])[]>> = {
	'0': [
		[1, 0.4, 9, 0, 9.6, 15.5, 0.4, 16],
		[3.8, 4, 6.2, 3.6, 6.4, 12.2, 3.6, 12.6]
	],
	'1': [[2, 2.6, 5, 0, 7.4, 0.2, 7, 16, 3.4, 15.6, 3.7, 5, 2.2, 5.6]],
	'2': [[0.6, 1, 8.8, 0, 9.4, 8.2, 4.4, 12.2, 9.6, 11.8, 9.2, 16, 0.4, 15.6, 0.8, 10.6, 5.8, 6.6, 5.6, 3.8, 0.8, 4.6]],
	'3': [
		[
			0.6, 0.6, 9.2, 0, 8.6, 6.6, 7.2, 7.8, 9.4, 9, 8.9, 16, 0.4, 15.4, 0.8, 11.8, 5.4, 12.2, 5.6, 9.6, 2.6, 9.2, 2.9,
			6.2, 5.4, 6, 5.6, 3.8, 0.8, 4.2
		]
	],
	'4': [[0.8, 0.4, 4.2, 0, 3.9, 7, 5.9, 6.8, 5.7, 0.6, 9.2, 0.2, 8.9, 16, 5.6, 15.6, 5.8, 10.4, 0.4, 10.8]],
	'5': [
		[0.8, 0, 9.2, 0.5, 8.9, 4.2, 4.2, 3.9, 4.3, 6, 9, 6.2, 9.4, 15.2, 0.5, 16, 0.9, 12, 5.6, 11.8, 5.5, 9.6, 0.6, 9.4]
	],
	'6': [
		[1, 0.2, 8.8, 0, 8.6, 3.8, 4.1, 4, 4, 6.2, 9.2, 6, 9.5, 15.6, 0.5, 16],
		[3.9, 9.6, 6, 9.4, 6.1, 12.4, 3.8, 12.6]
	],
	'7': [[0.4, 0.4, 9.5, 0, 9.2, 4.6, 5.9, 16, 2, 15.5, 5.2, 4.5, 0.7, 4.8]],
	'8': [
		[1, 0, 8.8, 0.4, 9, 7, 8, 8, 9.5, 9, 9.2, 16, 0.5, 15.6, 0.8, 9.2, 2, 8, 0.7, 6.8],
		[4, 3.4, 6, 3.6, 5.9, 6, 4.1, 5.9],
		[3.8, 9.8, 6.2, 9.6, 6.1, 12.7, 3.9, 12.6]
	],
	'9': [
		[9, 15.8, 1.2, 16, 1.4, 12.2, 5.9, 12, 6, 9.8, 0.8, 10, 0.5, 0.4, 9.5, 0],
		[6.1, 6.4, 4, 6.6, 3.9, 3.6, 6.2, 3.4]
	]
}

const INK = '#0b0b0b'
const BONE = '#efe9da'
const RED = '#d8210f'

type Burst = {readonly at: Vec3; readonly n: number; readonly sum: number; t: number}
type SmallHit = {readonly at: Vec3; readonly n: number; t: number}
type FellPiece = {readonly i: number; readonly k: number; t: number}

type TextOptions = {
	readonly anchor?: number
	readonly fill: string
	readonly h: number
	readonly ink: string
	readonly x: number
	readonly y: number
}

type RingOptions = {
	readonly accent: boolean
	readonly cx: number
	readonly cy: number
	readonly pressed: boolean
	readonly r: number
}

type BurstHalfParams = {
	readonly cutT: number
	readonly h: number
	readonly k: number
	readonly label: string
	readonly n: number
	readonly r: () => number
	readonly side: number
	readonly w: number
	readonly x: number
	readonly y: number
}

export class Hud {
	n = 0

	private readonly cv: HTMLCanvasElement
	private readonly ctx: Option.Option<CanvasRenderingContext2D>
	private w = 1
	private h = 1
	private d = 1
	private pop = 0
	private gone = 0
	private old = 0
	private burst: Option.Option<Burst> = Option.none()
	private small: readonly SmallHit[] = []
	private readonly was = new Int32Array([3, 3, 3, 3, 3, 3, 3, 3])
	private fell: readonly FellPiece[] = []
	private key = ''

	constructor(cv: HTMLCanvasElement) {
		this.cv = cv
		this.ctx = Option.fromNullishOr(cv.getContext('2d'))
	}

	size(w: number, h: number, d: number) {
		this.w = Number.max(1, w)
		this.h = Number.max(1, h)
		this.d = d
		this.cv.width = Number.round(this.w * d, 0)
		this.cv.height = Number.round(this.h * d, 0)
		this.key = ''
	}

	link(n: number) {
		this.n = n
		this.pop = 1
		this.gone = 0
	}

	cash(n: number, sum: number, at: Vec3) {
		this.burst = Option.some({at, n, sum, t: 0})
		this.n = 0
	}

	lose() {
		this.gone = 0.35
		this.old = this.n
		this.n = 0
	}

	hit(n: number, at: Vec3) {
		this.small = Array.takeRight([...this.small, {at, n, t: 0}], 4)
	}

	private drawGlyphPath(contours: readonly (readonly number[])[], x: number, y: number, s: number, tilt = 0) {
		const c = Option.getOrUndefined(this.ctx)
		if (Predicate.isUndefined(c)) return
		for (const line of contours) {
			const pairs = Math.floor(line.length / 2)
			for (const idx of Array.makeBy(pairs, Function.identity)) {
				const offset = idx * 2
				const lx = line[offset] ?? 0
				const ly = line[Number.increment(offset)] ?? 0
				const px = x + lx * s + (16 - ly) * tilt * s
				const py = y + ly * s
				if (idx > 0) c.lineTo(px, py)
				else c.moveTo(px, py)
			}
			c.closePath()
		}
	}

	private drawGlyphText(str: string, opts: TextOptions) {
		const c = Option.getOrUndefined(this.ctx)
		if (Predicate.isUndefined(c)) return
		const s = opts.h / 16
		const adv = 10.6 * s
		const width = str.length * adv
		const startX = opts.x - width * (opts.anchor ?? 0.5)
		c.beginPath()
		for (const i of Array.makeBy(str.length, Function.identity)) {
			const glyph = GLYPHS[str[i] ?? '0']
			if (Predicate.isNotUndefined(glyph)) {
				const yOff = Number.decrement((i * 7) % 3) * opts.h * 0.03
				this.drawGlyphPath(glyph, startX + i * adv, opts.y - opts.h / 2 + yOff, s, 0.07)
			}
		}
		c.lineJoin = 'miter'
		c.miterLimit = 3
		c.strokeStyle = opts.ink
		c.lineWidth = opts.h * 0.17
		c.stroke()
		c.fillStyle = opts.fill
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- CanvasRenderingContext2D.fill is the 2D canvas API, not Array.prototype.fill.
		c.fill('evenodd')
	}

	private drawPieceBlock(x: number, y: number, s: number, seed: number, fill: string) {
		const c = Option.getOrUndefined(this.ctx)
		if (Predicate.isUndefined(c)) return
		const r = rng(seed)
		function jitter() {
			return (r() - 0.5) * s * 0.22
		}
		c.beginPath()
		c.moveTo(x + jitter(), y + jitter())
		c.lineTo(x + s * 0.8 + jitter(), y + jitter())
		c.lineTo(x + s * 0.8 + jitter(), y + s * 1.25 + jitter())
		c.lineTo(x + jitter(), y + s * 1.25 + jitter())
		c.closePath()
		c.lineJoin = 'miter'
		c.strokeStyle = INK
		c.lineWidth = Number.max(4, s * 0.24)
		c.stroke()
		c.fillStyle = fill
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- CanvasRenderingContext2D.fill is the 2D canvas API, not Array.prototype.fill.
		c.fill()
	}

	private drawTouchRing(opts: RingOptions) {
		const c = Option.getOrUndefined(this.ctx)
		if (Predicate.isUndefined(c)) return
		const activeFill = opts.accent ? RED : BONE
		c.beginPath()
		c.arc(opts.cx, opts.cy, opts.r, 0, Math.PI * 2)
		c.fillStyle = opts.pressed ? activeFill : 'rgba(11,11,11,0.34)'
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- CanvasRenderingContext2D.fill is the 2D canvas API, not Array.prototype.fill.
		c.fill()
		c.lineWidth = 2.5
		c.strokeStyle = opts.pressed ? INK : 'rgba(239,233,218,0.68)'
		c.stroke()
	}

	private drawBurstHalf(params: BurstHalfParams) {
		const c = Option.getOrUndefined(this.ctx)
		if (Predicate.isUndefined(c)) return
		c.save()
		c.translate(params.side * params.cutT * 90, params.side * -params.cutT * 60)
		c.beginPath()
		c.moveTo(-9999, params.side > 0 ? -9999 : 9999)
		c.lineTo(9999, params.side > 0 ? -9999 : 9999)
		c.lineTo(9999, params.y - params.h * 0.22)
		c.lineTo(-9999, params.y + 9999 * 0.12 + params.h * 0.12)
		c.closePath()
		c.save()
		if (params.cutT > 0) c.clip()
		c.beginPath()
		const points = 15
		for (const i of Array.makeBy(points, Function.identity)) {
			const a = (i / points) * 6.283
			const q = (i % 2 === 1 ? 0.6 : 0.95) + params.r() * 0.24
			c.lineTo(
				params.x + Math.cos(a) * q * (params.w * 0.62 + 16) * params.k,
				params.y + Math.sin(a) * q * params.h * 0.92 * params.k
			)
		}
		c.closePath()
		c.fillStyle = INK
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- CanvasRenderingContext2D.fill is the 2D canvas API, not Array.prototype.fill.
		c.fill()
		this.drawGlyphText(params.label, {
			fill: params.n >= 5 ? RED : BONE,
			h: params.h * params.k,
			ink: INK,
			x: params.x,
			y: params.y
		})
		c.restore()
		c.restore()
	}

	private pieceSpot(i: number, k: number) {
		const tall = this.h > this.w
		const big = tall ? 24 : 32
		const sm = tall ? 10 : 13
		const m = tall ? 18 : 28
		const y = tall ? 22 : this.h - m - big * 1.25
		if (i === 0) return Tuple.make(m + k * big * 1.08, y, big)
		return Tuple.make(
			m + 3 * big * 1.08 + 18 + Number.decrement(i) * (sm * 3.2 + 14) + k * sm * 1.12,
			y + big * 1.25 - sm * 1.25,
			sm
		)
	}

	private advanceTimers(dt: number, sim: Sim) {
		this.pop = Number.max(0, this.pop - dt * 6)
		this.gone = Number.max(0, this.gone - dt)
		for (const i of Array.makeBy(sim.people.length, Function.identity)) {
			const p = sim.people[i]
			if (Predicate.isNotUndefined(p)) {
				if (p.pieces < (this.was[i] ?? 3)) this.fell = [...this.fell, {i, k: p.pieces, t: 0}]
				this.was[i] = p.pieces
			}
		}
		for (const f of this.fell) f.t += dt
		this.fell = Array.filter(this.fell, f => f.t < 0.7)
		for (const s of this.small) s.t += dt
		this.small = Array.filter(this.small, s => s.t < 0.55)
		const currentBurst = Option.getOrUndefined(this.burst)
		if (Predicate.isNotUndefined(currentBurst)) {
			currentBurst.t += dt
			if (currentBurst.t > 1.25) this.burst = Option.none()
		}
	}

	private drawPieceSlot(i: number, k: number, p: Fighter) {
		const c = Option.getOrUndefined(this.ctx)
		if (Predicate.isUndefined(c)) return
		const [x, y, s] = this.pieceSpot(i, k)
		if (k >= p.pieces) {
			c.fillStyle = INK
			c.fillRect(x + s * 0.12, y + s * 1.1, s * 0.6, s * 0.17)
			return
		}
		this.drawPieceBlock(x, y, s, Number.increment(i * 9 + k * 3), BONE)
		if (k === Number.decrement(p.pieces) && p.bruise > 0) {
			c.fillStyle = INK
			c.beginPath()
			const q = s * 1.25 * p.bruise
			c.moveTo(Number.decrement(x), y - 2)
			c.lineTo(Number.increment(x + s * 0.8), y - 2)
			c.lineTo(Number.increment(x + s * 0.8), y + q * 0.85)
			c.lineTo(x + s * 0.45, y + q * 1.12)
			c.lineTo(Number.decrement(x), y + q * 0.9)
			// oxlint-disable-next-line @deslop/lint/no-native-method-call -- CanvasRenderingContext2D.fill is the 2D canvas API, not Array.prototype.fill.
			c.fill()
		}
	}

	private drawPieces(sim: Sim) {
		const c = Option.getOrUndefined(this.ctx)
		if (Predicate.isUndefined(c)) return
		for (const i of Array.makeBy(sim.people.length, Function.identity)) {
			const p = sim.people[i]
			if (Predicate.isNotUndefined(p)) {
				for (const k of [0, 1, 2] as const) this.drawPieceSlot(i, k, p)
			}
		}
		for (const f of this.fell) {
			const [x, y, s] = this.pieceSpot(f.i, f.k)
			const q = Number.max(0, f.t - 0.28)
			c.save()
			c.translate(x, y + q * q * 900)
			c.rotate(q * 1.6)
			c.globalAlpha = clamp((0.7 - f.t) * 5)
			this.drawPieceBlock(0, 0, s, Number.increment(f.i * 9 + f.k * 3), RED)
			c.restore()
		}
	}

	private drawChain(sim: Sim) {
		const c = Option.getOrUndefined(this.ctx)
		if (Predicate.isUndefined(c)) return
		const tall = this.h > this.w
		const fallbackChain = this.gone > 0 ? this.old : sim.chain.n
		const shownChain = this.n > 0 ? this.n : fallbackChain
		if (shownChain <= 0) return
		const height = (tall ? 56 : 82) * (1 + Number.min(shownChain, 9) * 0.13) * (1 + this.pop * 0.28)
		const x = this.w - (tall ? 20 : 52)
		const y = this.h * (tall ? 0.34 : 0.42)
		const activeFill = shownChain >= 5 ? RED : BONE
		c.save()
		if (this.gone > 0) {
			c.globalAlpha = this.gone / 0.35
			c.translate(0, (0.35 - this.gone) * 160)
		}
		this.drawGlyphText(`${shownChain}`, {
			anchor: 1,
			fill: this.gone > 0 ? '#8b867b' : activeFill,
			h: height,
			ink: INK,
			x,
			y
		})
		c.restore()
	}

	private drawBurst(see: (at: Vec3) => Option.Option<readonly [number, number]>) {
		const c = Option.getOrUndefined(this.ctx)
		if (Predicate.isUndefined(c)) return
		const tall = this.h > this.w
		Option.map(this.burst, b => {
			const p = Option.getOrElse(see(b.at), () => Tuple.make(this.w / 2, this.h * 0.4))
			const label = `${b.sum}`
			const height = Number.min((tall ? 34 : 50) + b.n * (tall ? 4 : 8), this.w / label.length / 0.85)
			const k = b.t < 0.09 ? 1.5 - (b.t / 0.09) * 0.5 : 1
			const width = label.length * height * 0.66
			const x = clamp(p[0], width / 2 + 16, this.w - width / 2 - 16)
			const y = clamp(p[1] - height * 1.1, height, this.h - height)
			const cutT = Number.max(0, b.t - 0.85)
			const r = rng(b.n * 5 + 2)
			c.globalAlpha = clamp((1.25 - b.t) * 6)
			this.drawBurstHalf({cutT, h: height, k, label, n: b.n, r, side: 1, w: width, x, y})
			if (cutT > 0) this.drawBurstHalf({cutT, h: height, k, label, n: b.n, r, side: -1, w: width, x, y})
			c.globalAlpha = 1
		})
	}

	private drawTouch(touch: Option.Option<TouchOverlayState>) {
		const c = Option.getOrUndefined(this.ctx)
		if (Predicate.isUndefined(c)) return
		Option.map(touch, state => {
			this.drawTouchRing({accent: true, cx: this.w - 64, cy: this.h - 78, pressed: state.hitPressed, r: 30})
			this.drawTouchRing({accent: false, cx: this.w - 134, cy: this.h - 54, pressed: state.dodgePressed, r: 24})
			this.drawTouchRing({accent: false, cx: this.w - 92, cy: this.h - 148, pressed: state.jumpPressed, r: 24})
			if (state.active) {
				c.beginPath()
				c.arc(state.stickX, state.stickY, 44, 0, Math.PI * 2)
				c.strokeStyle = 'rgba(239,233,218,0.45)'
				c.lineWidth = 2
				c.stroke()
				c.beginPath()
				c.arc(state.stickX + state.stickDx * 36, state.stickY - state.stickDy * 36, 16, 0, Math.PI * 2)
				c.fillStyle = 'rgba(239,233,218,0.75)'
				// oxlint-disable-next-line @deslop/lint/no-native-method-call -- CanvasRenderingContext2D.fill is the 2D canvas API, not Array.prototype.fill.
				c.fill()
			}
		})
	}

	draw(
		dt: number,
		sim: Sim,
		see: (at: Vec3) => Option.Option<readonly [number, number]>,
		lockScreen: Option.Option<readonly [number, number]>,
		touch: Option.Option<TouchOverlayState>
	) {
		const c = Option.getOrUndefined(this.ctx)
		if (Predicate.isUndefined(c)) return
		this.advanceTimers(dt, sim)
		const live =
			this.pop > 0 ||
			this.gone > 0 ||
			Option.isSome(this.burst) ||
			Array.isReadonlyArrayNonEmpty(this.small) ||
			Array.isReadonlyArrayNonEmpty(this.fell) ||
			Option.isSome(lockScreen) ||
			Option.isSome(touch)
		const pieceKey = pipe(
			sim.people,
			Array.map(p => `${p.pieces}:${Number.round(p.bruise * 4, 0)}`),
			Array.join(',')
		)
		const nextKey = live ? '' : `${pieceKey}|${this.n}|${sim.chain.n}`
		if (!live && nextKey === this.key) return
		this.key = nextKey

		c.setTransform(this.d, 0, 0, this.d, 0, 0)
		c.clearRect(0, 0, this.w, this.h)

		this.drawPieces(sim)
		this.drawChain(sim)

		const tall = this.h > this.w
		for (const s of this.small) {
			Option.map(see(s.at), p => {
				c.globalAlpha = clamp((0.55 - s.t) * 6)
				this.drawGlyphText(`${s.n}`, {fill: BONE, h: tall ? 22 : 28, ink: INK, x: p[0], y: p[1] - 24 - s.t * 40})
				c.globalAlpha = 1
			})
		}

		this.drawBurst(see)

		Option.map(lockScreen, pos => {
			c.beginPath()
			c.arc(pos[0], pos[1], 4.5, 0, Math.PI * 2)
			c.fillStyle = BONE
			// oxlint-disable-next-line @deslop/lint/no-native-method-call -- CanvasRenderingContext2D.fill is the 2D canvas API, not Array.prototype.fill.
			c.fill()
			c.lineWidth = 2.5
			c.strokeStyle = INK
			c.stroke()
		})

		this.drawTouch(touch)
	}
}
