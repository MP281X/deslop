// The same eight contacts that push the pool. Wet contacts go to the instanced
// droplet fan, leaving the pen budget for loose leaves, dry sand and snow.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import type {FightEffect, Kit, Landscape, Picture} from './effect.ts'
import {MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'
import {DYE, VALUES, within} from './values.ts'

import {f32, forRange, larger, lerp} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'
import {WIND_UNIT} from '#rules/weather.ts'

const SPRAY = VALUES.spray
const GRAIN = VALUES.spray.grain
const LEAF = VALUES.spray.leaf

const DOWNWIND = new Vec(WIND_UNIT.x, 0, WIND_UNIT.z)
// The tufts and the sand of the Lagoon lie within so many metres of its middle.
const LAGOON = 20

// One contact, in this picture.
class Kick {
	readonly at = new Vec()
	readonly way = new Vec()
	age = 0
	born = 0
	power = 0
	snow = 0
	wind = 0
	read(words: Float32Array, wall: number) {
		this.at.put(f32(words, 0), f32(words, 2), f32(words, 1))
		this.way.put(f32(words, 4), 0, f32(words, 5))
		this.born = f32(words, 3)
		this.age = wall - this.born
		this.power = f32(words, 6)
	}
	feel(land: Landscape['land'], air: Picture['environment']) {
		this.snow = Option.getOrUndefined(land.country)?.map.read(this.at.x, this.at.z, 'snow') ?? 0
		this.wind = air.wind(this.at.x, this.at.z, this.age * 0.5)
	}
}

export class Spray implements FightEffect {
	private readonly bank: Landscape
	private readonly pen: Pen
	private readonly tufts: readonly Vec[]
	private readonly now = new Kick()
	private readonly at = new Vec()
	private readonly way = new Vec()
	// Blender stores a stem-relative offset on both bottom corners. Keep one
	// anchor per tuft rather than treating every dry surface as a lawn.
	constructor(kit: Kit) {
		this.bank = kit.bank
		this.pen = kit.pen
		const view = new DataView(kit.bank.foliage.buffer, kit.bank.foliage.byteOffset, kit.bank.foliage.byteLength)
		const tufts = Array.empty<Vec>()
		forRange(0, view.byteLength / 20, i => {
			const j = i * 20
			if (view.getInt8(j + 11) !== 24) return
			const x = view.getInt16(j, true) / 512 - (view.getUint8(j + 17) - 128) / 128
			const y = view.getInt16(j + 2, true) / 512
			const z = view.getInt16(j + 4, true) / 512 - (view.getUint8(j + 18) - 128) / 128
			const last = tufts[Number.decrement(tufts.length)]
			if (Predicate.isUndefined(last) || Math.abs(last.x - x) + Math.abs(last.z - z) > 0.02) {
				tufts[tufts.length] = new Vec(x, y, z)
			}
		})
		this.tufts = tufts
	}

	draw(frame: Picture) {
		for (const words of frame.environment.contacts) {
			this.now.read(words, frame.wall)
			if (this.now.born !== 0 && this.now.age <= VALUES.spray.leaf.lasts) this.kick(this.now, frame.environment)
		}
	}
	private kick(kick: Kick, air: Picture['environment']) {
		// What is under water goes to the droplets.
		if (kick.at.y < this.bank.land.water(kick.at.x, kick.at.z)) return
		kick.feel(this.bank.land, air)
		const isLagoon = larger(Math.abs(kick.at.x), Math.abs(kick.at.z)) <= LAGOON
		if (kick.power > SPRAY.leaf.power && isLagoon) {
			pipe(
				this.tufts,
				Array.findFirst(
					p => Math.abs(p.y - kick.at.y) < 0.38 && (p.x - kick.at.x) ** 2 + (p.z - kick.at.z) ** 2 < 0.17
				),
				Option.map(tuft => {
					this.leaf(tuft, kick)
				})
			)
		}
		if (kick.power < lerp(SPRAY.power.dry, SPRAY.power.snow, kick.snow) || kick.age >= SPRAY.grain.life) return
		const bed = isLagoon ? this.bank.sand(kick.at.x, kick.at.z) : this.bank.land.ground(kick.at.x, kick.at.z)
		if (Math.abs(bed - kick.at.y) > 0.09) return
		forRange(0, SPRAY.grain.count, i => {
			this.grain(kick, i)
		})
	}

	private grain(kick: Kick, i: number) {
		const seed = grain(kick.born, i)
		const aside = (i % 2 === 0 ? 1 : -1) * within(GRAIN.side, seed) * kick.power
		const behind = within(GRAIN.back, grain(seed, 1))
		const rises = within(GRAIN.up, seed)
		const old = kick.age / GRAIN.life
		const drift = kick.wind * kick.age * 1.7
		this.way.put(aside * kick.way.z - kick.way.x * behind, 0, -aside * kick.way.x - kick.way.z * behind)
		this.at.put(kick.at.x, kick.at.y + 0.03, kick.at.z).add(this.way, kick.age * (1 - 0.3 * old))
		this.at.y += rises * kick.age - GRAIN.falls * kick.age * kick.age
		this.at.add(DOWNWIND, drift * kick.age)
		this.way.scale(1 - 0.6 * old).add(DOWNWIND, 2 * drift)
		this.way.y = rises - 2 * GRAIN.falls * kick.age
		this.pen.choose(
			seed < kick.snow ? ink(MARK.line, DYE.white) : ink(MARK.brush, DYE.shade, DYE.paper),
			seed,
			GRAIN.lift
		)
		this.pen.fade(within(GRAIN.wear, old))
		this.pen.dart(this.at, this.way.unit().scale(GRAIN.long * (1 - 0.45 * old)), GRAIN.width, GRAIN.tip)
	}

	private leaf(tuft: Vec, kick: Kick) {
		const old = kick.age / LEAF.lasts
		const turn = grain(kick.born, 8) * 6 + 5 * old
		this.at.set(tuft).add(DOWNWIND, kick.age * (0.52 + kick.wind * kick.age))
		this.at.y += (1 - old) * (0.19 + old * 1.17)
		this.way
			.put(Math.cos(turn), 0.58 - old, Math.sin(turn))
			.unit()
			.scale(LEAF.long)
		this.pen.choose(ink(MARK.piece, DYE.shade, DYE.ink), grain(kick.born, 9), LEAF.lift, 1)
		this.pen.fade(old * old)
		this.pen.dart(this.at, this.way, within(LEAF.width, Math.abs(Math.sin(turn))), LEAF.tip)
	}
}
