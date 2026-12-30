// The rules made visible: what stops a body, how wide everybody is, and the blade where it bites.
import {Array, Number, Option, Predicate} from 'effect'

import type {Edges} from '#hands/glass.ts'
import {Lens} from '#hands/lens.ts'
import type {Standing} from '#hands/subject.ts'
import {INK, WEIGHT, WHITE} from '#menu/ink.ts'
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

function material(solid: Solid) {
	// Lagoon stores its wide limestone stacks as cylinders too.
	return solid.prop ||
		solid.name === 'lantern' ||
		(solid.radius > 0 && (solid.name !== 'post' || solid.y1 - solid.y0 > 7 * solid.radius))
		? TRUNK
		: STONE
}

export class Shapes {
	readonly canvas = document.createElement('canvas')
	private readonly g = this.canvas.getContext('2d')
	private readonly remote = new WeakMap<
		Standing['body'],
		{readonly root: Vec; readonly time: number; readonly tip: Vec}
	>()
	private readonly shade = this.g?.fill.bind(this.g)

	constructor() {
		this.canvas.id = 'shapes'
		document.getElementById('sheet')?.before(this.canvas)
	}

	clear() {
		this.canvas.width = 0
	}

	draw(
		session: FriendsSession,
		land: Land,
		at: {readonly x: number; readonly z: number},
		edges: Edges,
		view: Float32Array<ArrayBuffer>
	) {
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
		this.solids(lens, land.near(at.x, at.z, 12))
		const g = this.g
		if (Predicate.isNull(g)) return

		const local = Option.getOrUndefined(land.country)?.ringsNear(at.x, at.z) ?? []
		for (const ring of [...land.rings, ...Array.map(local, entry => entry.ring)]) {
			const p = lens.project(ring.at)
			if (Number.between(p.far, {maximum: 30, minimum: 0.1})) {
				g.beginPath()
				g.arc(p.x, p.y, 9, 0, Math.PI * 2)
				g.fillStyle = `${ANCHOR}66`
				this.shade?.()
				g.strokeStyle = INK
				g.lineWidth = 5
				g.stroke()
				this.stroke({colour: ANCHOR, width: 3})
			}
		}
		this.paint(session, lens)
	}

	private solids(lens: Lens, solids: readonly Solid[]) {
		if (Predicate.isNull(this.g)) return
		this.g.lineJoin = 'round'
		// Paint each material once: overlapping limestone posts must not
		// build up to a solid curtain when looking along the shore.
		const clip = planes(lens.view)
		for (const tint of [STONE, TRUNK]) {
			const faces = new Path2D()
			this.g.beginPath()
			for (const solid of solids) {
				if (material(solid) === tint && visible(solid, clip)) {
					this.box(lens, solid, faces)
				}
			}
			this.g.fillStyle = `${tint}28`
			this.shade?.(faces)
			this.stroke({colour: `${tint}bd`, width: 1.35})
		}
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
			if (
				low.far > 0.05 &&
				high.far > 0.05 &&
				last.low.far > 0.05 &&
				last.high.far > 0.05 &&
				(low.x - last.low.x) * (high.y - low.y) > (low.y - last.low.y) * (high.x - low.x)
			) {
				faces.moveTo(last.low.x, last.low.y)
				faces.lineTo(low.x, low.y)
				faces.lineTo(high.x, high.y)
				faces.lineTo(last.high.x, last.high.y)
				faces.closePath()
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

	private paint(session: FriendsSession, lens: Lens) {
		Array.forEach(session.standing(), one => {
			if (Predicate.isNull(this.g)) return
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
			this.shade?.(hull)
			this.g.strokeStyle = INK
			this.g.lineWidth = 4
			this.g.stroke(hull)
			this.g.strokeStyle = colour
			this.g.lineWidth = 2
			this.g.stroke(hull)
			const bites = one.body.fast > 0
			const edge = this.edge(one)
			const root = lens.project(edge.root)
			const tip = lens.project(edge.tip)
			this.g.beginPath()
			if (bites) {
				const before = lens.project(edge.before)
				const grip = lens.project(edge.grip)
				if (before.far > 0.05 && grip.far > 0.05 && root.far > 0.05 && tip.far > 0.05) {
					this.g.moveTo(grip.x, grip.y)
					this.g.lineTo(before.x, before.y)
					this.g.lineTo(tip.x, tip.y)
					this.g.lineTo(root.x, root.y)
					this.g.closePath()
					this.g.fillStyle = `${HIT}99`
					this.shade?.()
					this.stroke({colour: HIT, width: 2})
				}
			}
			this.line(lens, root, tip)
			this.stroke(bites ? {colour: HIT, width: 6} : {colour: `${WHITE}aa`, width: WEIGHT.fine})
		})
	}

	remove() {
		this.canvas.remove()
	}
}
