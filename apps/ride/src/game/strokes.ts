// Loose strokes of paint in the air: earth and grass at a landing, the heart's splinters, wind.
import {Array, Option, pipe} from 'effect'

import type {Dice} from './dice.ts'

import type {Ground} from '#land/ground.ts'
import type {Vector} from '#rig/space.ts'

// What a look has colours of its own for, by the numbers its programs know.
export const MADE = {earth: 1, wind: 2}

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
	// One of MADE, or its colour says what it is.
	readonly made?: number
	readonly wide: number
}

export class Stroke {
	age = 1
	life = 0
	s = 0
	x = 0
	y = 0
	vs = 0
	vx = 0
	vy = 0
	wide = 0
	long = 0
	falls = 0
	drag = 0
	seed = 0
	made = 0
	colour: Vector = [1, 1, 1]

	begin(thrown: ThrownOptions, seed: number) {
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
		this.made = thrown.made ?? 0
		this.seed = seed
	}

	step(dt: number, land: Ground) {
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
	readonly all = Array.makeBy(STROKES, () => new Stroke())
	private readonly dice: Dice
	private readonly land: Ground

	constructor(land: Ground, dice: Dice) {
		this.land = land
		this.dice = dice
	}

	put(thrown: ThrownOptions) {
		pipe(
			this.all,
			Array.findFirst(stroke => stroke.age >= stroke.life),
			Option.map(stroke => {
				stroke.begin(thrown, this.dice.next())
			})
		)
	}

	// Whether there is room for what one can do without.
	isRoomy() {
		return Array.countBy(this.all, stroke => stroke.age < stroke.life) < STROKES / 2
	}

	step(dt: number) {
		for (const stroke of this.all) stroke.step(dt, this.land)
	}
}
