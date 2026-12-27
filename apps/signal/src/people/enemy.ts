// The enemy as he stands in the world, whichever kind he is.
import {Function, Number, Option} from 'effect'

import {Fade} from './fade.ts'
import {posesOf} from './figure.ts'
import type {Stand} from './figure.ts'
import type {Sewn} from './garment.ts'
import {sewReaper} from './reaper-mesh.ts'
import {Reaper} from './reaper.ts'
import {BONE, ROW, TOOL} from './skeleton.ts'
import {TINTS} from './tints.ts'

import type {WorldId} from '#places/list.ts'
import type {FoeAction, FoeKind, FoeView, Sign} from '#rules/body.ts'
import type {Vec3} from '#rules/math.ts'

const SIGNS: Readonly<Record<Sign, number>> = {red: 2, white: 1}
// What is different about another kind: its body, how it moves, and the middle of the curved spine of its blade in the frame of the blade.
const KINDS: Readonly<Record<FoeKind, Kind>> = {
	reaper: {
		blade: [8.49888, 129.301952],
		motion: () => new Reaper(),
		name: 'hook',
		sew: (world: WorldId) => sewReaper({scarf: TINTS[world].scarf})
	}
}

type Motion = {
	readonly pose: (clock: number, foe: FoeView, age: number) => Float64Array
	readonly reset: () => void
	readonly size: number
}

type Kind = {
	readonly blade: readonly [across: number, along: number]
	readonly motion: () => Motion
	readonly name: string
	readonly sew: (world: WorldId) => Sewn
}

export class Enemy {
	// The middle of the curved spine of its blade.
	blade: Vec3 = [0, 0, 0]
	readonly kind: FoeKind
	private action = Option.none<FoeAction>()
	private clock = -Infinity
	private readonly fade: Fade
	private fallen = 0
	private readonly motion: Motion
	private readonly rows = new Float32Array(ROW)
	private seen = Option.none<FoeAction>()
	private since = 0
	readonly poses = posesOf(this.rows)

	constructor(kind: FoeKind) {
		this.fade = new Fade(this.rows, 0.094)
		this.kind = kind
		this.motion = KINDS[kind].motion()
	}

	get name() {
		return KINDS[this.kind].name
	}

	sew(world: WorldId) {
		return KINDS[this.kind].sew(world)
	}

	// It got up again, or the fight began anew: whole at once, without a way back.
	private reset() {
		this.action = Option.none()
		this.fade.cut()
		this.motion.reset()
	}

	// Its breath goes by when it began, so a change counts even at a step nobody sees.
	watch(clock: number, foe: FoeView) {
		if (Option.contains(this.seen, foe.action)) return
		if (Option.isSome(this.seen)) this.since = clock
		this.seen = Option.some(foe.action)
	}

	step(clock: number, foe: FoeView) {
		this.watch(clock, foe)
		if (clock < this.clock || foe.fallen < this.fallen) this.reset()
		if (!Option.contains(this.action, foe.action)) {
			if (Option.isSome(this.action)) {
				// Whoever warns or strikes must not blur into it.
				if (foe.action === 'warn' || foe.action === 'strike') this.fade.cut()
				else this.fade.begin(clock)
			}
			this.action = Option.some(foe.action)
		}
		this.clock = clock
		this.fallen = foe.fallen
		this.rows.set(this.motion.pose(clock, foe, clock - this.since))
		this.fade.apply(clock)
		this.poses.needsUpdate = true
		this.blade = this.bladeAt(foe)
	}

	private bladeAt(foe: FoeView) {
		const [across, along] = KINDS[this.kind].blade
		const read = (axis: number) => {
			const row = TOOL * BONE + axis * 4
			return (
				((this.rows[row] ?? 0) * across + (this.rows[Number.increment(row)] ?? 0) * along + (this.rows[row + 3] ?? 0)) *
				this.motion.size
			)
		}
		const cos = Math.cos(foe.yaw)
		const sin = Math.sin(foe.yaw)
		const x = read(0)
		const z = read(2)
		return [foe.at[0] + cos * x + sin * z, foe.at[1] + read(1), foe.at[2] - sin * x + cos * z] satisfies Vec3
	}

	stand(foe: FoeView) {
		return {
			at: foe.at,
			dress: 4,
			row: 0,
			sign: Option.match(foe.sign, {onNone: Function.constant(0), onSome: sign => SIGNS[sign]}),
			size: this.motion.size,
			yaw: foe.yaw
		} satisfies Stand
	}
}
