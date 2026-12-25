// The ink round an enemy is its health: the ring lags a little behind it, and springs in when it is hurt.
import {Array, MutableHashMap, MutableHashSet, Number, Option, Tuple, pipe} from 'effect'

import type {Ring} from './look.ts'

import {clamp, damp} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

export type Inked = {
	readonly at: Vec3
	readonly hp: number
	readonly id: string
	// How red its edge is, just before it strikes.
	readonly red: number
	// Seconds into its warning, 0 while it gives none.
	readonly tell: number
	readonly wide: number
}

type Spring = {readonly at: Vec3; readonly hp: number; readonly r: number; readonly red: number; readonly v: number}

export class Rings {
	private readonly live = MutableHashMap.empty<string, Spring>()

	step(dt: number, all: readonly Inked[]) {
		const here = MutableHashSet.fromIterable(Array.map(all, one => one.id))
		for (const one of all) MutableHashMap.set(this.live, one.id, this.follow(dt, one))
		for (const entry of this.live) {
			const left = entry[1].r - dt * 6
			if (!MutableHashSet.has(here, entry[0])) {
				if (left <= 0) MutableHashMap.remove(this.live, entry[0])
				else MutableHashMap.set(this.live, entry[0], {...entry[1], r: left, red: 0})
			}
		}
		return pipe(
			this.live,
			MutableHashMap.values,
			Array.fromIterable,
			Array.map(ring => ({at: ring.at, red: ring.red, wide: ring.r}) satisfies Ring)
		)
	}

	private follow(dt: number, one: Inked) {
		const was = pipe(
			this.live,
			MutableHashMap.get(one.id),
			Option.getOrElse(() => ({at: one.at, hp: one.hp, r: 0.01, red: 0, v: 0}))
		)
		const k = 1 - Math.exp(-7 * dt)
		const h = Number.min(dt, 0.033)
		const want = one.wide + (one.tell > 0 ? 0.35 + 0.12 * Math.sin(one.tell * 30) : 0)
		const kicked = one.hp < was.hp - 1e-6 ? was.v - 9 : was.v
		const v = kicked + ((want - was.r) * 130 - kicked * 12) * h
		return {
			at: Tuple.make(
				was.at[0] + (one.at[0] - was.at[0]) * k,
				was.at[1] + (one.at[1] - was.at[1]) * k,
				was.at[2] + (one.at[2] - was.at[2]) * k
			),
			hp: one.hp,
			r: clamp(was.r + v * h, 0, 40),
			red: damp(was.red, one.red, 18, dt),
			v
		} satisfies Spring
	}

	clear() {
		MutableHashMap.clear(this.live)
	}
}
