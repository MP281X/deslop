// What a place is built of: piles by the stuff they are made of, what grows on them, what hangs, where light comes from. One source: what is drawn here is also what is solid.
import {Array, MutableHashMap, Number, Option, Schema} from 'effect'

import type {OrientedBox} from '#rules/hits.ts'
import type {Vec3} from '#rules/math.ts'
import {Chance} from '#shape/chance.ts'
import {HOME, Pile, facing, placeBy, within} from '#shape/pile.ts'
import type {Frame, Hang} from '#shape/pile.ts'

export type Stuff = typeof Stuff.Type
export const Stuff = Schema.Literals(['cloth', 'glow', 'metal', 'mural', 'pave', 'plain', 'post', 'tile', 'wall'])
// Stands: seen in puddles too. Under: below the street. Far: over the land. Hangs: moved by the wind.
export type Layer = typeof Layer.Type
export const Layer = Schema.Literals(['far', 'hangs', 'stands', 'under'])

// A patch of blades: its middle, half its width and depth, how many, how tall.
export type Tuft = readonly [x: number, y: number, z: number, w: number, d: number, n: number, tall: number]
// A crown or a vine of leaves: its middle and its size.
export type Crown = readonly [x: number, y: number, z: number, size: number]
export type Vine = readonly [x: number, y: number, z: number, long: number]

export type Lamp = {readonly at: Vec3; readonly colour: Vec3}
export type Bird = {readonly at: Vec3; readonly yaw: number}

export class Town extends Chance {
	readonly piles = MutableHashMap.empty<`${Layer}/${Stuff}`, {layer: Layer; pile: Pile; stuff: Stuff}>()
	tufts: readonly Tuft[] = []
	crowns: readonly Crown[] = []
	vines: readonly Vine[] = []
	heaps: readonly (readonly [number, number, number, number, number])[] = []
	lamps: readonly Lamp[] = []
	vents: readonly Vec3[] = []
	birds: readonly Bird[] = []
	// What nobody bumps into, but no eye may stand in: crowns and awnings.
	veils: readonly OrientedBox[] = []
	private frame: Frame = HOME

	pile(stuff: Stuff, layer: Layer = 'stands') {
		const key = `${layer}/${stuff}` as const
		const known = this.piles.pipe(
			MutableHashMap.get(key),
			Option.map(entry => entry.pile)
		)
		const pile = Option.getOrElse(known, () => new Pile(this))
		if (Option.isNone(known)) MutableHashMap.set(this.piles, key, {layer, pile, stuff})
		pile.frame = this.frame
		return pile
	}

	// Everything that stands or lies here, as the boxes it is drawn as.
	get solids() {
		return this.piles.pipe(
			MutableHashMap.values,
			Array.fromIterable,
			Array.flatMap(part => (part.layer === 'stands' || part.layer === 'under' ? part.pile.blocks : []))
		)
	}

	// Builds something as if it stood at home, looking its own way.
	stand(place: Vec3, yaw: number, build: () => void) {
		const before = this.frame
		this.frame = within(before, facing(place, yaw))
		build()
		this.frame = before
	}

	where(p: Vec3) {
		return placeBy(this.frame, p)
	}

	tuft(at: Vec3, how: {readonly d: number; readonly n: number; readonly tall?: number; readonly w: number}) {
		const p = this.where(at)
		const across = Math.abs(this.frame.x[2]) > 0.7
		this.tufts = Array.append(this.tufts, [
			p[0],
			p[1],
			p[2],
			across ? how.d : how.w,
			across ? how.w : how.d,
			Number.round(how.n, 0),
			how.tall ?? 1
		])
	}

	vine(x: number, y: number, z: number, long: number) {
		const p = this.where([x, y, z])
		this.vines = Array.append(this.vines, [p[0], p[1], p[2], long])
	}

	lamp(x: number, y: number, z: number, colour: Vec3) {
		this.lamps = Array.append(this.lamps, {at: this.where([x, y, z]), colour})
	}

	crown(crown: Crown) {
		this.crowns = Array.append(this.crowns, crown)
		const half = crown[3] * 0.85
		this.veils = Array.append(this.veils, {
			A: HOME.y,
			N: HOME.z,
			W: HOME.x,
			c: [crown[0], crown[1], crown[2]],
			l: half,
			t: half,
			w: half
		})
	}

	veil(at: Vec3, half: Vec3) {
		this.veils = Array.append(this.veils, {
			A: this.frame.y,
			N: this.frame.z,
			W: this.frame.x,
			c: this.where(at),
			l: half[1],
			t: half[2],
			w: half[0]
		})
	}

	heap(heap: readonly [number, number, number, number, number]) {
		this.heaps = Array.append(this.heaps, heap)
	}

	vent(at: Vec3) {
		this.vents = Array.append(this.vents, at)
	}

	bird(bird: Bird) {
		this.birds = Array.append(this.birds, bird)
	}

	hanging(hang: Hang, stuff: Stuff, build: (pile: Pile) => void) {
		const pile = this.pile(stuff, 'hangs')
		pile.hang = hang
		build(pile)
		pile.hang = [0, 0, 0, 0]
	}
}
