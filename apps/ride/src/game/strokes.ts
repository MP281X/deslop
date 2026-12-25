// Loose strokes of paint in the air: earth and grass at a landing, the heart's splinters, wind.
import {Array, Option, pipe} from 'effect'

import type {Dice} from './dice.ts'

import type {Ground} from '#land/ground.ts'
import type {Vector} from '#rig/space.ts'

// Positions and speeds are along the way, across it and up.
export type ThrownOptions = {
	readonly at: Vector
	readonly by: Vector
	readonly colour: Vector
	// How fast the air stops it, and how fast it falls. Wind neither slows nor falls.
	readonly drag?: number
	readonly falls?: number
	readonly life: number
	readonly long: number
	readonly wide: number
}

export class Stroke {
	public age = 1
	public life = 0
	public s = 0
	public x = 0
	public y = 0
	public vs = 0
	public vx = 0
	public vy = 0
	public wide = 0
	public long = 0
	public falls = 0
	public drag = 0
	public seed = 0
	public colour: Vector = [1, 1, 1]

	public begin(thrown: ThrownOptions, seed: number) {
		this.age = 0
		this.life = thrown.life
		this.s = thrown.at[0]
		this.x = thrown.at[1]
		this.y = thrown.at[2]
		this.vs = thrown.by[0]
		this.vx = thrown.by[1]
		this.vy = thrown.by[2]
		this.wide = thrown.wide
		this.long = thrown.long
		this.falls = thrown.falls ?? 26
		this.drag = thrown.drag ?? 0.6
		this.colour = thrown.colour
		this.seed = seed
	}

	public step(dt: number, land: Ground) {
		if (this.age >= this.life) return
		const kept = Math.exp(-dt * this.drag)
		this.age += dt
		this.vs *= kept
		this.vx *= kept
		this.vy = this.vy * kept - this.falls * dt
		this.s += this.vs * dt
		this.x += this.vx * dt
		this.y += this.vy * dt
		if (this.falls > 0 && this.vy < 0 && this.y < land.height(this.x, this.s)) this.age = this.life
	}
}

// A fixed number, made once. When all are in the air, a new one is left out.
export const STROKES = 260

export class Strokes {
	public readonly all = Array.makeBy(STROKES, () => new Stroke())
	private readonly dice: Dice
	private readonly land: Ground

	public constructor(land: Ground, dice: Dice) {
		this.land = land
		this.dice = dice
	}

	public put(thrown: ThrownOptions) {
		pipe(
			this.all,
			Array.findFirst(stroke => stroke.age >= stroke.life),
			Option.map(stroke => {
				stroke.begin(thrown, this.dice.next())
			})
		)
	}

	public step(dt: number) {
		for (const stroke of this.all) stroke.step(dt, this.land)
	}
}
