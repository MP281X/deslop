// The Doorman's looks. A lock plate for a head, and you look right through its keyhole. He stands behind a red door; behind the small door in his own back it is bright, and a stair goes up. The rules say where every bone and the door are: here he is only dressed, so what is drawn is what hits.
import {Array, Function, Number, Option, Schema, Tuple} from 'effect'

import {Aside} from './aside.ts'
import {Cloth} from './cloth.ts'
import {Cut} from './cut.ts'
import {forged} from './forge.ts'
import type {Forged} from './forge.ts'
import {joint} from './joint.ts'
import type {JointRow} from './joint.ts'
import type {Actor, Puppet} from './puppet.ts'
import {carried} from './shell.ts'
import {pointing, standing, turned} from './skeleton.ts'

import {Mesh, Model, Pens} from '#looks/model.ts'
import {add, clamp, cross, damp, dot, len, mix, mul, sub, unit, wrap} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {HL, HW} from '#rules/pose.ts'
import type {BossBones} from '#rules/pose.ts'
import type {Doorman} from '#rules/sim.ts'
import {Chance} from '#shape/chance.ts'
import {HOME, Pile, placeBy, within} from '#shape/pile.ts'
import type {Frame} from '#shape/pile.ts'

const NONE: Vec3 = [0, 0, 0]
const UP: Vec3 = [0, 1, 0]
const COAT: Vec3 = [0.2, 0.18, 0.25]
const LINING: Vec3 = [0.62, 0.12, 0.07]
const LOUD: Vec3 = [1, 0.27, 0.09]
const SHINE: Vec3 = [1.5, 1.32, 0.95]
const COLUMNS = 15
const DEEP = 1.42
const ROOM = 0.032
const LINKS = [0, 1, 2, 3, 4, 5, 6, 7] as const
const PAIR = [0, 1] as const
// Which bone carries what: what he has twice or more stands in a row.
const BONES = {
	arms: [
		[9, 10, 11, 12],
		[13, 14, 15, 16]
	],
	case: 6,
	chest: 2,
	claw: 8,
	head: 0,
	hips: 5,
	leaf: 7,
	leafL: 3,
	leafR: 4,
	legs: [
		[17, 18, 19],
		[20, 21, 22]
	],
	links: 23,
	lintel: 1,
	skin: 31
} as const

const ARM = ['upper', 'fore', 'grip', 'fist'] as const
const LEG = ['thigh', 'shin', 'foot'] as const
const DEPTHS = [0, 0.2, 0.5, 0.85, 1.15, DEEP] as const

const PartName = Schema.Literals([
	'case',
	'chest',
	'claw',
	'fist',
	'foot',
	'fore',
	'grip',
	'head',
	'hips',
	'leaf',
	'leafL',
	'leafR',
	'link',
	'lintel',
	'shin',
	'thigh',
	'upper'
])

function hardPile(parts: Forged<typeof PartName.Type>) {
	const pile = new Pile(new Chance(5))
	function put(name: typeof PartName.Type, bone: number) {
		pile.hang = [0, 0, 0, -Number.increment(bone)]
		parts(name).pour(pile)
	}
	for (const name of ['head', 'lintel', 'chest', 'leafL', 'leafR', 'hips', 'case', 'leaf', 'claw'] as const) {
		put(name, BONES[name])
	}
	for (const i of PAIR) {
		Array.forEach(ARM, (name, k) => {
			put(name, BONES.arms[i][k] ?? BONES.skin)
		})
		Array.forEach(LEG, (name, k) => {
			put(name, BONES.legs[i][k] ?? BONES.skin)
		})
	}
	for (const i of LINKS) put('link', BONES.links + i)
	return pile
}

function towards(a: Vec3, b: Vec3, n: number, wide: number) {
	return Array.makeBy(Number.increment(n), i => Tuple.make(mix(a, b, i / n), wide))
}

// Where on the sheet a corner of the coat is painted from.
function coatUv(row: number, column: number) {
	return Tuple.make(0.1 + (column / Number.decrement(COLUMNS)) * 1.6, 1.33 + ((DEPTHS[row] ?? 0) / DEEP) * 0.5)
}

export class DoormanFigure implements Actor {
	readonly bones = new Float32Array(16 * 32)
	private readonly parts: Forged<typeof PartName.Type>
	private readonly hard: Model
	private readonly room: Model
	readonly mesh: Mesh
	readonly pens: Pens
	private readonly cut = new Cut(BONES.skin)
	private readonly aside = new Aside()
	private readonly cloth = new Cloth(DEPTHS, COLUMNS, (deep, column) => {
		const a = Math.PI * 0.8 + (column / Number.decrement(COLUMNS)) * Math.PI * 1.4
		const k = 1 + (column % 2 === 1 ? 0.1 : -0.07) * (0.3 + deep)
		return [Math.cos(a) * (0.41 + 0.3 * deep) * k, Math.sin(a) * (0.31 + 0.38 * deep) * k]
	})
	// His little door springs open when he can be hurt, and claps shut.
	private door = {at: 0, v: 0}
	private last: Option.Option<{readonly at: Vec3; readonly yaw: number}> = Option.none()
	private speed = NONE
	private turn = 0

	constructor(gl: WebGL2RenderingContext, bytes: ArrayBuffer) {
		this.parts = forged(bytes, PartName.literals)
		this.hard = new Model(gl, hardPile(this.parts))
		// The bright room behind the door in his back, and its stair.
		this.room = new Model(
			gl,
			carried(BONES.chest, pile => {
				const look = {air: true, bare: true, tint: SHINE}
				pile.box(0, 0.2, -0.035, 0.69, 0.35, 0.01, look)
				for (const side of [-1, 1]) pile.box(side * 0.343, 0.1, 0.1, 0.008, 0.54, 0.26, look)
				pile.box(0, 0.372, 0.1, 0.69, 0.008, 0.26, look)
				for (const i of [0, 1, 2, 3]) pile.box(0, -0.305 + i * 0.11, 0.242 - i * 0.07, 0.69, 0.085, 0.006, look)
			})
		)
		this.mesh = new Mesh(gl, 'moving')
		this.pens = new Pens(gl, 'moving')
	}

	puppets() {
		return [
			{
				bones: this.bones,
				glows: this.door.at > 0.03 ? [this.room] : [],
				loud: LOUD,
				pieces: [this.hard, this]
			} satisfies Puppet
		]
	}

	private carry(bone: number, f: Frame) {
		this.bones.set([...f.x, 0, ...f.y, 0, ...f.z, 0, ...f.at, 1], bone * 16)
	}

	private hide(bone: number) {
		this.bones.set([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1], bone * 16)
	}

	private joint(rows: readonly JointRow[], side: Vec3, n = 6) {
		joint(this.cut, rows, side, {n})
	}

	private sense(boss: Doorman, dt: number) {
		const at: Vec3 = [boss.x, boss.base + boss.y, boss.z]
		// Put somewhere else at once: nothing is dragged along.
		if (Option.exists(this.last, last => len(sub(at, last.at)) > 3) || Option.isNone(this.last)) {
			this.aside.reset()
			this.cloth.reset()
			this.speed = NONE
			this.turn = 0
		} else if (dt > 1e-4) {
			const last = this.last.value
			const v = mul(sub(at, last.at), 1 / dt)
			const l = len(v)
			this.speed = mix(this.speed, l > 14 ? mul(v, 14 / l) : v, 1 - Math.exp(-14 * dt))
			this.turn = damp(this.turn, clamp(wrap(boss.yaw - last.yaw) / dt, -12, 12), 16, dt)
		}
		this.last = Option.some({at, yaw: boss.yaw})
	}

	private swingDoor(boss: Doorman, dt: number) {
		const isOpen = boss.open > 0 || boss.s === 'dead'
		const v =
			this.door.v + (((isOpen ? 1 : 0) - this.door.at) * (isOpen ? 190 : 420) - this.door.v * (isOpen ? 9 : 26)) * dt
		this.door = {at: clamp(this.door.at + v * dt, 0, 1.25), v}
	}

	show(boss: Doorman, time: number, step: number) {
		const dt = clamp(step, 0, 0.1)
		const b: BossBones = boss.bones
		this.sense(boss, dt)
		this.swingDoor(boss, dt)
		this.cut.begin()
		this.carry(BONES.skin, HOME)
		const up = unit(b.up)
		const front = unit(cross(mul(b.sr, -1), up))
		const chest: Frame = {at: b.neck, x: cross(up, front), y: up, z: front}
		const ground = boss.base + boss.y
		const door: Frame = {at: b.door.c, x: cross(b.door.A, b.face), y: b.door.A, z: b.face}
		const room = {
			board: {frame: door, half: [HW + ROOM, HL + ROOM, 0.182] as const},
			fade: 1 - Math.exp(-14 * dt),
			floor: ground
		}
		this.showTrunk(b, chest, room)
		const hipUp = unit(mix(up, UP, 0.5))
		const hipX = unit(cross(hipUp, mix(front, b.f, 0.6)))
		const hips: Frame = {at: b.hip, x: hipX, y: hipUp, z: cross(hipX, hipUp)}
		this.carry(BONES.hips, hips)
		this.joint(
			[
				[b.hip, 0.19, 0.17],
				[placeBy(chest, [0, -1.02, 0]), 0.24, 0.19]
			],
			chest.x,
			8
		)
		this.showLegs(b, chest.x, room)
		this.carry(BONES.case, door)
		this.carry(BONES.leaf, within(door, turned([-0.69, 0, 0.085], -boss.leaf * 1.9, 0, 0)))
		this.showArms(b, door, room)
		this.showLong(b)
		this.showCoat(b, hips, door, {dt, ground, time})
		this.mesh.send([this.cut.faces])
		this.pens.send(this.cut.strokes)
	}

	private showTrunk(b: BossBones, chest: Frame, room: Parameters<Aside['step']>[3]) {
		this.carry(BONES.lintel, chest)
		const back = within(chest, turned([0, -0.56, 0.02], Math.PI, 0, 0))
		this.carry(BONES.chest, back)
		for (const side of [-1, 1] as const) {
			this.carry(
				side < 0 ? BONES.leafR : BONES.leafL,
				within(back, turned([side * 0.35, 0.01, 0.285], side * this.door.at * 2, 0, 0))
			)
		}
		const y = unit(b.hd)
		const look = unit(b.look)
		const x = unit(cross(y, look))
		const z = cross(x, y)
		this.carry(
			BONES.head,
			this.aside.step(
				'head',
				this.parts('head').corners,
				{at: add(add(b.hc, y, 0.42), look, 0.1), x, y: cross(z, x), z},
				room
			)
		)
		this.joint(
			[
				[b.neck, 0.12],
				[mix(b.neck, b.hc, 0.8), 0.09],
				[add(b.hc, y, 0.08), 0.075]
			],
			chest.x
		)
	}

	private showLegs(b: BossBones, side: Vec3, room: Parameters<Aside['step']>[3]) {
		for (const i of PAIR) {
			const hip = b.legs[i][0]
			const knee = b.legs[i][1]
			const ankle = b.legs[i][2]
			const at = BONES.legs[i]
			this.joint(
				[
					[hip, 0.1],
					[knee, 0.08]
				],
				side
			)
			this.joint(
				[
					[knee, 0.08],
					[ankle, 0.075]
				],
				side
			)
			this.carry(at[0], standing(mix(hip, knee, 0.16), unit(sub(hip, knee)), b.f))
			this.carry(
				at[1],
				this.aside.step(
					`shin${i}`,
					this.parts('shin').corners,
					standing(mix(knee, ankle, 0.06), unit(sub(knee, ankle)), b.f),
					room
				)
			)
			this.carry(at[2], this.aside.step(`foot${i}`, this.parts('foot').corners, pointing(ankle, unit(b.f), UP), room))
		}
	}

	private showArms(b: BossBones, door: Frame, room: Parameters<Aside['step']>[3]) {
		for (const i of PAIR) {
			const shoulder = b.arms[i][0]
			const elbow = b.arms[i][1]
			const hand = b.arms[i][2]
			const at = BONES.arms[i]
			const off = sub(hand, door.at)
			const side = dot(off, door.x) > 0 ? 1 : -1
			const edge = add(add(door.at, door.y, clamp(dot(off, door.y), 0.25 - HL, HL - 0.25)), door.x, side * HW)
			const fore = unit(sub(elbow, hand))
			this.joint(
				[
					[shoulder, 0.11],
					[elbow, 0.085]
				],
				b.f
			)
			this.joint(
				[
					[elbow, 0.085],
					[hand, 0.07]
				],
				b.f
			)
			this.carry(at[0], standing(mix(shoulder, elbow, 0.12), unit(sub(shoulder, elbow)), b.f))
			this.carry(
				at[1],
				this.aside.step(`fore${i}`, this.parts('fore').corners, standing(mix(elbow, hand, 0.05), fore, b.f), room)
			)
			// A hand on the door's edge holds it, any other is a fist.
			if (len(sub(edge, hand)) < 0.3) {
				this.carry(at[2], {at: edge, x: door.z, y: mul(door.y, side), z: mul(door.x, -side)})
				this.hide(at[3])
			} else {
				this.carry(
					at[3],
					this.aside.step(`fist${i}`, this.parts('fist').corners, pointing(hand, mul(fore, -1), UP), room)
				)
				this.hide(at[2])
			}
		}
	}

	// Out of the door comes the arm nobody lets in.
	private showLong(b: BossBones) {
		Option.match(b.long, {
			onNone: () => {
				for (const i of LINKS) this.hide(BONES.links + i)
				this.hide(BONES.claw)
			},
			onSome: points => {
				const last = points[8] ?? NONE
				for (const i of LINKS) {
					const from = points[i] ?? NONE
					const way = sub(points[Number.increment(i)] ?? NONE, from)
					const l = len(way)
					if (l > 0.25) {
						const link = standing(add(from, way, 0.5), mul(way, 1 / l), [0, 1, 0.01])
						this.carry(BONES.links + i, {...link, y: mul(link.y, l / 0.92)})
					} else {
						this.hide(BONES.links + i)
					}
				}
				this.joint(
					Array.map(points, p => Tuple.make(p, 0.085)),
					UP
				)
				this.carry(BONES.claw, pointing(last, unit(sub(last, points[7] ?? NONE)), UP))
			}
		})
	}

	// The porter's coat, open in front.
	private showCoat(
		b: BossBones,
		hips: Frame,
		door: Frame,
		now: {readonly dt: number; readonly ground: number; readonly time: number}
	) {
		const clear = Array.map(
			this.cloth.step({
				down: unit(mix([0, -1, 0], mul(hips.y, -1), 0.35)),
				dt: now.dt,
				floor: now.ground + 0.05,
				inside: [
					[b.hip, 0.32],
					...Array.flatMap(b.legs, leg => [...towards(leg[0], leg[1], 4, 0.25), ...towards(leg[1], leg[2], 5, 0.27)])
				],
				push: [
					-this.speed[0] * 0.08 + 0.03 * Math.sin(now.time * 1.1),
					len(this.speed) * 0.0112,
					-this.speed[2] * 0.08 + 0.02 * Math.sin(now.time * 1.7)
				],
				rail: {...hips, at: placeBy(hips, [0, -0.03, 0])},
				turn: this.turn
			}),
			// Nothing of it hangs through the door.
			row =>
				Array.map(row, p => {
					const v = sub(p, door.at)
					const deep = dot(v, door.z)
					const face = deep > 0 ? 0.18 : -0.18
					return Math.abs(dot(v, door.x)) < HW + 0.03 && Math.abs(deep) < 0.18 && Math.abs(dot(v, door.y)) < HL + 0.03
						? add(p, door.z, face - deep)
						: p
				})
		)
		this.cut.sheet(clear, {
			back: {tint: Function.constant(LINING), uv: coatUv},
			fold: (_row, column) => (column % 2 === 1 ? 0.9 : 0.4),
			rim: 1.3,
			tint: COAT,
			uv: coatUv
		})
	}

	dispose() {
		for (const thing of [this.hard, this.room, this.mesh, this.pens]) thing.dispose()
	}
}
