// The cape: nine pages that hang from the back of the shoulders, each with seven hinges one under the other. A page only swings out and in, in its own direction, never past its neighbour: so it cannot go through itself.
// Back, hips, legs and ground hold each page out; that is worked out as angles, last thing before drawing. Arms and weapon keep clear of it by themselves.
import {Array, Function, Number, Option, Predicate, pipe} from 'effect'

import {add, clamp, dot, len, lerp, mix, mul, smooth, sub} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {placeBy, turnBy} from '#shape/pile.ts'
import type {Frame} from '#shape/pile.ts'

const BEND = 0.46
const HIGH = 2.15
const FASTEST = 9.5
const PUSH = 360
const TRIES = [0, 1, 2, 3, 4, 5] as const
const NONE: Vec3 = [0, 0, 0]
const MIDDLE = 4
// Down the page: how far out it rests, how long the piece is.
const HINGES = [
	[0.2, 0.115],
	[0.17, 0.12],
	[0.15, 0.125],
	[0.16, 0.13],
	[0.19, 0.13],
	[0.25, 0.13],
	[0.32, 0.13]
] as const
const LAST = 6
// In the chest's frame, from his left round the back to his right: which way each page looks out, where it hangs from, how long it is.
export const PAGES = [
	{fan: 74, hang: [0.172, 0.166, -0.106], long: 0.8, turn: 50},
	{fan: 54, hang: [0.142, 0.172, -0.134], long: 0.845, turn: 82},
	{fan: 34, hang: [0.096, 0.174, -0.146], long: 0.93, turn: 115},
	{fan: 16, hang: [0.05, 0.175, -0.152], long: 0.955, turn: 148},
	{fan: 0, hang: [0, 0.175, -0.155], long: 1, turn: 180},
	{fan: -16, hang: [-0.05, 0.175, -0.152], long: 0.94, turn: 212},
	{fan: -34, hang: [-0.096, 0.174, -0.146], long: 0.9, turn: 245},
	{fan: -54, hang: [-0.142, 0.172, -0.134], long: 0.8, turn: 278},
	{fan: -74, hang: [-0.172, 0.166, -0.106], long: 0.74, turn: 310}
] as const
const RAD = Math.PI / 180

// What holds the cape out: from a to a + d, r thick there and r + more at the end.
export type Bar = {readonly a: Vec3; readonly d: Vec3; readonly more: number; readonly r: number}

export function bar(a: Vec3, b: Vec3, r: number, end = r): Bar {
	return {a, d: sub(b, a), more: end - r, r}
}

export type Pull = {
	readonly ball: number
	readonly chest: Frame
	readonly down: Vec3
	readonly floor: number
	// How far an arm holds each side in.
	readonly pin: readonly [number, number]
	// How he is thrown about.
	readonly push: Vec3
	readonly spin: number
	readonly wind: Vec3
	// Out to his left, and behind him, across the way it hangs.
	readonly x: Vec3
	readonly z: Vec3
}

class Hinge {
	readonly row: number
	readonly page: number
	readonly long: number
	readonly low: number
	readonly stiff: number
	angle = 0
	speed = 0
	// As it was drawn, and in the picture before.
	drawn = 0
	before = 0
	pace = 0
	goal = 0
	most = 0
	seen: Vec3 = NONE
	from: Vec3 = NONE
	to: Vec3 = NONE

	constructor(page: number, row: number, long: number) {
		this.page = page
		this.row = row
		this.long = long
		this.stiff = lerp(24, 9, smooth(0, 0.75, row / LAST))
		this.low = smooth(-0.15, 0.95, row / LAST)
	}

	drive(force: number, h: number, ball: number) {
		this.speed = clamp(this.speed + force * h, -14, 14)
		// It never turns further than straight out.
		this.angle = clamp(this.angle + this.speed * h, -0.25 - 1.2 * ball, 2.05)
	}

	put(over: Option.Option<Hinge>, down: Vec3, way: Vec3) {
		this.from = Option.match(over, {onNone: () => this.from, onSome: above => above.to})
		this.to = add(add(this.from, down, Math.cos(this.drawn) * this.long), way, Math.sin(this.drawn) * this.long)
	}

	lift(by: number) {
		// A little past what it was asked for, so that the next pieces have room.
		const held = Number.min(HIGH, this.most + 1.6)
		const step = Number.min((by / this.long) * 1.05 + 0.004, 0.4)
		// What is already further out stays there.
		this.drawn = Number.min(this.drawn + step, this.drawn > held ? this.drawn : held)
	}

	turnTo(angle: number) {
		this.drawn = angle
	}
}

type Tie = {readonly k: number; readonly to: Hinge}

function round(
	chest: Frame,
	rim: {readonly back: number; readonly deep: number; readonly wide: number},
	high: (page: number) => number
) {
	return Array.map(PAGES, (page, e) => {
		const g = page.turn * RAD
		return placeBy(chest, [Math.sin(g) * rim.wide, high(e), Math.cos(g) * rim.deep - rim.back])
	})
}

// As far towards `to` as it gets in this picture.
function reach(hinge: Hinge, to: number, dt: number) {
	if (dt === 0) return to
	const step = PUSH * dt
	const far = Math.abs(to - hinge.before)
	const top = Number.min(FASTEST, Number.min(far / dt, (Math.sqrt(step * step + 8 * PUSH * far) - step) / 2 + 1e-6))
	return hinge.before + clamp(to < hinge.before ? -top : top, hinge.pace - step, hinge.pace + step) * dt
}

export class Cape {
	private readonly hinges = Array.map(PAGES, (page, e) =>
		Array.map(HINGES, (hinge, r) => new Hinge(e, r, hinge[1] * page.long))
	)
	private readonly all = Array.flatten(this.hinges)
	private readonly ties = Array.map(this.all, hinge => this.tied(hinge))
	private ways: readonly Vec3[] = Array.map(PAGES, () => NONE)
	private down: Vec3 = [0, -1, 0]
	private wind = NONE
	private spin = 0
	private ball = 0
	private pin: readonly [number, number] = [0, 0]
	private clock = 0
	private isCold = true
	private bars: readonly Bar[] = []
	private floor = 0

	private hingeAt(page: number, row: number) {
		return this.hinges[page]?.[row]
	}

	private tied(hinge: Hinge) {
		const over = this.hingeAt(hinge.page, Number.decrement(hinge.row))
		const under = this.hingeAt(hinge.page, Number.increment(hinge.row))
		const sides = [
			this.hingeAt(Number.decrement(hinge.page), hinge.row),
			this.hingeAt(Number.increment(hinge.page), hinge.row)
		]
		return [
			...Array.map(Array.fromNullishOr(over), to => ({k: 95, to})),
			...Array.map(Array.fromNullishOr(under), to => ({k: 60, to})),
			...pipe(
				sides,
				Array.filter(Predicate.isNotUndefined),
				Array.map(to => ({k: 120, to}))
			)
		] satisfies readonly Tie[]
	}

	// He is somewhere else now: it hangs as if it always had.
	reset() {
		this.isCold = true
	}

	// How much of the way to the new value it goes in this picture.
	private k(rate: number, dt: number) {
		return this.isCold ? 1 : 1 - Math.exp(-rate * dt)
	}

	private pinned(now: number, to: number, dt: number) {
		return now + (to - now) * this.k(to > now ? 45 : 7, dt)
	}

	private follow(pull: Pull, dt: number) {
		this.down = pull.down
		this.floor = pull.floor
		this.clock += dt
		this.ball += (pull.ball - this.ball) * this.k(pull.ball > this.ball ? 30 : 16, dt)
		this.wind = mix(this.wind, pull.wind, this.k(14, dt))
		this.spin += (pull.spin - this.spin) * this.k(18, dt)
		this.pin = [this.pinned(this.pin[0], pull.pin[0], dt), this.pinned(this.pin[1], pull.pin[1], dt)]
		this.ways = Array.map(PAGES, (page, e) => {
			const held = this.pin[e < MIDDLE ? 0 : 1]
			const g = page.fan * RAD * (1 - (e === MIDDLE ? 0 : held))
			return add(mul(pull.x, Math.sin(g)), pull.z, Math.cos(g))
		})
		Array.forEach(PAGES, (page, e) => {
			const first = this.hingeAt(e, 0)
			if (Predicate.isNotUndefined(first)) first.from = placeBy(pull.chest, page.hang)
		})
	}

	private rest(hinge: Hinge) {
		const low = hinge.low * (1 - 0.6 * this.ball)
		const blown = clamp(this.spin * this.spin * 0.0045, 0, 0.75) * low
		const flutter = Math.sin(this.clock * 13 - hinge.row * 0.85 + hinge.page * 0.9)
		const loose = (HINGES[hinge.row]?.[0] ?? 0) + blown + 0.13 * clamp(len(this.wind) / 9) * low * flutter
		return lerp(loose, 0.05 - hinge.row * 0.12, this.ball)
	}

	private swing(push: Vec3, h: number) {
		const up = 0.3 * clamp((this.wind[1] - 6) / 20) * (1 - this.ball)
		Array.forEach(this.all, (hinge, i) => {
			const way = this.ways[hinge.page] ?? NONE
			const w = hinge.stiff * (1 + this.ball)
			const c = Math.cos(hinge.angle)
			const s = Math.sin(hinge.angle)
			const blown = dot(this.wind, way) * c - dot(this.wind, this.down) * s
			const thrown = dot(push, way) * c - dot(push, this.down) * s
			const low = hinge.low * (1 - 0.6 * this.ball) + up
			const own =
				(this.rest(hinge) - hinge.angle) * w * w - 1.15 * w * hinge.speed + low * (11.5 * blown - 0.8 * thrown)
			const force = Array.reduce(this.ties[i] ?? [], own, (sum, tie) => sum + (tie.to.angle - hinge.angle) * tie.k)
			hinge.drive(force, h, this.ball)
		})
	}

	step(dt: number, pull: Pull, bars: readonly Bar[]) {
		this.follow(pull, dt)
		this.bars = bars
		if (this.isCold) {
			for (const hinge of this.all) {
				hinge.angle = this.rest(hinge)
				hinge.speed = 0
			}
		} else {
			const n = Number.max(1, Math.ceil(dt / 0.0085))
			for (const _ of Array.range(1, n)) this.swing(pull.push, dt / n)
		}
		const isSlow = !this.isCold && dt > 1e-4
		if (isSlow) this.recall(pull.chest)
		this.wish(isSlow ? dt : 0)
		this.press({isAgain: false})
		this.lean()
		this.press({isAgain: true})
		this.keep(pull.chest, dt)
		// A number that is no longer one starts it over.
		this.isCold = !Array.every(this.all, hinge => Math.abs(hinge.angle + hinge.to[1]) < Infinity)
	}

	// Where every hinge stood in the last picture, seen from the chest: a page never jumps, whatever the poses do.
	private recall(chest: Frame) {
		for (const hinge of this.all) {
			const seen = turnBy(chest, hinge.seen)
			const t = Math.atan2(dot(seen, this.ways[hinge.page] ?? NONE), dot(seen, this.down))
			hinge.before = clamp(t < -1.6 ? t + Math.PI * 2 : t, -1.6, 2.3)
		}
	}

	private keep(chest: Frame, dt: number) {
		for (const hinge of this.all) {
			const piece = sub(hinge.to, hinge.from)
			hinge.seen = [dot(piece, chest.x), dot(piece, chest.y), dot(piece, chest.z)]
			hinge.pace = this.isCold || dt < 1e-4 ? 0 : clamp((hinge.drawn - hinge.before) / dt, -FASTEST * 2, FASTEST * 2)
			const off = hinge.drawn - hinge.angle
			if (Math.abs(off) > 1e-4) {
				hinge.angle = hinge.drawn
				if (off * hinge.speed < 0) hinge.speed = 0
			}
		}
	}

	private wish(dt: number) {
		for (const hinge of this.all) {
			const over = this.hingeAt(hinge.page, Number.decrement(hinge.row))?.goal ?? 0.35
			hinge.most = reach(hinge, HIGH, dt)
			hinge.goal = clamp(hinge.angle, over - BEND, over + BEND)
		}
		for (const hinge of this.all) {
			hinge.goal = reach(hinge, hinge.goal, dt)
			hinge.drawn = hinge.goal
		}
	}

	// What is pushed out low down begins to lean higher up.
	private lean() {
		for (const under of Array.reverse(this.all)) {
			const over = this.hingeAt(under.page, Number.decrement(under.row))
			if (Predicate.isNotUndefined(over)) over.drawn = Number.max(over.drawn, under.drawn - BEND * 0.7)
		}
	}

	private put(hinge: Hinge) {
		const over = Option.fromNullishOr(this.hingeAt(hinge.page, Number.decrement(hinge.row)))
		hinge.put(over, this.down, this.ways[hinge.page] ?? NONE)
	}

	// How deep a point is in what the cape covers, or in the ground.
	private deep(p: Vec3) {
		const ground = this.floor + 0.03 - 0.5 * smooth(0.1, 0.7, this.ball) - p[1]
		return Array.reduce(this.bars, ground, (worst: number, b) => {
			const x = p[0] - b.a[0]
			const y = p[1] - b.a[1]
			const z = p[2] - b.a[2]
			if (x * x + y * y + z * z > 1.1) return worst
			const t = clamp((x * b.d[0] + y * b.d[1] + z * b.d[2]) / (dot(b.d, b.d) + 1e-9))
			return Number.max(worst, b.r + b.more * t - Math.hypot(x - b.d[0] * t, y - b.d[1] * t, z - b.d[2] * t))
		})
	}

	private raise(hinge: Hinge) {
		const tried = {angle: hinge.drawn, deep: 9}
		for (const _ of TRIES) {
			this.put(hinge)
			const deep = Number.max(this.deep(hinge.to), this.deep(mix(hinge.from, hinge.to, 0.5)) * 1.6)
			if (deep < 0.0005) return
			if (deep > tried.deep) {
				hinge.turnTo(tried.angle)
				break
			}
			tried.deep = deep
			tried.angle = hinge.drawn
			hinge.lift(deep)
		}
		this.put(hinge)
	}

	// Between two pages too.
	private span(a: Hinge, b: Hinge) {
		const deep = Number.max(this.deep(mix(a.to, b.to, 0.33)), this.deep(mix(a.to, b.to, 0.67)))
		if (deep < 0.0005) return
		a.lift(deep)
		b.lift(deep)
		this.put(a)
		this.put(b)
	}

	// Row by row down from the shoulders, each piece turned out just as far as what is under it asks for.
	private press(pass: {readonly isAgain: boolean}) {
		for (const row of Array.range(0, LAST)) {
			const line = pipe(
				this.hinges,
				Array.map(page => page[row]),
				Array.filter(Predicate.isNotUndefined)
			)
			for (const hinge of line) {
				const over = this.hingeAt(hinge.page, Number.decrement(row))
				if (pass.isAgain && Predicate.isNotUndefined(over)) hinge.drawn = Number.max(hinge.goal, over.drawn - BEND)
				this.raise(hinge)
			}
			for (const _ of [0, 1, 2]) {
				for (const pair of Array.zip(line, Array.drop(line, 1))) this.span(pair[0], pair[1])
			}
		}
	}

	// The drawn grid: collar, yoke, then the pages. Every other page stands a little further out, so that it falls in folds.
	private folded(p: Vec3, e: number, row: number) {
		return e % 2 === 0 ? p : add(p, this.ways[e] ?? NONE, 0.032 * (row / HINGES.length) ** 0.7)
	}

	rows(chest: Frame) {
		return [
			round(chest, {back: 0.012, deep: 0.086, wide: 0.092}, Function.constant(0.27)),
			round(chest, {back: 0.008, deep: 0.122, wide: 0.182}, e => (e % 2 === 0 ? 0.24 : 0.246)),
			Array.map(PAGES, page => placeBy(chest, page.hang)),
			...Array.makeBy(HINGES.length, row =>
				Array.map(this.hinges, (page, e) => this.folded(page[row]?.to ?? NONE, e, Number.increment(row)))
			)
		]
	}
}
