// The enemy as he stands in the world, whichever kind he is.
import {Array, Function, Number, Option} from 'effect'

import {Doorman} from './doorman.ts'
import {Fade} from './fade.ts'
import {posesOf} from './figure.ts'
import type {Stand} from './figure.ts'
import {Kiln} from './kiln.ts'
import {BONE, ROW, TOOL} from './skeleton.ts'
import {angles, within} from './vectors.ts'

import type {FoeAction, FoeKind, FoeView, Sign} from '#rules/body.ts'
import type {Vec3} from '#rules/math.ts'

const HOOK = [
	[0.031, 0.64],
	[0.147, 0.916],
	[0.156, 1.151],
	[0.082, 1.398],
	[-0.067, 1.624],
	[-0.337, 1.808],
	[-0.633, 1.866]
] as const
const SIGNS: Readonly<Record<Sign, number>> = {red: 2, white: 1}
// What is different about another kind: its body, how it moves, and the middle of the curved spine of its blade in the frame of the blade.
const KINDS: Readonly<Record<FoeKind, Kind>> = {
	doorman: {blade: [0, 0], motion: () => new Doorman(), name: 'gate'},
	reaper: {blade: [0.156, 1.15], motion: () => new Kiln(), name: 'hook'}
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
		if (
			this.kind === 'reaper' &&
			foe.action === 'deflect' &&
			foe.stop > 0.085 &&
			Option.contains(this.action, 'strike')
		) {
			this.blade = this.bladeAt(foe)
			return
		}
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
		this.edge =
			this.kind === 'doorman'
				? []
				: Array.flatMap(HOOK, (p, i) => {
						const q = HOOK[Number.increment(i)] ?? p
						return Array.makeBy(5, j =>
							this.bladeAt(foe, [p[0] + ((q[0] - p[0]) * j) / 5, p[1] + ((q[1] - p[1]) * j) / 5])
						)
					})
	}

	// Both the sword and the painted panel use the final, blended tool bone.
	door(yaw: number) {
		const frame = angles([0, 0, 0], yaw)
		const axis = (column: number) => {
			const at = TOOL * BONE + column
			return within(frame, this.rows[at] ?? 0, this.rows[at + 4] ?? 0, this.rows[at + 8] ?? 0)
		}
		return {p: this.blade, x: axis(0), y: axis(1), z: axis(2)}
	}

	edge: Vec3[] = []
	private bladeAt(foe: FoeView, point = KINDS[this.kind].blade) {
		const [across, along] = point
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
			dress: this.kind === 'doorman' ? 6 : 4,
			row: 0,
			sign: Option.match(foe.sign, {onNone: Function.constant(0), onSome: sign => SIGNS[sign]}),
			size: this.motion.size,
			yaw: foe.yaw
		} satisfies Stand
	}
}
