// Where he and his friends are: an arrow for him, a pin for whoever is on the page and a bearing at its edge for the rest.
import {Array, Function, Number, Option, Schema, pipe} from 'effect'

import type {View} from './navigation.ts'
import type {Footprint} from './trail.ts'

import {dyesOf} from '#figure/dyes.ts'
import type {Standing} from '#hands/subject.ts'
import type {Roster} from '#lobby/client.ts'
import {INK, RED, SEPIA, WHITE} from '#menu/ink.ts'
import {canvasOf} from '#menu/pen.ts'
import type {Pen} from '#menu/pen.ts'
import {clamp, larger} from '#rules/math.ts'
import {FRIENDS} from '#rules/wire.ts'

type Pin = {readonly at: Footprint; readonly colour: number; readonly yaw: number}

// Keep bearings on their edge, clear of the compass, ruler and controls.
// A group beyond the horizon fans out without changing any heading.
function margin(x: number, z: number, used: readonly Footprint[]) {
	const side = Math.abs(x) >= innerWidth / 2 - 25
	const limit = side ? innerHeight / 2 : innerWidth / 2
	const low = -limit + (side ? 100 : 80)
	const high = limit - (side ? 76 : 78)
	const from = clamp(side ? z : x, low, high)
	return pipe(
		Array.range(0, used.length * 2),
		Array.map(n => from + Math.ceil(n / 2) * (n % 2 === 0 ? 22 : -22)),
		Array.filter(Number.between({maximum: high, minimum: low})),
		Array.map(along => (side ? {x, z: along} : {x: along, z})),
		Array.findFirst(spot => !Array.some(used, other => Math.hypot(spot.x - other.x, spot.z - other.z) < 21)),
		Option.getOrElse(() => ({x, z}))
	)
}

// What stands for whom: he himself, somebody on the page, or somebody beyond its edge.
type Mark = typeof Mark.Type
const Mark = Schema.Literals(['bearing', 'me', 'pin'])
const OUTLINES = {
	bearing: g => {
		g.moveTo(11, 23)
		g.lineTo(20, 13)
		g.lineTo(29, 23)
		g.lineTo(20, 20)
	},
	me: g => {
		g.moveTo(20, 5)
		g.lineTo(31, 32)
		g.lineTo(20, 27)
		g.lineTo(9, 33)
	},
	pin: g => {
		g.moveTo(20, 21)
		g.bezierCurveTo(0, -2, 40, -2, 20, 21)
	}
} satisfies Record<Mark, (g: CanvasRenderingContext2D) => void>

function paint(pen: Pen, mark: Mark, fill: string) {
	const g: CanvasRenderingContext2D = pen.g
	g.clearRect(0, 0, 40, 40)
	g.beginPath()
	OUTLINES[mark](g)
	g.closePath()
	g.lineJoin = 'round'
	g.strokeStyle = WHITE
	g.lineWidth = 6
	g.stroke()
	g.strokeStyle = SEPIA
	g.lineWidth = 3.2
	g.stroke()
	g.fillStyle = fill
	// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Canvas path fill.
	g.fill()
	if (mark === 'me') {
		pen.line([20, 7, 20, 26, 10, 32], 2, '#903321')
		pen.line([20, 8, 29, 30], 2, '#ffbe82')
	}
	if (mark === 'pin') pen.line([17, 10, 20, 7, 23, 9], 1.8, WHITE)
}

function whereIs(nth: number, standing: readonly Standing[], roster: Option.Option<Roster>) {
	const visitor = Option.flatMap(roster, people =>
		Array.findFirst(people.visitors, one => one.slot === Number.decrement(nth))
	)
	if (nth !== 0 && Option.isNone(visitor)) return Option.none<Pin>()
	return pipe(
		standing,
		Array.findFirst(one => one.nth === nth),
		Option.map(one => ({at: {x: one.at.x, z: one.at.z}, colour: one.colour, yaw: one.body.yaw})),
		Option.orElse(() =>
			pipe(
				Option.all({roster, visitor}),
				Option.flatMap(both => Array.findFirst(both.roster.pins(), pin => pin.visit === both.visitor.visit)),
				Option.map(pin => ({at: {x: pin.x, z: pin.z}, colour: pin.colour, yaw: 0}))
			)
		),
		Option.filter(pin => pin.colour >= 0)
	)
}

export class Pins {
	private readonly margins = Array.empty<Footprint>()
	private readonly pens = Array.makeBy(Number.increment(FRIENDS), () => canvasOf(40, 40))
	// What the next pin has to stay clear of.
	private readonly placed = Array.empty<Footprint>()

	get nodes() {
		return Array.map(this.pens, pen => pen.g.canvas)
	}

	// He comes first, then the seals, and his friends keep clear of both.
	show(standing: readonly Standing[], roster: Option.Option<Roster>, view: View, seals: readonly Footprint[]) {
		this.placed.length = 0
		this.margins.length = 0
		Array.forEach(this.pens, (pen, nth) => {
			if (nth === 1) for (const seal of seals) this.placed[this.placed.length] = seal
			const pin = whereIs(nth, standing, roster)
			const node: HTMLCanvasElement = pen.g.canvas
			if (node.hidden !== Option.isNone(pin)) node.hidden = Option.isNone(pin)
			Option.map(pin, one => {
				this.place(pen, nth, one, {x: (one.at.x - view.x) * view.scale, z: (one.at.z - view.z) * view.scale})
			})
		})
	}

	// Keep the pin tip anchored even at a crowded landing.
	private bearing(point: Footprint) {
		return pipe(
			Array.map([0, 2, -2, Math.PI, 1, -1], turn => ({
				head: {x: point.x + Math.sin(turn) * 12, z: point.z - Math.cos(turn) * 12},
				turn
			})),
			Array.findFirst(
				one => !Array.some(this.placed, other => Math.hypot(one.head.x - other.x, one.head.z - other.z) < 20)
			),
			Option.map(one => {
				this.placed[this.placed.length] = one.head
				return one.turn
			}),
			Option.getOrElse(Function.constant(0))
		)
	}

	// Where on the paper, turned which way and as what.
	private lay(nth: number, pin: Pin, off: Footprint) {
		if (nth === 0) {
			this.placed[this.placed.length] = off
			return {angle: Math.PI - pin.yaw, mark: 'me' as const, point: off}
		}
		const edge = larger(Math.abs(off.x) / (innerWidth / 2 - 24), Math.abs(off.z) / (innerHeight / 2 - 26))
		if (edge <= 1) return {angle: this.bearing(off), mark: 'pin' as const, point: off}
		const point = margin(off.x / edge, off.z / edge, this.margins)
		this.margins[this.margins.length] = point
		return {angle: Math.atan2(off.x, -off.z), mark: 'bearing' as const, point}
	}

	private place(pen: Pen, nth: number, pin: Pin, off: Footprint) {
		const canvas: HTMLCanvasElement = pen.g.canvas
		const laid = this.lay(nth, pin, off)
		const left = innerWidth / 2 + laid.point.x - 20
		const top = innerHeight / 2 + laid.point.z - 20
		canvas.style.transform = `translate(${left}px,${top}px) rotate(${laid.angle}rad)`
		const dye = `${pin.colour}:${laid.mark}`
		if (canvas.dataset['dye'] === dye) return
		canvas.dataset['dye'] = dye
		pen.reset(37 + nth)
		const cloak = Option.match(dyesOf(pin.colour), {onNone: () => INK, onSome: dyes => `#${dyes.main.toString(16)}`})
		paint(pen, laid.mark, nth === 0 ? RED : cloak)
	}
}
