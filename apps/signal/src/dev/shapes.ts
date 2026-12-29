// The rules made visible: what stops a body, how wide everybody is, and the blade where it bites.
import {Array, Number, Predicate} from 'effect'

import type {Edges} from '#hands/glass.ts'
import {Lens} from '#hands/lens.ts'
import {RED, WEIGHT, WHITE} from '#menu/ink.ts'
import {BODY_RADIUS} from '#rules/land.ts'
import {f32, forRange, larger} from '#rules/math.ts'
import type {Solid} from '#rules/solid.ts'
import type {FriendsSession} from '#stage/play.ts'

const SIDES = 20

const SOLID = {colour: '#5aaaffcc', width: 1.2} as const
// The corners of a box, seen from above.
const ROUND = [
	[-1, -1],
	[1, -1],
	[1, 1],
	[-1, 1]
] as const

// Pull the four screen edges and near plane back into world space once per frame.
function planes(view: Float32Array) {
	return Array.map(
		[
			[0, 1],
			[0, -1],
			[1, 1],
			[1, -1],
			[2, 1]
		] as const,
		pair => {
			const [row, sign] = pair
			function at(i: number) {
				return sign * f32(view, i + row) + (row === 2 ? 0 : f32(view, i + 3))
			}
			return {d: at(12), x: at(0), y: at(4), z: at(8)}
		}
	)
}

function visible(s: Solid, clip: ReturnType<typeof planes>) {
	for (const p of clip) {
		if (p.x * (p.x > 0 ? s.x1 : s.x0) + p.y * (p.y > 0 ? s.y1 : s.y0) + p.z * (p.z > 0 ? s.z1 : s.z0) + p.d < 0) {
			return false
		}
	}
	return true
}

// Interpolate in homogeneous coordinates before the perspective divide.
function clipped(from: ReturnType<Lens['project']>, to: ReturnType<Lens['project']>, lens: Lens) {
	const t = (0.05 - from.far) / (to.far - from.far)
	const w = (from.far < 0 ? -1 : 1) * larger(Math.abs(from.far), 0.05)
	function cut(x: number, y: number, mid: number) {
		return mid + ((x - mid) * w * (1 - t) + (y - mid) * to.far * t) / 0.05
	}
	return {x: cut(from.x, to.x, lens.wide / 2), y: cut(from.y, to.y, lens.high / 2)}
}

function cornerOf(solid: Solid, nth: number, y: number) {
	const [right, , front] = solid.axes
	const [across, along] = ROUND[nth % 4] ?? ROUND[0]
	const a = across * solid.half.x
	const b = along * solid.half.z
	return {x: solid.centre.x + right.x * a + front.x * b, y, z: solid.centre.z + right.z * a + front.z * b}
}

export class Shapes {
	readonly canvas = document.createElement('canvas')
	private readonly g = this.canvas.getContext('2d')
	private readonly near = Array.empty<Solid>()

	constructor() {
		this.canvas.id = 'shapes'
		document.getElementById('sheet')?.before(this.canvas)
	}

	clear() {
		this.canvas.width = 0
	}

	draw(session: FriendsSession, solids: readonly Solid[], edges: Edges, view: Float32Array<ArrayBuffer>) {
		const width = Math.floor(edges.wide * devicePixelRatio)
		const height = Math.floor(edges.high * devicePixelRatio)
		if (this.canvas.width !== width || this.canvas.height !== height) {
			this.canvas.width = width
			this.canvas.height = height
			this.g?.scale(devicePixelRatio, devicePixelRatio)
		} else {
			this.g?.clearRect(0, 0, edges.wide, edges.high)
		}
		const lens = new Lens({...edges, corner: 0}, view)
		const clip = planes(view)
		this.g?.beginPath()
		this.near.length = 0
		for (const solid of solids) {
			if (visible(solid, clip)) {
				if (lens.project(solid.centre).far - solid.far < 14) this.near[this.near.length] = solid
				else this.box(lens, solid, 8)
			}
		}
		this.stroke({colour: '#5aaaff88', width: WEIGHT.hair})
		for (const solid of this.near) this.box(lens, solid, SIDES)
		this.stroke(SOLID)
		this.paint(session, lens)
	}

	private stroke(look: {readonly colour: string; readonly width: number}) {
		if (Predicate.isNull(this.g)) return
		this.g.strokeStyle = look.colour
		this.g.lineWidth = look.width
		this.g.stroke()
		this.g.beginPath()
	}

	private line(lens: Lens, a: ReturnType<Lens['project']>, b: ReturnType<Lens['project']>) {
		if (Predicate.isNull(this.g) || (a.far < 0.05 && b.far < 0.05)) return
		const from = a.far < 0.05 ? clipped(a, b, lens) : a
		const to = b.far < 0.05 ? clipped(b, a, lens) : b
		if (
			(from.x < 0 && to.x < 0) ||
			(from.y < 0 && to.y < 0) ||
			(from.x > lens.wide && to.x > lens.wide) ||
			(from.y > lens.high && to.y > lens.high)
		) {
			return
		}
		this.g.moveTo(from.x, from.y)
		this.g.lineTo(to.x, to.y)
	}

	private box(lens: Lens, solid: Solid, segments: number) {
		const sides = solid.radius > 0 ? segments : 4
		function at(i: number, y: number) {
			return lens.project(
				solid.radius > 0
					? {
							x: solid.centre.x + Math.cos((i * 2 * Math.PI) / sides) * solid.radius,
							y,
							z: solid.centre.z + Math.sin((i * 2 * Math.PI) / sides) * solid.radius
						}
					: cornerOf(solid, i, y)
			)
		}
		const last = {high: at(0, solid.y1), low: at(0, solid.y0)}
		forRange(1, Number.increment(sides), i => {
			const low = at(i, solid.y0)
			const high = at(i, solid.y1)
			if (i % (sides / 4) === 0) this.line(lens, low, high)
			this.line(lens, last.low, low)
			this.line(lens, last.high, high)
			last.low = low
			last.high = high
		})
	}

	private paint(session: FriendsSession, lens: Lens) {
		for (const one of session.standing()) {
			for (const high of [0.05, 1.7]) {
				const ring = Array.makeBy(Number.increment(SIDES), i => ({
					x: one.at.x + Math.cos((i / SIDES) * 2 * Math.PI) * BODY_RADIUS,
					y: one.at.y + high,
					z: one.at.z + Math.sin((i / SIDES) * 2 * Math.PI) * BODY_RADIUS
				}))
				for (const pair of Array.zip(ring, Array.drop(ring, 1))) {
					this.line(lens, lens.project(pair[0]), lens.project(pair[1]))
				}
			}
			this.stroke({colour: one.body.kind.foe ? RED : '#f2de2a', width: WEIGHT.fine})
			const bites =
				one.body.act.def.power > 0 &&
				Number.between(one.body.act.t, {maximum: one.body.act.def.bite[1], minimum: one.body.act.def.bite[0]})
			this.line(lens, lens.project(one.body.blade.root), lens.project(one.body.blade.tip))
			this.stroke(bites ? {colour: RED, width: 5} : {colour: `${WHITE}aa`, width: WEIGHT.fine})
		}
	}

	remove() {
		this.canvas.remove()
	}
}
