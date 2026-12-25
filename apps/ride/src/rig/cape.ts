// The masked hero's cast cape: 8 plates on a 17 x 12 net, pushed cleanly out of the body and floor.
import {MutableRef, Number, Predicate, Tuple} from 'effect'

import {at, fillFloat64, forRange, nonZero} from './figures.ts'

import {clamp, lerp, smooth} from '#rules/math.ts'

const SHUT: readonly (readonly [number, number])[] = [
	[-0.46, 1.04],
	[0.4, 1.04],
	[1, 0.42],
	[1, -0.42],
	[0.56, -1.02],
	[-0.12, -1.06],
	[-0.68, -0.98],
	[-1, -0.3],
	[-1.03, 0.34]
]
const OPEN: readonly (readonly [number, number])[] = [
	[1.14, -0.22],
	[1.2, -0.56],
	[1.05, -0.9],
	[0.72, -1.12],
	[0.28, -1.24],
	[-0.2, -1.24],
	[-0.66, -1.14],
	[-1.08, -0.78],
	[-1.1, -0.3]
]
const HEM: readonly number[] = [0.46, 0.36, 0.25, 0.18, 0.15, 0.17, 0.27, 0.45, 0.66]
const PROF: readonly (readonly [number, number, number, number])[] = [
	[0, 1.322, 0.106, 0.112],
	[0.09, 1.258, 0.15, 0.125],
	[0.2, 1.212, 0.305, 0.165],
	[1, 0, 0.47, 0.35]
]
const NECK: readonly (readonly [number, number])[] = [
	[0.8, 0.62],
	[1.02, 0.12],
	[0.9, -0.5],
	[0.6, -0.88],
	[0.24, -1.04],
	[-0.18, -1.04],
	[-0.58, -0.88],
	[-0.94, -0.46],
	[-0.98, 0.3]
]
const TOP: readonly (readonly [number, number])[] = [
	[1, -0.2],
	[1.1, -0.58],
	[1.04, -0.88],
	[0.72, -1.12],
	[0.28, -1.24],
	[-0.2, -1.24],
	[-0.66, -1.14],
	[-1.06, -0.74],
	[-1, -0.22]
]

export const CAPE_PLATES = 8
export const CAPE_COLS = Number.increment(CAPE_PLATES * 2)
export const CAPE_ROWS = 12
export const CAPE_HALF = 0.013

type Pair = readonly [number, number]

const ROW_LAST = Number.decrement(CAPE_ROWS)

function prof(v: number) {
	const cursor = MutableRef.make(0)
	while (MutableRef.get(cursor) < PROF.length - 2 && v > (PROF[Number.increment(MutableRef.get(cursor))]?.[0] ?? 1)) {
		MutableRef.set(cursor, Number.increment(MutableRef.get(cursor)))
	}
	const i = MutableRef.get(cursor)
	const a = PROF[i] ?? PROF[0]
	const b = PROF[Number.increment(i)] ?? a
	if (Predicate.isUndefined(a) || Predicate.isUndefined(b)) return Tuple.make(0, 0, 0.2, 0.2)
	const t = clamp((v - a[0]) / nonZero(b[0] - a[0]))
	return Tuple.make(lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t), lerp(a[3], b[3], t))
}

function half(pts: readonly Pair[], k: number, isHalf: number) {
	const a = pts[k] ?? Tuple.make(0, 0)
	if (isHalf === 0) return a
	const b = pts[Number.increment(k)] ?? a
	return Tuple.make((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
}

function buildShape(
	plan: readonly Pair[],
	coll: readonly Pair[],
	top: readonly Pair[],
	wide: number,
	lift: number,
	hump: number
) {
	const out = new Float64Array(CAPE_COLS * CAPE_ROWS * 3)
	forRange(0, CAPE_COLS, 1, c => {
		const k = Math.floor(c / 2)
		const h = c % 2
		const p1 = half(plan, k, h)
		const p0 = half(top, k, h)
		const q = half(coll, k, h)
		const hemA = at(HEM, k, 0.3)
		const hemB = at(HEM, Number.increment(k), hemA)
		const hem = h === 1 ? (hemA + hemB) / 2 : hemA
		forRange(0, CAPE_ROWS, 1, r => {
			const v = r / ROW_LAST
			const [, y0, X, Z] = prof(v)
			const low = smooth(0.2, 1, v)
			const t = clamp((v - 0.2) / 0.8)
			const px = lerp(p0[0], p1[0], smooth(0.2, 0.55, v))
			const pz = lerp(p0[1], p1[1], smooth(0.2, 0.55, v))
			const o = smooth(0.1, 0.18, v)
			const y =
				hump * smooth(0.08, 0.17, v) * smooth(0.5, 0.2, v) * smooth(0.55, 0.95, Math.abs(px)) +
				(v < 0.2
					? y0 - 0.062 * Number.max(0, lerp(q[1], pz, o)) * (1 - smooth(0.05, 0.2, v))
					: lerp(1.212, hem + lift * t, t))
			const w = Number.increment(wide * low)
			const idx = (c * CAPE_ROWS + r) * 3
			out[idx] = lerp(q[0], px, o) * X * w
			out[Number.increment(idx)] = y
			out[idx + 2] = lerp(q[1], pz, o) * Z * w - 0.02
		})
	})
	return out
}

const SHAPE_SHUT = buildShape(SHUT, SHUT, SHUT, 0, 0, 0)
const SHAPE_OPEN = buildShape(OPEN, NECK, TOP, 0.18, 0.05, 0.05)
const SHAPE_FLARE = buildShape(OPEN, NECK, TOP, 0.95, 0.34, 0.05)

function segLen(s: Float64Array, a: number, b: number) {
	return Math.hypot(
		at(s, a) - at(s, b),
		at(s, Number.increment(a)) - at(s, Number.increment(b)),
		at(s, a + 2) - at(s, b + 2)
	)
}

function buildRestLengths() {
	const lv = new Float64Array(CAPE_COLS * CAPE_ROWS)
	const lh = new Float64Array(CAPE_COLS * CAPE_ROWS)
	const colRef = MutableRef.make(0)
	while (MutableRef.get(colRef) < CAPE_COLS) {
		const c = MutableRef.get(colRef)
		forRange(0, CAPE_ROWS, 1, r => {
			const i = (c * CAPE_ROWS + r) * 3
			if (r > 0) lv[c * CAPE_ROWS + r] = segLen(SHAPE_SHUT, i, i - 3)
			if (c > 0) {
				lh[c * CAPE_ROWS + r] = Number.max(
					segLen(SHAPE_SHUT, i, i - CAPE_ROWS * 3),
					0.6 * segLen(SHAPE_FLARE, i, i - CAPE_ROWS * 3)
				)
			}
		})
		MutableRef.set(colRef, Number.increment(c))
	}
	return {lh, lv}
}

const REST_LENGTHS = buildRestLengths()

function pushPair(points: Float64Array, solid: Float64Array, i: number, k: number, options: {readonly both: boolean}) {
	const p = points
	forRange(0, solid.length, 7, m => {
		const ax = at(solid, m)
		const ay = at(solid, Number.increment(m))
		const az = at(solid, m + 2)
		const vx = at(solid, m + 3) - ax
		const vy = at(solid, m + 4) - ay
		const vz = at(solid, m + 5) - az
		const R = at(solid, m + 6) + CAPE_HALF
		const X = (at(p, i) + at(p, k)) / 2 - ax
		const Y = (at(p, Number.increment(i)) + at(p, Number.increment(k))) / 2 - ay
		const Z = (at(p, i + 2) + at(p, k + 2)) / 2 - az
		const t = clamp((X * vx + Y * vy + Z * vz) / nonZero(vx * vx + vy * vy + vz * vz))
		const ex = X - vx * t
		const ey = Y - vy * t
		const ez = Z - vz * t
		const l = ex * ex + ey * ey + ez * ez
		if (l < R * R && l > 1e-9) {
			const g = Number.decrement(R / Math.sqrt(l))
			p[i] = at(p, i) + ex * g
			p[Number.increment(i)] = at(p, Number.increment(i)) + ey * g
			p[i + 2] = at(p, i + 2) + ez * g
			if (options.both) {
				p[k] = at(p, k) + ex * g
				p[Number.increment(k)] = at(p, Number.increment(k)) + ey * g
				p[k + 2] = at(p, k + 2) + ez * g
			}
		}
	})
}

function pushCape(points: Float64Array, solid: Float64Array, floor: number, options: {readonly fine: boolean}) {
	const p = points
	forRange(0, CAPE_COLS, 1, c => {
		forRange(2, CAPE_ROWS, 1, r => {
			const i = (c * CAPE_ROWS + r) * 3
			pushPair(p, solid, i, i, {both: false})
			if (at(p, Number.increment(i)) < floor + 0.025) p[Number.increment(i)] = floor + 0.025
		})
	})
	if (!options.fine) return
	forRange(0, 2, 1, () => {
		forRange(0, CAPE_COLS, 1, c => {
			forRange(2, CAPE_ROWS, 1, r => {
				const i = (c * CAPE_ROWS + r) * 3
				if (c > 0) pushPair(p, solid, i, i - CAPE_ROWS * 3, {both: true})
				if (r > 2) pushPair(p, solid, i, i - 3, {both: true})
			})
		})
	})
}

export type CapeStepOptions = {
	readonly drag: number
	readonly fall: number
	readonly flare: number
	readonly hold: number
	readonly loose?: number
	readonly open: number
	readonly quick?: number
	readonly shut?: number
	readonly trail?: number
	readonly up?: readonly [number, number]
}

export type CapePlace = (out: Float64Array, x: number, y: number, z: number, soft: number) => void

export class Cape {
	readonly p = new Float64Array(CAPE_COLS * CAPE_ROWS * 3)
	readonly v = new Float64Array(CAPE_COLS * CAPE_ROWS * 3)
	readonly T = new Float64Array(CAPE_COLS * CAPE_ROWS * 3)
	cold = true

	private open = 0
	private flare = 0
	private k = 60
	private rush = 0
	private trail = 0
	private clock = 0
	private readonly arm = new Float64Array(2)
	private readonly q = new Float64Array(CAPE_COLS * CAPE_ROWS * 3)
	private readonly outPt = new Float64Array(3)
	private old = new Float64Array(0)
	private readonly oldT = new Float64Array(CAPE_COLS * CAPE_ROWS * 3)
	private nowSolid = new Float64Array(0)

	private advanceParams(dt: number, want: CapeStepOptions) {
		const e = dt > 0 ? 1 - Math.exp(-(want.quick ?? 16) * dt) : 1
		const dOpen = want.open - this.open
		const openRate = dOpen > 0 ? 45 : (want.shut ?? 6)
		this.open += dOpen * (dt > 0 ? 1 - Math.exp(-openRate * dt) : 1)
		this.rush = Number.max(clamp(dOpen * 3), this.rush * Math.exp(-9 * dt))
		this.flare = lerp(this.flare, want.flare, dt > 0 ? 1 - Math.exp(-20 * dt) : 1)
		this.k = lerp(this.k, want.hold, e)
		this.trail = lerp(this.trail, want.trail ?? 0, e)
		this.clock += dt
		const armBlend = dt > 0 ? 1 - Math.exp(-30 * dt) : 1
		this.arm[0] = lerp(at(this.arm, 0), want.up?.[0] ?? 0, armBlend)
		this.arm[1] = lerp(at(this.arm, 1), want.up?.[1] ?? 0, armBlend)
	}

	private computeTargets(place: CapePlace, floor: number) {
		const arm0 = at(this.arm, 0)
		const arm1 = at(this.arm, 1)
		forRange(0, CAPE_COLS, 1, c => {
			forRange(0, CAPE_ROWS, 1, r => {
				const i = (c * CAPE_ROWS + r) * 3
				const m0 = lerp(lerp(at(SHAPE_SHUT, i), at(SHAPE_OPEN, i), this.open), at(SHAPE_FLARE, i), this.flare)
				const m1 = lerp(
					lerp(at(SHAPE_SHUT, Number.increment(i)), at(SHAPE_OPEN, Number.increment(i)), this.open),
					at(SHAPE_FLARE, Number.increment(i)),
					this.flare
				)
				const m2 = lerp(
					lerp(at(SHAPE_SHUT, i + 2), at(SHAPE_OPEN, i + 2), this.open),
					at(SHAPE_FLARE, i + 2),
					this.flare
				)
				const w = r / ROW_LAST
				const low = smooth(0.12, 1, w)
				const fl = this.trail * low * Math.sin(this.clock * 11 - w * 5 + c * 0.55)
				const bow = Number.increment(
					2.4 * this.open * (1 - this.open) * (1 - this.flare) * smooth(9, 4, c) * smooth(0.1, 0.3, w)
				)
				place(
					this.outPt,
					m0 * bow * (1 - this.trail * 0.22 * low) + fl * 0.035,
					m1 + this.trail * (0.34 * low * low + 0.04 * fl),
					m2 * bow -
						this.trail * 0.62 * low -
						0.09 *
							this.open *
							(arm0 * smooth(6, 3, c) + arm1 * smooth(CAPE_COLS - 7, CAPE_COLS - 4, c)) *
							smooth(0.05, 0.18, w) *
							smooth(0.75, 0.3, w),
					smooth(0.08, 0.34, w)
				)
				this.T[i] = at(this.outPt, 0)
				this.T[Number.increment(i)] = Number.max(at(this.outPt, 1), floor + 0.03)
				this.T[i + 2] = at(this.outPt, 2)
			})
		})
	}

	private integrateNodes(want: CapeStepOptions, u: number, h: number) {
		const dr = Math.exp(-want.drag * h)
		forRange(0, CAPE_COLS, 1, c => {
			forRange(0, CAPE_ROWS, 1, r => {
				const i = (c * CAPE_ROWS + r) * 3
				if (r < 2) {
					this.p[i] = lerp(at(this.oldT, i), at(this.T, i), u)
					this.p[Number.increment(i)] = lerp(at(this.oldT, Number.increment(i)), at(this.T, Number.increment(i)), u)
					this.p[i + 2] = lerp(at(this.oldT, i + 2), at(this.T, i + 2), u)
				} else {
					const K = this.k * lerp(9, 1, smooth(0.12, 0.62, r / ROW_LAST)) * Number.increment(3 * this.rush)
					forRange(0, 3, 1, j => {
						const t = lerp(at(this.oldT, i + j), at(this.T, i + j), u)
						const nv = (at(this.v, i + j) + (t - at(this.p, i + j)) * K * h - (j === 1 ? want.fall * h : 0)) * dr
						this.v[i + j] = nv
						this.p[i + j] = at(this.p, i + j) + nv * h
					})
				}
			})
		})
	}

	private clampLoose(want: CapeStepOptions, u: number) {
		forRange(0, CAPE_COLS, 1, c => {
			forRange(2, CAPE_ROWS, 1, r => {
				const i = (c * CAPE_ROWS + r) * 3
				const X = at(this.p, i) - lerp(at(this.oldT, i), at(this.T, i), u)
				const Y =
					at(this.p, Number.increment(i)) - lerp(at(this.oldT, Number.increment(i)), at(this.T, Number.increment(i)), u)
				const Z = at(this.p, i + 2) - lerp(at(this.oldT, i + 2), at(this.T, i + 2), u)
				const l = Math.hypot(X, Y, Z)
				const m = lerp(0.03, want.loose ?? 0.32, smooth(0.12, 1, r / ROW_LAST))
				if (l > m) {
					const g = (m - l) / l
					this.p[i] = at(this.p, i) + X * g
					this.p[Number.increment(i)] = at(this.p, Number.increment(i)) + Y * g
					this.p[i + 2] = at(this.p, i + 2) + Z * g
				}
			})
		})
	}

	private solveVerticalConstraints() {
		forRange(0, CAPE_COLS, 1, c => {
			forRange(2, CAPE_ROWS, 1, r => {
				const i = (c * CAPE_ROWS + r) * 3
				const X = at(this.p, i) - at(this.p, i - 3)
				const Y = at(this.p, Number.increment(i)) - at(this.p, i - 2)
				const Z = at(this.p, i + 2) - at(this.p, Number.decrement(i))
				const l = nonZero(Math.hypot(X, Y, Z), 1e-6)
				const d = ((at(REST_LENGTHS.lv, c * CAPE_ROWS + r) - l) / l) * 0.92
				this.p[i] = at(this.p, i) + X * d
				this.p[Number.increment(i)] = at(this.p, Number.increment(i)) + Y * d
				this.p[i + 2] = at(this.p, i + 2) + Z * d
			})
		})
	}

	private solveHorizontalConstraints() {
		forRange(1, CAPE_COLS, 1, c => {
			forRange(2, CAPE_ROWS, 1, r => {
				const i = (c * CAPE_ROWS + r) * 3
				const k = i - CAPE_ROWS * 3
				const X = at(this.p, i) - at(this.p, k)
				const Y = at(this.p, Number.increment(i)) - at(this.p, Number.increment(k))
				const Z = at(this.p, i + 2) - at(this.p, k + 2)
				const l = nonZero(Math.hypot(X, Y, Z), 1e-6)
				const L = at(REST_LENGTHS.lh, c * CAPE_ROWS + r)
				const g = clamp(l, L * 0.45, L * 1.06)
				if (g !== l) {
					const d = ((g - l) / l) * 0.46
					this.p[i] = at(this.p, i) + X * d
					this.p[Number.increment(i)] = at(this.p, Number.increment(i)) + Y * d
					this.p[i + 2] = at(this.p, i + 2) + Z * d
					this.p[k] = at(this.p, k) - X * d
					this.p[Number.increment(k)] = at(this.p, Number.increment(k)) - Y * d
					this.p[k + 2] = at(this.p, k + 2) - Z * d
				}
			})
		})
	}

	private smoothGrid() {
		forRange(1, CAPE_COLS, 2, c => {
			forRange(2, CAPE_ROWS, 1, r => {
				const i = (c * CAPE_ROWS + r) * 3
				const a = i - CAPE_ROWS * 3
				const b = i + CAPE_ROWS * 3
				forRange(0, 3, 1, j => {
					this.p[i + j] = lerp(at(this.p, i + j), (at(this.p, a + j) + at(this.p, b + j)) / 2, 0.7)
				})
			})
		})
		forRange(0, CAPE_COLS, 1, c => {
			forRange(3, ROW_LAST, 1, r => {
				const i = (c * CAPE_ROWS + r) * 3
				forRange(0, 3, 1, j => {
					this.p[i + j] = lerp(at(this.p, i + j), (at(this.p, i + j - 3) + at(this.p, i + j + 3)) / 2, 0.12)
				})
			})
		})
	}

	private runSubstep(want: CapeStepOptions, solid: Float64Array, floor: number, u: number, h: number) {
		forRange(0, solid.length, 1, i => {
			this.nowSolid[i] = lerp(at(this.old, i), at(solid, i), u)
		})
		this.q.set(this.p)
		this.integrateNodes(want, u, h)
		this.clampLoose(want, u)
		forRange(0, 3, 1, it => {
			this.solveVerticalConstraints()
			this.solveHorizontalConstraints()
			this.smoothGrid()
			pushCape(this.p, this.nowSolid, floor, {fine: it === 2})
		})
		forRange(0, this.p.length, 1, i => {
			this.v[i] = clamp((at(this.p, i) - at(this.q, i)) / h, -26, 26)
		})
	}

	step(dt: number, want: CapeStepOptions, place: CapePlace, solid: Float64Array, floor: number) {
		this.advanceParams(dt, want)
		this.computeTargets(place, floor)
		if (this.old.length !== solid.length) {
			this.old = new Float64Array(solid.length)
			this.nowSolid = new Float64Array(solid.length)
		}
		if (this.cold) {
			this.p.set(this.T)
			fillFloat64(this.v, 0)
			this.old.set(solid)
			this.oldT.set(this.T)
		}
		const steps = Number.max(1, Math.ceil(dt / 0.0056))
		const h = dt / steps
		const N = this.cold ? 0 : steps
		this.cold = false
		forRange(1, Number.increment(N), 1, s => {
			this.runSubstep(want, solid, floor, s / steps, h)
		})
		this.old.set(solid)
		this.oldT.set(this.T)
	}

	write(dest: Float32Array) {
		const dst = dest
		forRange(0, CAPE_COLS, 1, c => {
			forRange(0, CAPE_ROWS, 1, r => {
				const i = (c * CAPE_ROWS + r) * 3
				const o = (r * CAPE_COLS + c) * 4
				dst[o] = at(this.p, i)
				dst[Number.increment(o)] = at(this.p, Number.increment(i))
				dst[o + 2] = at(this.p, i + 2)
				dst[o + 3] = 1
			})
		})
	}
}
