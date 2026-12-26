// The people who work in a world, each at its post, and what they stand in the way with.
import {Array, HashMap, Number, Option, Tuple, pipe} from 'effect'

import {Cycle} from './cycles.ts'
import {Fade} from './fade.ts'
import {posesOf} from './figure.ts'
import type {Stand} from './figure.ts'
import {STRIDES} from './gait-feet.ts'
import type {Gait} from './gait.ts'
import {AXLES, BONE, ROW} from './skeleton.ts'

import type {Body} from '#rules/body.ts'
import type {Bystander} from '#rules/ground.ts'
import type {Vec3} from '#rules/math.ts'

// The radius of the cart's wheels.
const WHEEL = 0.2645
// Seconds from one blow of the hammer to the next.
const HAMMER = 1.37

export class Worker {
	at: Vec3
	// Metres gone so far.
	distance = 0
	gait: Gait
	yaw: number
	readonly dress: number
	readonly phase: number

	constructor(options: {
		readonly at: Vec3
		readonly dress: number
		readonly gait: Gait
		readonly phase?: number
		readonly yaw: number
	}) {
		this.at = options.at
		this.dress = options.dress
		this.gait = options.gait
		this.phase = options.phase ?? 0
		this.yaw = options.yaw
	}

	get isPushing() {
		return this.gait === 'push' || this.gait === 'braced'
	}

	// How far through its round it is.
	shareAt(clock: number) {
		if (this.gait === 'flee' || this.gait === 'push') return this.phase + this.distance / STRIDES[this.gait]
		return this.phase + (this.gait === 'smith' ? clock / HAMMER : clock * 0.361)
	}
}

// How far the nearest body is, and which way.
export function nearestOf(worker: Worker, bodies: readonly Body[]) {
	return Array.reduce(bodies, {far: Infinity, yaw: worker.yaw}, (nearest, body) => {
		const x = body.x - worker.at[0]
		const z = body.z - worker.at[2]
		const far = Math.hypot(x, z)
		return far < nearest.far ? {far, yaw: Math.atan2(x, z)} : nearest
	})
}

export function standing(worker: Worker, r: number, tall: number) {
	return {r, tall, x: worker.at[0], y: worker.at[1], z: worker.at[2]} satisfies Bystander
}

// What a world's people do while time goes by. `gaits` are all they can be seen in, `isTending` when they bend over plants at rest.
export type Staff = {
	readonly bystanders: () => readonly Bystander[]
	readonly gaits: readonly Gait[]
	readonly isTending: boolean
	readonly move: (clock: number, bodies: readonly Body[], foe: {readonly isOver: boolean}) => void
	readonly workers: readonly Worker[]
}

// One worker's pose, kept between pictures.
class Pose {
	private clock = -Infinity
	private readonly fade: Fade
	private gait = Option.none<Gait>()
	private readonly rows: Float32Array
	private readonly worker: Worker

	constructor(worker: Worker, rows: Float32Array) {
		this.fade = new Fade(rows, 0.14)
		this.rows = rows
		this.worker = worker
	}

	step(clock: number, cycles: HashMap.HashMap<Gait, Cycle>) {
		const worker = this.worker
		if (clock < this.clock) {
			this.gait = Option.none()
			this.fade.cut()
		}
		this.clock = clock
		if (!Option.contains(this.gait, worker.gait)) {
			if (Option.isSome(this.gait)) this.fade.begin(clock)
			this.gait = Option.some(worker.gait)
		}
		pipe(
			cycles,
			HashMap.get(worker.gait),
			Option.map(cycle => {
				cycle.read(worker.shareAt(clock), this.rows)
			})
		)
		this.fade.apply(clock)
		if (worker.isPushing) this.roll(worker.distance / WHEEL)
	}

	private roll(angle: number) {
		for (const axle of AXLES) {
			const row = axle * BONE
			this.rows[row + 5] = Math.cos(angle)
			this.rows[row + 6] = -Math.sin(angle)
			this.rows[row + 9] = Math.sin(angle)
			this.rows[row + 10] = Math.cos(angle)
		}
	}
}

// Everybody's poses, one row each, and where they are drawn.
export class Poses {
	private readonly cycles: HashMap.HashMap<Gait, Cycle>
	private readonly poses: readonly Pose[]
	private readonly staff: Staff
	readonly texture: ReturnType<typeof posesOf>

	constructor(staff: Staff) {
		const rows = new Float32Array(staff.workers.length * ROW)
		this.cycles = pipe(
			staff.gaits,
			Array.map(gait => Tuple.make(gait, new Cycle(gait, {isTending: staff.isTending}))),
			HashMap.fromIterable
		)
		this.poses = Array.map(
			staff.workers,
			(worker, index) => new Pose(worker, rows.subarray(index * ROW, Number.increment(index) * ROW))
		)
		this.staff = staff
		this.texture = posesOf(rows)
	}

	step(clock: number) {
		for (const pose of this.poses) pose.step(clock, this.cycles)
		this.texture.needsUpdate = true
	}

	stands() {
		return Array.map(
			this.staff.workers,
			(worker, row) => ({at: worker.at, dress: worker.dress, row, sign: 0, size: 1, yaw: worker.yaw}) satisfies Stand
		)
	}

	carts() {
		return pipe(
			this.stands(),
			Array.filter((_, row) =>
				pipe(
					this.staff.workers,
					Array.get(row),
					Option.exists(worker => worker.isPushing)
				)
			),
			Array.map(stand => ({...stand, dress: 5}))
		)
	}
}
