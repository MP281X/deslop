// The rules made visible: what stops a body, how wide everybody is, and the blade where it bites.
import {Array, Number, Option, Predicate} from 'effect'

import type {Edges} from '#hands/glass.ts'
import type {Lens, Seen} from '#hands/lens.ts'
import type {Standing} from '#hands/subject.ts'
import {INK, WEIGHT, WHITE} from '#menu/ink.ts'
import {canvasOf} from '#menu/pen.ts'
import type {Land} from '#rules/land.ts'
import {BODY_RADIUS} from '#rules/land.ts'
import {f32, forRange, larger} from '#rules/math.ts'
import type {Solid} from '#rules/solid.ts'
import {Vec} from '#rules/vector.ts'
import type {FriendsSession} from '#stage/play.ts'

const STONE = '#299aff'
const TRUNK = '#15ec99'
const ANCHOR = '#ffb322'
const HIT = '#ff183d'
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
function clipped(from: Seen, to: Seen, lens: Lens) {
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

function material(solid: Solid) {
	// Lagoon stores its wide limestone stacks as cylinders too.
	return solid.prop ||
		solid.name === 'lantern' ||
		(solid.radius > 0 && (solid.name !== 'post' || solid.y1 - solid.y0 > 7 * solid.radius))
		? TRUNK
		: STONE
}

function ahead(corners: readonly Seen[]) {
	return Array.every(corners, corner => corner.far > 0.05)
}

function beyond(a: number, b: number, end: number) {
	return (a < 0 && b < 0) || (a > end && b > end)
}

function outline(path: CanvasPath, corners: readonly Seen[]) {
	Array.forEach(corners, (corner, nth) => {
		// After a closed face a line would start at its first corner.
		if (nth === 0) path.moveTo(corner.x, corner.y)
		else path.lineTo(corner.x, corner.y)
	})
	path.closePath()
}

export class Shapes {
	private readonly g: CanvasRenderingContext2D = canvasOf(1, 1).g
	readonly canvas: HTMLCanvasElement = this.g.canvas
	private readonly remote = new WeakMap<
		Standing['body'],
		{readonly root: Vec; readonly time: number; readonly tip: Vec}
	>()
	private readonly shade = this.g.fill.bind(this.g)

	constructor() {
		this.canvas.id = 'shapes'
		document.getElementById('sheet')?.before(this.canvas)
	}

	clear() {
		this.canvas.width = 0
	}

	private fit(edges: Edges) {
		const width = Math.floor(edges.wide * devicePixelRatio)
		const height = Math.floor(edges.high * devicePixelRatio)
		if (this.canvas.width !== width || this.canvas.height !== height) {
			this.canvas.width = width
			this.canvas.height = height
			this.g.scale(devicePixelRatio, devicePixelRatio)
		} else {
			this.g.clearRect(0, 0, edges.wide, edges.high)
		}
	}

	draw(session: FriendsSession, land: Land, at: {readonly x: number; readonly z: number}, lens: Lens) {
		this.fit(lens)
		this.solids(lens, land.near(at.x, at.z, 12))
		const local = Option.getOrUndefined(land.country)?.ringsNear(at.x, at.z) ?? []
		for (const ring of [...land.rings, ...Array.map(local, entry => entry.ring)]) {
			const p = lens.project(ring.at)
			if (Number.between(p.far, {maximum: 30, minimum: 0.1})) this.anchor(p)
		}
		Array.forEach(session.standing(), one => {
			this.paint(one, lens)
		})
	}

	private anchor(p: Seen) {
		this.g.beginPath()
		this.g.arc(p.x, p.y, 9, 0, Math.PI * 2)
		this.g.fillStyle = `${ANCHOR}66`
		this.shade()
		this.g.strokeStyle = INK
		this.g.lineWidth = 5
		this.g.stroke()
		this.stroke({colour: ANCHOR, width: 3})
	}

	private solids(lens: Lens, solids: readonly Solid[]) {
		this.g.lineJoin = 'round'
		// Paint each material once: overlapping limestone posts must not
		// build up to a solid curtain when looking along the shore.
		const clip = planes(lens.view)
		for (const tint of [STONE, TRUNK]) {
			const faces = new Path2D()
			this.g.beginPath()
			const seen = Array.filter(solids, solid => material(solid) === tint && visible(solid, clip))
			for (const solid of seen) this.box(lens, solid, faces)
			this.g.fillStyle = `${tint}28`
			this.shade(faces)
			this.stroke({colour: `${tint}bd`, width: 1.35})
		}
	}
	private stroke(look: {readonly colour: string; readonly width: number}) {
		this.g.strokeStyle = look.colour
		this.g.lineWidth = look.width
		this.g.stroke()
		this.g.beginPath()
	}

	private line(lens: Lens, a: Seen, b: Seen) {
		if (a.far < 0.05 && b.far < 0.05) return
		const from = a.far < 0.05 ? clipped(a, b, lens) : a
		const to = b.far < 0.05 ? clipped(b, a, lens) : b
		if (beyond(from.x, to.x, lens.wide) || beyond(from.y, to.y, lens.high)) return
		this.g.moveTo(from.x, from.y)
		this.g.lineTo(to.x, to.y)
	}

	private box(lens: Lens, solid: Solid, faces: Path2D) {
		const reach = lens.project(solid.centre).far - solid.far
		if (reach >= 12) return
		const segments = reach < 7 ? 20 : 8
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
			// Fill only front faces, never across a near-plane cut.
			const face = [last.low, low, high, last.high]
			if ((low.x - last.low.x) * (high.y - low.y) > (low.y - last.low.y) * (high.x - low.x) && ahead(face)) {
				outline(faces, face)
			}
			last.low = low
			last.high = high
		})
	}

	// Remote friends play interpolated weapon bones, not simulated blades.
	// Sweep between adjacent displayed poses without changing the fighter.
	private edge(one: Standing) {
		if (one.nth === 0 || one.body.kind.foe) {
			return {before: one.body.tipBefore, grip: one.body.rootBefore, root: one.body.blade.root, tip: one.body.blade.tip}
		}

		const root = one.body.rig.weapon.point(new Vec(), 0, one.body.rig.build.weapon.from, 0)
		const tip = one.body.rig.weapon.point(new Vec(), 0, one.body.rig.build.weapon.to, 0)
		const prior = this.remote.get(one.body)
		this.remote.set(one.body, {root, time: one.body.time, tip})
		if (Predicate.isUndefined(prior) || one.body.time - prior.time > 0.1 || prior.root.distance(root) > 2) {
			return {before: tip, grip: root, root, tip}
		}
		return {before: prior.tip, grip: prior.root, root, tip}
	}

	private paint(one: Standing, lens: Lens) {
		const colour = one.body.kind.foe ? '#fa77ff' : '#ffe431'
		const low = lens.project({x: one.at.x, y: one.at.y + BODY_RADIUS, z: one.at.z})
		const high = lens.project({x: one.at.x, y: one.at.y + 1.75 - BODY_RADIUS, z: one.at.z})
		if (low.far < 0.1 || high.far < 0.1) return
		const radius = (BODY_RADIUS * lens.wide * Math.hypot(f32(lens.view, 0), f32(lens.view, 8))) / (low.far + high.far)
		const hull = new Path2D()
		const angle = Math.atan2(high.y - low.y, high.x - low.x) + Math.PI / 2
		hull.arc(low.x, low.y, radius, angle, angle + Math.PI)
		hull.arc(high.x, high.y, radius, angle + Math.PI, angle + Math.PI * 2)
		hull.closePath()
		this.g.fillStyle = `${colour}32`
		this.shade(hull)
		this.g.strokeStyle = INK
		this.g.lineWidth = 4
		this.g.stroke(hull)
		this.g.strokeStyle = colour
		this.g.lineWidth = 2
		this.g.stroke(hull)
		const edge = this.edge(one)
		const root = lens.project(edge.root)
		const tip = lens.project(edge.tip)
		const bites = one.body.fast > 0
		this.g.beginPath()
		const swept = bites ? [lens.project(edge.grip), lens.project(edge.before), tip, root] : []
		if (bites && ahead(swept)) {
			outline(this.g, swept)
			this.g.fillStyle = `${HIT}99`
			this.shade()
			this.stroke({colour: HIT, width: 2})
		}
		this.line(lens, root, tip)
		this.stroke(bites ? {colour: HIT, width: 6} : {colour: `${WHITE}aa`, width: WEIGHT.fine})
	}

	remove() {
		this.canvas.remove()
	}
}
