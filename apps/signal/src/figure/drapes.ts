import {Array, Number, Option, Predicate, Record, Result} from 'effect'

import {writeRotation} from './knots.ts'
import type {Knots} from './knots.ts'
import type {Look} from './looks.ts'
import {Paper} from './paper.ts'
import {Ribbon} from './ribbon.ts'
import {Capsule, Sheet} from './sheet.ts'
import {Strand} from './strand.ts'
import {Wake} from './wake.ts'

// What hangs and drifts on a body: its cloths, its ribbons and its loose pieces. Only looks; nothing here counts.
import {ROSTER} from '#figure/roster.ts'
import type {ActorPose} from '#render/cast.ts'
import type {Body} from '#rules/body.ts'
import {clamp, f32, larger, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'
import {WIND_UNIT} from '#rules/weather.ts'

// Seconds of a picture that counts, at most.
const LONGEST = 0.05
// Metres a second: of what goes beyond, in a flight, the cloth feels nothing and is carried along.
const PACE = 9
// Metres by which cloth stands off the body.
const OFF = 0.022
// How far each piece drifts on its own; nothing holds them to each other.
const LOOSE = [0.8, 0, 0.7, 0, 1, 0.6, 0.6, 0.45, 0.45, 0, 0, 0, 0, 0.35, 0.35, 0, 0, 0, 0, 0] as const
// Seconds into its fall at which a cage meets the ground.
const OUT = {die: 0.9, dieback: 0.55} as const
// Cloth and ribbons are purely visual: step at 60 Hz (30 Hz beyond 20 m) with at most 1 substep per frame
// so a slow frame or thermal throttle never triggers a multi-substep Verlet spiral.
const CLOTH_STEP = 1 / 60

// The light in a cage. From the deadly blow on it sinks and comes back twice, never more: quick flashes hurt some eyes.
function burns(body: Body) {
	const end = body.act.name === 'die' || body.act.name === 'dieback' ? OUT[body.act.name] : 0
	if (end === 0) return body.dead ? 0 : 1
	const share = body.act.t / end
	return share >= 1 ? 0 : (1 - 0.5 * share) * (0.55 + 0.45 * Math.cos(share * 4 * Math.PI))
}

class Drift {
	readonly off = new Vec()
	private readonly before = new Vec()
	private first = true
	private readonly speed = new Vec()
	private readonly was = new Vec()

	carry(x: number, y: number, z: number) {
		this.before.put(this.before.x + x, this.before.y + y, this.before.z + z)
	}

	step(at: Vec, loose: number, dt: number) {
		const invDt = 1 / dt
		const drag = 0.3 * loose
		if (this.first) {
			this.was.put(0, 0, 0)
			this.speed.x += (-this.off.x * 420 - this.speed.x * 14) * dt
			this.speed.y += (-this.off.y * 420 - this.speed.y * 14) * dt
			this.speed.z += (-this.off.z * 420 - this.speed.z * 14) * dt
		} else {
			const vx = (at.x - this.before.x) * invDt
			const vy = (at.y - this.before.y) * invDt
			const vz = (at.z - this.before.z) * invDt
			const px = clamp((vx - this.was.x) * invDt, -140, 140)
			const py = clamp((vy - this.was.y) * invDt, -140, 140)
			const pz = clamp((vz - this.was.z) * invDt, -140, 140)
			this.was.put(vx, vy, vz)
			this.speed.x += (-this.off.x * 420 - this.speed.x * 14 - px * drag) * dt
			this.speed.y += (-this.off.y * 420 - this.speed.y * 14 - py * drag) * dt
			this.speed.z += (-this.off.z * 420 - this.speed.z * 14 - pz * drag) * dt
		}
		this.off.put(
			clamp(this.off.x + this.speed.x * dt, -0.1, 0.1),
			clamp(this.off.y + this.speed.y * dt, -0.1, 0.1),
			clamp(this.off.z + this.speed.z * dt, -0.1, 0.1)
		)
		this.before.set(at)
		this.first = false
	}
}

type ActiveDrift = {readonly drift: Drift; readonly index: number; readonly loose: number}

export class Drapes {
	readonly pose: ActorPose
	private readonly air: {doze: number; dt: number; slack: number; time: number; readonly wind: Vec}
	private body: Body
	private readonly capsules: readonly Capsule[] = Array.makeBy(11, () => new Capsule())
	private readonly copies: readonly Strand[]
	private readonly drawnLine: [number, number, number, number] = [0, 0, 0.47, -0.025]
	private readonly drifts: readonly Drift[] = Array.map(LOOSE, () => new Drift())
	private readonly hasCage: boolean
	private readonly laid = new Vec()
	private least = 0
	// Seconds lived that the cloth has not: one step at once, or it would hang nowhere in its first picture.
	private lived = CLOTH_STEP
	private readonly look: Look
	private readonly looseDrifts: readonly ActiveDrift[]
	private readonly mantle: Option.Option<Sheet>
	private readonly parts: readonly Knots[]
	private readonly ribbons: readonly Ribbon[]
	private readonly contacts = Array.map(LOOSE, () => new Vec())
	private readonly rot = new Float32Array(9)
	private readonly sheetList: readonly Sheet[]
	private sleep = 0
	private readonly tearLine: [number, number, number] = [0, 1, 0]
	private time = 0
	private readonly was = new Vec()
	private readonly lastPose = new Vec()
	private readonly way = new Vec()
	private readonly wind = new Vec()

	constructor(body: Body) {
		this.body = body
		this.look = ROSTER[body.kind.name].look
		this.hasCage = Option.isSome(this.look.cage)
		const sheets = Record.map(this.look.cuts, cut => (body.kind.glides ? new Paper(cut, body) : new Sheet(cut)))
		this.sheetList = Record.values(sheets)
		this.mantle = Option.fromUndefinedOr(sheets['mantle'])
		this.ribbons = Array.map(this.look.bands, band => new Ribbon(band))
		this.parts = [...this.sheetList, ...this.ribbons]
		this.was.set(body.rig.pelvis.at)
		this.lastPose.set(this.was)
		this.air = {doze: 0, dt: CLOTH_STEP, slack: 0, time: this.time, wind: this.wind}
		const cloth = Record.map(sheets, sheet => new Float32Array(sheet.points.length))
		const ribbons = Array.map(this.ribbons, ribbon => ({
			name: ribbon.band.name,
			points: new Float32Array(ribbon.points.length),
			width: ribbon.width
		}))
		this.pose = {
			cloth,
			colour: -1,
			frost: 0,

			ink: 0,
			light: 0,
			line: body.rig.build.weapon.claw ? Option.some(this.drawnLine) : Option.none(),
			pieces: new Float32Array(LOOSE.length * 12),
			ribbons,
			soaked: 0,
			tear: body.kind.glides ? Option.some(this.tearLine) : Option.none(),
			wake: body.kind.name === 'hero' ? Option.some(new Wake()) : Option.none()
		}
		this.copies = [
			...Array.flatMap(Record.toEntries(sheets), entry => {
				const [name, sheet] = entry
				const out = cloth[name]
				const cut = this.look.cuts[name]
				return Predicate.isUndefined(out) || Predicate.isUndefined(cut)
					? []
					: Strand.sheet(sheet.points, out, cut, {paper: body.kind.glides})
			}),
			...Array.map(this.ribbons, (ribbon, nth) =>
				Strand.ribbon(ribbon.points, ribbons[nth]?.points ?? new Float32Array(0), ribbon.band, this.look.joints)
			)
		]
		this.looseDrifts = Array.filterMap(LOOSE, (loose, index) => {
			const drift = this.drifts[index]
			return loose > 0 && Predicate.isNotUndefined(drift) ? Result.succeed({drift, index, loose}) : Result.failVoid
		})
	}

	wornBy(body: Body) {
		this.body = body
		this.lived = CLOTH_STEP
		return this
	}

	// `body` seconds went by for the body and `picture` for the eye. Decoupled from 120 Hz combat ticks:
	// advances at most one visual Verlet step per frame so thermal throttling cannot spiral.
	advance(
		body: number,
		picture: number,
		options: {readonly calm?: boolean; readonly far?: boolean; readonly pressure: number; readonly time: number}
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
		this.stream(dt, this.lastPose, this.drifts)
		for (const item of this.looseDrifts) {
			const bone = this.body.rig.bones[item.index]
			if (Predicate.isNotUndefined(bone)) item.drift.step(bone.at, item.loose, dt)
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
		Option.getOrUndefined(this.pose.wake)?.step(this.body.rig.head, this.air, options)
		for (const sheet of this.sheetList) sheet.step(this.body.rig, this.capsules, this.air)
		for (const ribbon of this.ribbons) ribbon.step(this.body, this.air)
	}

	// In a long frame a loose tail cannot catch up if its tie travels farther than a knot can follow: it is carried
	// the rest, and so are the loose pieces.
	private stream(dt: number, before: Vec, parts: readonly (Knots | Drift)[]) {
		this.way.difference(this.body.rig.pelvis.at, before)
		before.set(this.body.rig.pelvis.at)
		const share = 1 - smaller(1, (PACE * dt) / larger(this.way.length(), 1e-6))
		const x = this.way.x * share
		const y = this.way.y * share
		const z = this.way.z * share
		if (x === 0 && y === 0 && z === 0) return
		for (const part of parts) part.carry(x, y, z)
	}

	private lay() {
		const loop = {index: 0}
		while (loop.index < this.body.rig.solids.length) {
			const part = this.body.rig.solids[loop.index]
			const capsule = this.capsules[loop.index]
			if (Predicate.isNotUndefined(part) && Predicate.isNotUndefined(capsule)) {
				capsule.lay(part.a, part.b, part.radius + OFF)
			}
			loop.index += 1
		}
		this.limb(8, 5, 7, 0.07)
		this.limb(9, 6, 8, 0.07)
		this.limb(10, 5, 6, this.look.shoulders)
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
	show(
		shift: {readonly x: number; readonly y: number; readonly z: number},
		options: {readonly calm: boolean},
		support = Option.none<DataView>()
	) {
		this.placePieces(shift)
		Option.map(support, points => this.support(points))
		for (const copy of this.copies) copy.copy(this.pose.pieces, shift)
		this.pose.light = this.hasCage ? burns(this.body) : 0
		// The hand that draws starts anew five times a second.
		if (this.body.rig.build.weapon.claw) {
			this.drawnLine[0] = options.calm ? 0 : Math.floor(this.time * 5) % 997
			this.drawnLine[1] = this.body.drawn.paper
		}
		if (this.body.kind.glides) {
			this.tearLine[0] = this.body.tear.rip
			this.tearLine[2] = options.calm ? 0 : this.time
		}
		return this.pose
	}

	// Collision capsules miss projecting toes, cuffs and the Door. Test the
	// same rigid points as the skin pass and move each piece as a whole,
	// before copying its seams. Never feed a visual correction back to play.
	private support(points: DataView) {
		const pieces = this.pose.pieces
		Array.forEach(this.contacts, contact => {
			contact.put(0, Infinity, 0)
		})
		const point = new Vec()
		function at(j: number, x: number, y: number, z: number) {
			return f32(pieces, j) * x + f32(pieces, Number.increment(j)) * y + f32(pieces, j + 2) * z + f32(pieces, j + 3)
		}
		const cursor = {i: 0}
		while (cursor.i < points.byteLength) {
			const i = cursor.i
			cursor.i += 24
			const kind = points.getUint8(i + 21)
			if (kind >= 2) {
				const bone = points.getUint8(i + 20)
				const x = points.getFloat32(i, true)
				const y = points.getFloat32(i + 4, true)
				const z = points.getFloat32(i + 8, true)
				const row = bone * 12
				point.put(at(row, x, y, z), at(row + 4, x, y, z), at(row + 8, x, y, z))
				const contact = this.contacts[bone]
				point.y -= kind === 3 ? 0.033 : 0.005
				if (
					Predicate.isNotUndefined(contact) &&
					point.y - this.body.rig.low(point) < contact.y - this.body.rig.low(contact)
				) {
					contact.set(point)
				}
			}
		}
		Array.forEach(this.contacts, (contact, bone) => {
			if (contact.y === Infinity) return
			const y = bone * 12 + 7
			const floor = this.body.ground.beneath(contact.x, contact.z)
			pieces[y] = f32(pieces, y) + larger(0, floor - contact.y)
		})
	}

	private placePieces(shift: {readonly x: number; readonly y: number; readonly z: number}) {
		const loop = {index: 0}
		while (loop.index < LOOSE.length) {
			const bone = this.body.rig.bones[loop.index]
			const joint = this.look.joints[loop.index]
			const off = this.drifts[loop.index]?.off
			if (Predicate.isNotUndefined(bone) && Predicate.isNotUndefined(joint) && Predicate.isNotUndefined(off)) {
				writeRotation(bone.turn, this.rot)
				const j0 = joint[0] ?? 0
				const j1 = joint[1] ?? 0
				const j2 = joint[2] ?? 0
				const base = loop.index * 12
				this.pose.pieces[base] = f32(this.rot, 0)
				this.pose.pieces[Number.increment(base)] = f32(this.rot, 1)
				this.pose.pieces[base + 2] = f32(this.rot, 2)
				this.pose.pieces[base + 3] =
					bone.at.x + off.x + shift.x - f32(this.rot, 0) * j0 - f32(this.rot, 1) * j1 - f32(this.rot, 2) * j2
				this.pose.pieces[base + 4] = f32(this.rot, 3)
				this.pose.pieces[base + 5] = f32(this.rot, 4)
				this.pose.pieces[base + 6] = f32(this.rot, 5)
				this.pose.pieces[base + 7] =
					bone.at.y + off.y + shift.y - f32(this.rot, 3) * j0 - f32(this.rot, 4) * j1 - f32(this.rot, 5) * j2
				this.pose.pieces[base + 8] = f32(this.rot, 6)
				this.pose.pieces[base + 9] = f32(this.rot, 7)
				this.pose.pieces[base + 10] = f32(this.rot, 8)
				this.pose.pieces[base + 11] =
					bone.at.z + off.z + shift.z - f32(this.rot, 6) * j0 - f32(this.rot, 7) * j1 - f32(this.rot, 8) * j2
			}
			loop.index += 1
		}
	}
}
