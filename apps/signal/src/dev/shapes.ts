// The rules made visible: what stops a body, how wide everybody is, and the blade where it bites.
// Works identically in the live shared world and in the isolated Dev map.
import {Array, Number, Option, Predicate} from 'effect'

import type {Edges} from '#hands/glass.ts'
import {Lens} from '#hands/lens.ts'
import type {Spot} from '#hands/lens.ts'
import {BODY_RADIUS} from '#rules/land.ts'
import type {Solid} from '#rules/solid.ts'
import type {FriendsSession} from '#stage/play.ts'

// Metres round him in which it is drawn.
const NEAR = 9
const SIDES = 20
const SOLID = {colour: '#5aaaffcc', width: 1.2} as const
// The corners of a box, seen from above.
const ROUND = [
	[-1, -1],
	[1, -1],
	[1, 1],
	[-1, 1]
] as const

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
	private drawn = false

	constructor() {
		this.canvas.id = 'shapes'
		document.getElementById('sheet')?.before(this.canvas)
	}

	draw(session: FriendsSession, options: {readonly show: boolean}, edges: Edges, view: Float32Array<ArrayBuffer>) {
		if (this.drawn || options.show) {
			this.canvas.width = edges.wide * devicePixelRatio
			this.canvas.height = edges.high * devicePixelRatio
		}
		this.drawn = options.show
		if (!options.show) return
		this.g?.scale(devicePixelRatio, devicePixelRatio)
		this.paint(session, new Lens({...edges, corner: 0}, view))
	}

	private line(lens: Lens, ends: readonly [Spot, Spot], look: {readonly colour: string; readonly width: number}) {
		const a = lens.project(ends[0])
		const b = lens.project(ends[1])
		if (Predicate.isNull(this.g) || a.far < 0.2 || b.far < 0.2) return
		this.g.strokeStyle = look.colour
		this.g.lineWidth = look.width
		this.g.beginPath()
		this.g.moveTo(a.x, a.y)
		this.g.lineTo(b.x, b.y)
		this.g.stroke()
	}

	private box(lens: Lens, solid: Solid) {
		for (const nth of [0, 1, 2, 3]) {
			const low = cornerOf(solid, nth, solid.y0)
			const high = cornerOf(solid, nth, solid.y1)
			this.line(lens, [low, high], SOLID)
			this.line(lens, [low, cornerOf(solid, Number.increment(nth), solid.y0)], SOLID)
			this.line(lens, [high, cornerOf(solid, Number.increment(nth), solid.y1)], SOLID)
		}
	}

	private paint(session: FriendsSession, lens: Lens) {
		Option.map(session.player(), one => {
			for (const solid of one.land.near(one.me.place.x, one.me.place.z, NEAR)) this.box(lens, solid)
		})
		for (const one of session.standing()) {
			for (const high of [0.05, 1.7]) {
				const ring = Array.makeBy(Number.increment(SIDES), i => ({
					x: one.at.x + Math.cos((i / SIDES) * 2 * Math.PI) * BODY_RADIUS,
					y: one.at.y + high,
					z: one.at.z + Math.sin((i / SIDES) * 2 * Math.PI) * BODY_RADIUS
				}))
				for (const pair of Array.zip(ring, Array.drop(ring, 1))) {
					this.line(lens, pair, {colour: one.body.kind.foe ? '#ff6a4d' : '#f2de2a', width: 1.6})
				}
			}
			const bites =
				one.body.act.def.power > 0 &&
				Number.between(one.body.act.t, {maximum: one.body.act.def.bite[1], minimum: one.body.act.def.bite[0]})
			this.line(
				lens,
				[one.body.blade.root, one.body.blade.tip],
				bites ? {colour: '#ff2a1a', width: 5} : {colour: '#ffffffaa', width: 1.6}
			)
		}
	}

	remove() {
		this.canvas.remove()
	}
}
