import {Array, Number, Option, Predicate, Record} from 'effect'

import {writeRotation} from './knots.ts'
import type {Knots} from './knots.ts'
import type {Look} from './looks.ts'
import {Paper} from './paper.ts'
import {Pose} from './pose.ts'
import {Ribbon} from './ribbon.ts'
import type {Shy} from './ribbon.ts'
import {Capsule, Sheet} from './sheet.ts'
import {Strand} from './strand.ts'
import {Wake} from './wake.ts'

// What hangs and drifts on a body: its cloths, its ribbons and its loose pieces. Only looks; nothing here counts.
import {ROSTER} from '#figure/roster.ts'
import type {Body} from '#rules/body.ts'
import {clamp, f32, larger, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'
import {WIND_UNIT} from '#rules/weather.ts'

// Seconds of a picture that counts, at most.
const LONGEST = 0.05
// Metres a second: of what goes beyond, in a flight, the cloth feels nothing and is carried along.
const PACE = 9
// Metres a second of a fall or a jump that a ribbon feels: with more its loose end stands up like a pole.
const LIFT = 1.3
// Metres by which cloth stands off the body.
const OFF = 0.022
// Metres by which cloth stands off the middle of a blade.
const BLADE = 0.13
// How far each piece drifts on its own; nothing holds them to each other.
const LOOSE = [0.8, 0, 0.7, 0, 1, 0.6, 0.6, 0.45, 0.45, 0, 0, 0, 0, 0.35, 0.35, 0, 0, 0, 0, 0] as const
// Cloth and ribbons are purely visual: step at 60 Hz (30 Hz beyond 20 m) with at most 1 substep per frame
// so a slow frame or thermal throttle never triggers a multi-substep Verlet spiral.
const CLOTH_STEP = 1 / 60

// The light in a cage. From the deadly blow on it sinks and comes back twice, never more: quick flashes hurt some eyes.
function burns(body: Body) {
	if (body.act.def.ends === Infinity) return body.dead ? 0 : 1
	const share = body.act.t / body.act.def.ends
	return share >= 1 ? 0 : (1 - 0.5 * share) * (0.55 + 0.45 * Math.cos(share * 4 * Math.PI))
}

function held(at: Vec, most: number) {
	at.put(clamp(at.x, -most, most), clamp(at.y, -most, most), clamp(at.z, -most, most))
}

// One piece of the body, drawn round its own joint and a little off its bone.
class Piece {
	readonly index: number
	readonly loose: number
	readonly joint: Vec
	readonly off = new Vec()
	private readonly before = new Vec()
	private first = true
	private readonly push = new Vec()
	private readonly speed = new Vec()
	private readonly was = new Vec()

	constructor(index: number, loose: number, joint: Vec) {
		this.index = index
		this.loose = loose
		this.joint = joint
	}

	carry(x: number, y: number, z: number) {
		this.before.put(this.before.x + x, this.before.y + y, this.before.z + z)
	}

	step(at: Vec, dt: number) {
		if (this.first) this.before.set(at)
		this.first = false
		this.push.set(this.was)
		this.was.difference(at, this.before).scale(1 / dt)
		this.before.set(at)
		this.push.difference(this.was, this.push).scale(1 / dt)
		held(this.push, 140)
		this.speed
			.scale(1 - 14 * dt)
			.add(this.off, -420 * dt)
			.add(this.push, -0.3 * this.loose * dt)
		held(this.off.add(this.speed, dt), 0.1)
	}
}

export class Drapes {
	readonly pose: Pose
	private readonly air: {doze: number; dt: number; slack: number; time: number; readonly wind: Vec}
	private body: Body
	private readonly capsules: readonly Capsule[] = Array.makeBy(12, () => new Capsule())
	private readonly copies: readonly Strand[]
	private readonly hasCage: boolean
	private readonly edge = new Vec()
	private readonly hilt = new Vec()
	private readonly laid = new Vec()
	private least = 0
	// Seconds lived that the cloth has not: one step at once, or it would hang nowhere in its first picture.
	private lived = CLOTH_STEP
	private pinned = false
	private readonly look: Look
	private readonly pieces: readonly Piece[]
	private readonly mantle: Option.Option<Sheet>
	private readonly parts: readonly Knots[]
	private readonly ribbons: readonly Ribbon[]
	private readonly sheetList: readonly Sheet[]
	private readonly shy: readonly Shy[]
	private sleep = 0
	private time = 0
	private readonly was = new Vec()
	private readonly lastPose = new Vec()
	private readonly wake: Option.Option<Wake>
	private readonly way = new Vec()
	private readonly wind = new Vec()

	constructor(body: Body) {
		this.body = body
		this.look = ROSTER[body.kind.name].look
		this.hasCage = Option.isSome(this.look.cage)
		const sheets = Record.map(this.look.cuts, cut => (body.kind.glides ? new Paper(cut, body) : new Sheet(cut)))
		this.sheetList = Record.values(sheets)
		this.mantle = Option.fromUndefinedOr(sheets['mantle'])
		// What hangs loose comes out between the two: under the cape and over the skirt.
		this.shy = Array.getSomes([
			Option.map(this.mantle, cloth => ({cloth, side: -1})),
			Option.map(Option.fromUndefinedOr(sheets['skirt']), cloth => ({cloth, side: 1}))
		])
		this.pose = new Pose(this.look, {stroked: !body.kind.foe})
		this.wake = body.kind.foe ? Option.none() : Option.some(new Wake())
		this.ribbons = Array.zipWith(this.look.bands, this.pose.bands, (band, out) => new Ribbon(band, out))
		this.parts = [...this.sheetList, ...this.ribbons]
		this.was.set(body.rig.pelvis.at)
		this.lastPose.set(this.was)
		this.air = {doze: 0, dt: CLOTH_STEP, slack: 0, time: this.time, wind: this.wind}
		if (body.rig.build.weapon.claw) this.pose.line.set([0, 0, 0.47, -0.025])
		if (body.kind.glides) this.pose.tear[1] = 1
		this.copies = [
			...Array.flatten(
				Array.zipWith(
					this.sheetList,
					Array.zip(Record.values(this.pose.cloth), Record.values(this.look.cuts)),
					(sheet, to) => Strand.sheet(sheet.points, to[0], to[1], {paper: body.kind.glides})
				)
			),
			...Array.zipWith(this.ribbons, this.pose.bands, (ribbon, out) =>
				Strand.ribbon(ribbon.points, out, ribbon.band, this.look.joints)
			)
		]
		this.pieces = Array.map(this.look.joints, (joint, index) => new Piece(index, LOOSE[index] ?? 0, new Vec(...joint)))
	}

	wornBy(body: Body) {
		this.body = body
		this.lived = CLOTH_STEP
		this.pinned = false
		return this
	}

	// `body` seconds went by for the body and `picture` for the eye. Decoupled from 120 Hz combat ticks:
	// advances at most one visual Verlet step per frame so thermal throttling cannot spiral.
	advance(
		body: number,
		picture: number,
		options: {
			readonly calm?: boolean
			readonly defer?: boolean
			readonly far?: boolean
			readonly pressure: number
			readonly time: number
		}
	) {
		// Only the visual cloth carries yesterday's weather. Melting snow wets
		// the hem, and the extra weight settles out over seconds, not one tick.
		const dtCloth = clamp(picture, 0, 0.25)
		const melt = smaller(this.pose.frost, dtCloth * 0.23 * (1 - this.body.snow))
		this.pose.frost = clamp(this.pose.frost - melt + dtCloth * 0.44 * this.body.snow)
		this.pose.soaked = clamp(
			larger(this.body.waterDepth * 1.6, this.pose.soaked + dtCloth * (this.body.wetness * 0.14 - 0.066) + melt * 0.77)
		)
		const step = options.far === true ? 1 / 30 : CLOTH_STEP
		// The hood, belt and shoulders ride the rig, not the slower cloth clock.
		if (body > 0) this.drift(smaller(body, step))
		this.lived += clamp(body, 0, LONGEST)
		// Cloth goes as fast as its body, and never quite stops.
		this.least = larger(this.least + 0.3 * picture, this.lived - step)
		this.lived = larger(this.lived, smaller(this.least, LONGEST))
		if (this.lived < step * 0.5) return 0
		// Interleave distant half steps. Never delay the first pose, a gust or
		// a full step. All elapsed time stays in the accumulator and the rig
		// still pins every seam in show(), including on the intervening frame.
		if (this.pinned && options.defer === true && this.body.gust === 0 && this.lived < step) return 0
		this.pinned = true
		const dt = clamp(this.lived, step * 0.5, step)
		// Cap accumulator remainder so slow frames never queue catch-up substeps.
		this.lived = smaller(larger(0, this.lived - dt), step * 0.5)
		this.least = smaller(larger(0, this.least - dt), step * 0.5)
		this.stream(dt, this.was, this.parts)
		this.lay()
		this.puff()
		this.rest(dt)
		const stepped = this.sleep < 1 ? 1 : 0
		if (stepped > 0) this.blow(dt, options)
		return stepped
	}

	private drift(dt: number) {
		this.stream(dt, this.lastPose, this.pieces)
		for (const piece of this.pieces) {
			const bone = this.body.rig.bones[piece.index]
			if (piece.loose > 0 && Predicate.isNotUndefined(bone)) piece.step(bone.at, dt)
		}
	}

	private blow(dt: number, options: {readonly calm?: boolean; readonly pressure: number; readonly time: number}) {
		this.time = options.calm === true ? 0 : options.time
		// The mantle carries momentum in the Verlet solver. The hood tip
		// follows a second time in Wake, rather than inventing another gust.
		const push = options.pressure * (1 - this.body.slack) * 6.3 * (1 - 0.45 * this.pose.soaked - 0.3 * this.pose.frost)
		this.wind.put(WIND_UNIT.x * push, 0.18 * push, WIND_UNIT.z * push)
		this.air.doze = this.sleep
		this.air.dt = dt
		this.air.slack = this.body.slack
		this.air.time = this.time
		Option.getOrUndefined(this.wake)?.step(this.body.rig.head, this.air, options)
		for (const sheet of this.sheetList) sheet.step(this.body.rig, this.capsules, this.air)
		for (const ribbon of this.ribbons) ribbon.step(this.body, this.air, this.shy)
	}

	// In a long frame a loose tail cannot catch up if its tie travels farther than a knot can follow: it is carried
	// the rest, and so are the loose pieces.
	private stream(dt: number, before: Vec, parts: readonly (Knots | Piece)[]) {
		this.way.difference(this.body.rig.pelvis.at, before)
		before.set(this.body.rig.pelvis.at)
		const share = 1 - smaller(1, (PACE * dt) / larger(this.way.length(), 1e-6))
		const x = this.way.x * share
		const y = this.way.y * share
		const z = this.way.z * share
		const most = LIFT * dt
		const lift = this.way.y - clamp(this.way.y, -most, most)
		if (share === 0 && lift === 0) return
		for (const part of parts) part.carry(x, part instanceof Ribbon ? lift : y, z)
	}

	private lay() {
		Array.forEach(this.body.rig.solids, (part, nth) => this.capsules[nth]?.lay(part.a, part.b, part.radius + OFF))
		this.limb(8, 5, 7, 0.07)
		this.limb(9, 6, 8, 0.07)
		this.limb(10, 5, 6, this.look.shoulders)
		// What he swings takes the cloth along.
		this.capsules[11]?.lay(
			this.body.rig.weapon.point(this.hilt, 0, this.body.rig.build.weapon.from, 0),
			this.body.rig.weapon.point(this.edge, 0, this.body.rig.build.weapon.to, 0),
			BLADE
		)
	}

	private limb(capsule: number, fromIndex: number, toIndex: number, radius: number) {
		const from = this.body.rig.bones[fromIndex]
		const to = this.body.rig.bones[toIndex]
		if (Predicate.isUndefined(from) || Predicate.isUndefined(to)) return
		this.capsules[capsule]?.lay(from.at, to.at, radius * this.body.k)
	}

	// A thumb has landed: the mantle answers in the same picture.
	private puff() {
		const push = this.body.gust * 0.012
		this.body.gust = 0
		if (push === 0) return
		const mantle = Option.getOrUndefined(this.mantle)
		if (Predicate.isNotUndefined(mantle)) {
			mantle.puff(Math.sin(this.body.yaw) * push, 0.6 * push, Math.cos(this.body.yaw) * push)
		}
	}

	// Lying cloth comes to rest.
	private rest(dt: number) {
		if (this.body.slack >= 1) {
			this.sleep = this.body.rig.pelvis.at.distance(this.laid) > 1e-5 ? 0 : smaller(1, this.sleep + dt)
		}
		if (this.body.slack === 0) this.sleep = 0
		this.laid.set(this.body.rig.pelvis.at)
	}

	// All of it as the look takes it, that far from where the body is.
	show(shift: Vec, options: {readonly calm: boolean}) {
		this.placePieces(shift)
		if (this.body.dead && this.body.kind.foe) this.contactPlane(shift)
		else this.pose.plane[1] = 0
		for (const copy of this.copies) copy.copy(this.pose.pieces, shift)
		Option.getOrUndefined(this.wake)?.write(this.pose.words)
		this.pose.shine(this.hasCage ? burns(this.body) : 0)
		this.trace(options)
		return this.pose
	}

	private trace(options: {readonly calm: boolean}) {
		// The hand that draws starts anew five times a second.
		if (this.body.rig.build.weapon.claw) {
			this.pose.line[0] = options.calm ? 0 : Math.floor(this.time * 5) % 997
			this.pose.line[1] = this.body.drawn.paper
		}
		if (this.body.kind.glides) {
			this.pose.tear[0] = this.body.tear.rip
			this.pose.tear[2] = options.calm ? 0 : this.time
		}
	}

	// The gait smooths the gradient for walking. Recover the actual grade on
	// continuous slopes; keep the fitted slope across a step or ledge.
	private contactPlane(shift: Vec) {
		const x = this.body.place.x
		const z = this.body.place.z
		const floor = this.body.ground.beneath(x, z)
		const grade = (dx: number, dz: number, fitted: number) => {
			const a = this.body.ground.beneath(x + dx, z + dz)
			const b = this.body.ground.beneath(x - dx, z - dz)
			return Math.abs(a + b - 2 * floor) < 0.02 && Math.abs(a - b - fitted) < 0.04 ? a - b : fitted
		}
		const sx = grade(0.5, 0, this.body.rig.slope.x)
		const sz = grade(0, 0.5, this.body.rig.slope.z)
		const inv = 1 / Math.hypot(sx, 1, sz)
		this.pose.plane[0] = -sx * inv
		this.pose.plane[1] = inv
		this.pose.plane[2] = -sz * inv
		this.pose.plane[3] = (this.body.rig.ground + shift.y - sx * (x + shift.x) - sz * (z + shift.z)) * inv
	}

	private placePieces(shift: Vec) {
		for (const piece of this.pieces) {
			const bone = this.body.rig.bones[piece.index]
			if (Predicate.isUndefined(bone)) return
			const at = piece.index * 12
			const out: Float32Array = this.pose.pieces
			const x: number = piece.joint.x
			const y: number = piece.joint.y
			const z: number = piece.joint.z
			writeRotation(bone.turn, out, at)
			out[at + 3] =
				bone.at.x + piece.off.x + shift.x - f32(out, at) * x - f32(out, Number.increment(at)) * y - f32(out, at + 2) * z
			out[at + 7] =
				bone.at.y + piece.off.y + shift.y - f32(out, at + 4) * x - f32(out, at + 5) * y - f32(out, at + 6) * z
			out[at + 11] =
				bone.at.z + piece.off.z + shift.z - f32(out, at + 8) * x - f32(out, at + 9) * y - f32(out, at + 10) * z
		}
	}
}
