// The one shape of everything the fight draws, and what the effects share. In each picture all of them follow the bodies,
// then all hear each event, then all draw, in the order of the list in effects.ts.
import {Array, Number, Predicate} from 'effect'
import type {Option} from 'effect'

import type {Edges} from './edges.ts'
import type {Embers} from './embers.ts'
import type {Floor} from './floor.ts'
import type {Ground} from './ground.ts'
import type {Pen} from './pen.ts'
import {VALUES} from './values.ts'
import type {Warnings} from './warnings.ts'
import type {World} from './world.ts'

import type {Pose} from '#figure/pose.ts'
import type {Standing} from '#hands/subject.ts'
import type {CameraTuple, RenderStateOptions} from '#render/engine.ts'
import type {Environment} from '#render/environment.ts'
import type {Terrain} from '#render/faces.ts'
import type {Fighter} from '#rules/fighter.ts'
import type {WireEvent} from '#rules/frame.ts'
import type {Land} from '#rules/land.ts'
import {FRIENDS} from '#rules/wire.ts'

// Events are authoritative; positions are those the camera sees, including corrections between server frames.
export type Picture = {
	readonly calm: boolean
	readonly cam: CameraTuple
	readonly environment: Environment
	readonly events: readonly WireEvent[]
	readonly pose: (nth: number) => Option.Option<Pose>
	readonly seconds: number
	readonly slot: number
	readonly standing: readonly Standing[]
	readonly wall: number
}

// Each has only those it needs.
export type FightEffect = Partial<{
	// Strokes with the pen, marks on the ground, prints of the figures.
	readonly draw: (frame: Picture) => void
	readonly hear: (event: WireEvent, frame: Picture) => void
	// What it changes of the whole picture.
	readonly state: (frame: Picture) => RenderStateOptions
	// Follows the bodies, before anything of this picture is heard.
	readonly step: (frame: Picture) => void
}>

export type Landscape = {
	readonly foliage: Uint8Array
	readonly land: Land
	readonly sand: (x: number, z: number) => number
	readonly terrain: Terrain
}

// What several effects use. Those with a part of their own in each picture stand in the list too.
export type Kit = {
	readonly bank: Landscape
	readonly edges: Edges
	readonly embers: Embers
	readonly floor: Floor
	readonly ground: Ground
	readonly pen: Pen
	readonly warnings: Warnings
	readonly world: World
}

// An effect with the kit at hand.
export class WithKit {
	protected readonly kit: Kit
	constructor(kit: Kit) {
		this.kit = kit
	}
}

export function standingAt(frame: Picture, slot: number) {
	return Array.findFirst(frame.standing, one => one.body.slot === slot)
}

export function sideOf(slot: number) {
	return slot < FRIENDS ? 'hero' : 'foe'
}

// How heavy a move lands.
export function weightOf(move: string, slot: number) {
	return VALUES.weights[move] ?? (slot < FRIENDS ? 'light' : 'strong')
}

// What an effect remembers of each body, for as long as that body is there.
export class PerBody<T> {
	private readonly all = new WeakMap<Fighter, T>()
	private readonly make: (body: Fighter) => T
	constructor(make: (body: Fighter) => T) {
		this.make = make
	}
	of(body: Fighter) {
		const kept = this.all.get(body)
		if (Predicate.isNotUndefined(kept)) return kept
		const made = this.make(body)
		this.all.set(body, made)
		return made
	}
}

// The last few of something short-lived. The next one takes the place of the oldest.
export class Recent<T> {
	readonly all: Array.NonEmptyReadonlyArray<T>
	count = 0
	constructor(size: number, make: () => T) {
		this.all = Array.makeBy(size, make)
	}
	next() {
		const one = this.all[this.count % this.all.length] ?? this.all[0]
		this.count = Number.increment(this.count)
		return one
	}
}
