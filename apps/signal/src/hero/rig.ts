import {Schema, Struct, Array, Number, Match, Predicate} from 'effect'

import {Euler, BufferAttribute, BufferGeometry, Matrix4, Quaternion, Vector3} from 'three'

import moves from './moves.json' with {type: 'json'}

import type {Body} from '#rules/body.ts'
import type {Vec3} from '#rules/math.ts'
import {clamp, forRange, soft, wrap} from '#rules/math.ts'
import type {Pose} from '#rules/pose.ts'
import {LIGHT, HEAVY} from '#rules/timings.ts'

const Move = Schema.Literals(Struct.keys(moves))
function frame(move: typeof Move.Type, share: number) {
	const [first = 0, last = 0] = moves[move]
	return {at: first + last * clamp(share), move}
}

function swing(body: Body) {
	const heavy = body.act.kind === 'heavy'
	const move = heavy ? 'smash' : ((['cut1', 'cut2', 'cut3'] as const)[body.act.swing % 3] ?? 'cut1')
	const blow = heavy ? HEAVY : LIGHT
	const wind = heavy && (body.act.isFast || body.act.isHeld) ? HEAVY.fastWindup : blow.windup
	const contact = {cut1: 15 / 24, cut2: 7 / 16, cut3: 13 / 36, smash: 12 / 55}[move]
	const span = 0.11

	if (body.act.since < wind) return frame(move, (body.act.since / wind) * (contact - span))
	if (body.act.since < wind + blow.active) {
		return frame(move, contact - span + (2 * span * (body.act.since - wind)) / blow.active)
	}
	return frame(
		move,
		contact +
			span +
			((1 - contact - span) * (body.act.since - wind - blow.active)) /
				Number.max(0.1, body.act.total - wind - blow.active)
	)
}

function action(body: Body, stride: number, previous: typeof Move.Type, elapsed: number) {
	if (
		body.act.kind === 'run' &&
		!body.isFighting &&
		(previous === 'idle' || (previous === 'start' && elapsed < 0.16))
	) {
		return frame('start', previous === 'idle' ? 0 : elapsed / 0.16)
	}
	if (body.act.kind === 'idle' && (previous === 'run' || (previous === 'stop' && elapsed < 0.22))) {
		return frame('stop', previous === 'run' ? 0 : elapsed / 0.22)
	}
	const share = body.act.since / Number.max(0.001, body.act.total)
	return Match.value(body.act.kind).pipe(
		Match.whenOr('light', 'heavy', 'cut', () => swing(body)),
		Match.when('deflect', () => frame('parry', 0.19 + 0.81 * share)),
		Match.when('charge', () => frame('charge', body.act.since * 1.6)),
		Match.when('dodge', () => frame('dodge', share)),
		Match.when('ko', () => frame('collapse', body.act.since / 0.65)),
		Match.whenOr('hurt', 'lost', () => frame('hurt', Number.min(0.64, share * 3))),
		Match.when('rise', () => frame('recover', share)),
		Match.whenOr('glide', 'jump', () => frame('start', 0.54 + 0.4 * soft(body.air, 0, 0.75))),
		Match.when('ready', () => frame('guard', 0)),
		Match.when('idle', () => frame('idle', (body.clock % 2) / 2)),
		Match.when('run', () => frame('run', stride % 1)),
		Match.exhaustive
	)
}

function joint() {
	return {p: new Vector3(), r: new Quaternion(), s: new Vector3()}
}

// Expand each packed Blender transform once, sharing the resulting keys across all seats.
export function unpack(file: ArrayBuffer) {
	const [count = 0, indices = 0, frames = 0] = new Uint32Array(file, 0, 3)
	const samples = new Int16Array(file, 12, frames * 180)
	const keys = Array.makeBy(frames * 15, index => {
		const at = index * 12
		function read(i: number) {
			return (samples[at + i] ?? 0) / 8000
		}
		const one = joint()
		new Matrix4()
			.set(
				read(0),
				read(3),
				read(6),
				read(9),
				read(1),
				read(4),
				read(7),
				read(10),
				read(2),
				read(5),
				read(8),
				read(11),
				0,
				0,
				0,
				1
			)
			.decompose(one.p, one.r, one.s)
		return one
	})
	const geometry = new BufferGeometry()
	const start = 12 + samples.byteLength
	geometry.setIndex(new BufferAttribute(new Uint16Array(file, start, indices), 1))
	const offset = start + indices * 2
	geometry.setAttribute('position', new BufferAttribute(new Int16Array(file, offset, count * 3), 3))
	geometry.setAttribute('pigment', new BufferAttribute(new Uint8Array(file, offset + count * 6, count * 3), 3, true))
	geometry.setAttribute('joint', new BufferAttribute(new Uint8Array(file, offset + count * 9, count * 4), 4))
	geometry.setAttribute('weight', new BufferAttribute(new Uint8Array(file, offset + count * 13, count * 4), 4))
	geometry.setAttribute('ink', new BufferAttribute(new Uint8Array(file, offset + count * 17, count), 1))
	return {geometry, keys}
}

// Retarget the take to the fixed clock. Interruptions blend from the last displayed pose, not the end of the clip.
export class Rig {
	readonly matrix = new Matrix4()
	private readonly angles = new Euler()
	private readonly point = new Vector3()
	readonly bones = Array.makeBy(132, () => new Matrix4())
	private readonly current = Array.makeBy(15, joint)
	private readonly from = Array.makeBy(15, joint)
	private move: typeof Move.Type = 'idle'
	private changed = -1
	private stride = 0
	private yaw = 0
	private pivot = -1
	private readonly keys
	constructor(model: ReturnType<typeof unpack>) {
		this.keys = model.keys
	}
	bonePoint(bone: number, height = 0) {
		const m = this.bones[bone]
		const p = this.point.set(0, 0, height)
		if (Predicate.isNotUndefined(m)) p.applyMatrix4(m)
		p.applyMatrix4(this.matrix)
		return [p.x, p.y, p.z] satisfies Vec3
	}
	get pose() {
		return {
			chest: this.bonePoint(0, 0.36),
			hand: this.bonePoint(14),
			head: this.bonePoint(1),
			pelvis: this.bonePoint(0),
			tip: this.bonePoint(14, 1.68)
		} satisfies Pose
	}
	step(body: Body, edge: readonly Vec3[]) {
		this.matrix
			.makeRotationFromEuler(this.angles.set(-Math.PI / 2, body.yaw, 0, 'YXZ'))
			.setPosition(body.x, body.y - (body.act.kind === 'lost' ? 12 * body.act.since * body.act.since : 0), body.z)
		this.stride += body.pace / 360
		if (body.act.kind === 'run' && Math.abs(wrap(body.yaw - this.yaw)) > 0.061 && body.clock - this.pivot > 0.58) {
			this.pivot = body.clock
		}
		this.yaw = body.yaw
		const sample =
			body.act.kind === 'run' && body.clock - this.pivot < 0.43 && !body.isFighting
				? frame('turn', (body.clock - this.pivot) / 0.43)
				: action(body, this.stride, this.move, body.clock - this.changed)
		if (this.move !== sample.move) {
			this.move = sample.move
			this.changed = body.clock
			Array.forEach(this.current, (one, i) => {
				const start = this.from[i]
				if (Predicate.isNotUndefined(start)) {
					start.p.copy(one.p)
					start.s.copy(one.s)
					start.r.copy(one.r)
				}
			})
		}
		const f = soft(body.clock - this.changed, 0, body.isFighting ? 0.048 : 0.11)
		const index = Math.floor(sample.at)
		const mix = sample.at - index
		Array.forEach(this.current, (one, i) => {
			const a = this.keys[index * 15 + i]
			const b = this.keys[Number.increment(index) * 15 + i] ?? a
			const source = this.from[i]
			if (Predicate.isUndefined(a) || Predicate.isUndefined(b) || Predicate.isUndefined(source)) return
			one.p.lerpVectors(a.p, b.p, mix).lerp(source.p, 1 - f)
			one.s.lerpVectors(a.s, b.s, mix).lerp(source.s, 1 - f)
			one.r.slerpQuaternions(a.r, b.r, mix).slerp(source.r, 1 - f)
			this.bones[i]?.compose(one.p, one.r, one.s)
		})
		const blade = this.current[14]
		if (Predicate.isUndefined(blade)) return
		if (body.act.kind === 'deflect' && body.act.phase === 'active' && Array.isReadonlyArrayNonEmpty(edge)) {
			// Turn the guard into the oncoming hook. Both palms follow the same hilt; contact is still measured on the resulting blade.
			const hook = Array.headNonEmpty(edge)
			const local = new Vector3(...hook)
				.sub(new Vector3(body.x, body.y, body.z))
				.applyAxisAngle(new Vector3(0, 1, 0), -body.yaw)
				.applyAxisAngle(new Vector3(1, 0, 0), Math.PI / 2)
			const axis = new Vector3(0, 0, 1)
			const line = local.sub(blade.p)
			const reach = line.length()
			if (reach > 0.01) {
				const roll = new Quaternion().setFromUnitVectors(axis.applyQuaternion(blade.r), line.normalize())
				const turn = soft(body.act.since, 0, 0.06) * soft(reach, 0.09, 0.52)
				blade.r.premultiply(new Quaternion().slerp(roll, turn))
				this.bones[14]?.compose(blade.p, blade.r, blade.s)
			}
		}
		forRange(0, 2, i => {
			const hand = this.current[7 + i * 6]
			if (Predicate.isUndefined(hand)) return
			hand.p
				.set(0, 0, i === 0 ? -0.161 : 0.054)
				.applyQuaternion(blade.r)
				.add(blade.p)
			this.bones[7 + i * 6]?.compose(hand.p, blade.r, hand.s)
		})
	}
}
