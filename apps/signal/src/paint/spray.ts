// The same eight contacts that push the pool. A heel can loosen one leaf,
// scrape dry sand or throw a fan of water. Standing in water emits nothing.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import {DYE, MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'

import type {Environment} from '#render/environment.ts'
import type {Land} from '#rules/land.ts'
import {f32, forRange, larger} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'
import {WIND_UNIT} from '#rules/weather.ts'

const DOWNWIND = new Vec(WIND_UNIT.x, 0, WIND_UNIT.z)

export type Bank = {readonly foliage: Uint8Array; readonly land: Land; readonly sand: (x: number, z: number) => number}

export class Spray {
	private readonly at = new Vec()
	private readonly way = new Vec()
	private readonly pen: Pen
	private readonly roots: readonly Vec[]
	private readonly sand: Bank['sand']
	private readonly land: Land

	constructor(pen: Pen, bank: Bank) {
		this.pen = pen
		// Blender stores a stem-relative offset on both bottom corners. Keep one
		// anchor per tuft rather than treating every dry surface as a lawn.
		const view = new DataView(bank.foliage.buffer, bank.foliage.byteOffset, bank.foliage.byteLength)
		const roots = Array.empty<Vec>()
		forRange(0, view.byteLength / 20, i => {
			const j = i * 20
			if (view.getInt8(j + 11) !== 24) return
			const x = view.getInt16(j, true) / 512 - (view.getUint8(j + 17) - 128) / 128
			const y = view.getInt16(j + 2, true) / 512
			const z = view.getInt16(j + 4, true) / 512 - (view.getUint8(j + 18) - 128) / 128
			const last = roots[Number.decrement(roots.length)]
			if (Predicate.isUndefined(last) || Math.abs(last.x - x) + Math.abs(last.z - z) > 0.02) {
				roots[roots.length] = new Vec(x, y, z)
			}
		})
		this.roots = roots
		this.sand = bank.sand
		this.land = bank.land
	}

	draw(environment: Environment) {
		Array.forEach(environment.contacts, hit => {
			const born = f32(hit, 3)
			const age = environment.time - born
			if (born === 0 || age > 0.63) return
			const x = f32(hit, 0)
			const z = f32(hit, 1)
			const y = f32(hit, 2)
			const power = f32(hit, 6)
			const water = this.land.water(x, z)
			const wet = y < water
			const snow = Option.getOrUndefined(this.land.country)?.map.read(x, z, 'snow') ?? 0
			const wind = environment.wind(x, z, age * 0.5)
			if (power > 0.72 && Math.abs(x) < 20 && Math.abs(z) < 20) {
				pipe(
					this.roots,
					Array.findFirst(p => Math.abs(p.y - y) < 0.38 && (p.x - x) ** 2 + (p.z - z) ** 2 < 0.17),
					Option.map(tuft => this.leaf(tuft, age, wind, born))
				)
			}
			const bed = larger(Math.abs(x), Math.abs(z)) > 20 ? this.land.ground(x, z) : this.sand(x, z)
			if (!wet && (power < 0.83 - 0.44 * snow || Math.abs(bed - y) > 0.09)) return
			const dx = f32(hit, 4)
			const dz = f32(hit, 5)
			forRange(0, wet ? Math.ceil(2.6 * power) : 2, i => {
				const seed = grain(born, i)
				const side = (i % 2 === 0 ? 1 : -1) * (0.53 + seed) * power
				const back = 0.24 + grain(seed, 1) * 0.64
				const up = wet ? 1.15 + 0.77 * seed * power : 0.35 + 0.28 * seed
				const gravity = wet ? 9.81 : 1.8
				const life = wet ? (2 * up) / gravity : 0.41
				if (age >= life) return
				const u = age / life
				const drift = wind * age * (wet ? 0.28 : 1.7)
				this.way.put(side * dz - dx * back, 0, -side * dx - dz * back)
				this.at.put(x, wet ? water + 0.025 : y + 0.03, z).add(this.way, age * (1 - 0.3 * u))
				this.at.y += up * age - 0.5 * gravity * age * age
				this.at.add(DOWNWIND, drift * age)
				this.way.scale(1 - 0.6 * u).add(DOWNWIND, 2 * drift)
				this.way.y = up - gravity * age
				this.pen.choose(
					wet || seed < snow ? ink(MARK.line, DYE.white) : ink(MARK.brush, DYE.shade, DYE.paper),
					seed,
					1,
					0.02
				)
				this.pen.dart(
					this.at,
					this.way.unit(),
					(wet ? 0.092 : 0.16) * (1 - 0.45 * u),
					wet ? 0.012 : 0.038,
					0.38,
					0.1 + 0.85 * u
				)
			})
		})
	}

	private leaf(root: Vec, age: number, wind: number, born: number) {
		const u = age / 0.63
		const turn = grain(born, 8) * 6 + 5 * u
		this.at.set(root).add(DOWNWIND, age * (0.52 + wind * age))
		this.at.y += (1 - u) * (0.19 + u * 1.17)
		this.way.put(Math.cos(turn), 0.58 - u, Math.sin(turn)).unit()
		this.pen.choose(ink(MARK.piece, DYE.shade, DYE.ink), grain(born, 9), 1, 0.01)
		this.pen.dart(this.at, this.way, 0.112, 0.009 + 0.023 * Math.abs(Math.sin(turn)), 0.61, u * u)
	}
}
