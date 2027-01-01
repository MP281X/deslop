// One entry per broken object, not per shard. The immutable field lists can be
// shared by speculative copies; a correction never mutates the settled fight.
import {Array, HashMap, HashSet, Number, Option, Order, Predicate, Schema, String, pipe} from 'effect'

import {Reader, Writer} from './bytes.ts'
import {f64, forRange} from './math.ts'
import type {Spot} from './math.ts'
import {locationOf} from './stock.ts'
import {Material} from './structures.ts'
import {FIELD, fieldKey} from './survey.ts'
import {HZ} from './wire.ts'

const Substance = Schema.Literals([...Material.literals, 'earth', 'sand'])
export const SCAR_WORDS = 10
const NEIGHBOURS = Array.cartesian([-1, 0, 1], [-1, 0, 1])
export const WRECKAGE = 5
export const FALL = 98
export const LAMP_DROP = 54
// Negative spans are traces rather than trees. Keep them out of the solid key space.
export const TRACE = {chip: -2, gouge: -5, impact: -4, skid: -3} as const
export type Scar = Spot & {
	readonly angle: number
	readonly changed: number
	readonly fire: number
	readonly ground: number
	readonly key: string
	// Trunk height, -1 for a torn canopy, or a non-blocking trace.
	readonly length: number
	readonly material: typeof Substance.Type
	readonly out: number
	readonly tick: number
}
function field(at: Spot) {
	return fieldKey(Math.floor(Math.fround(at.x) / FIELD), Math.floor(Math.fround(at.z) / FIELD))
}
function values(s: Scar) {
	return [
		s.x,
		s.y,
		s.z,
		s.ground,
		s.angle,
		s.length,
		Array.takeWhile(Substance.literals, m => m !== s.material).length,
		s.tick,
		s.fire,
		s.out
	]
}
function scar(read: () => number) {
	const x = read()
	const y = read()
	const z = read()
	const ground = read()
	const angle = read()
	const length = read()
	const material = Substance.literals[read()] ?? 'stone'
	const tick = read()
	return {
		angle,
		changed: tick,
		fire: read(),
		ground,
		key: locationOf(x, y, z, length),
		length,
		material,
		out: read(),
		tick,
		x,
		y,
		z
	} satisfies Scar
}

export class Wreckage {
	// Only a removed solid can invalidate contacts and the GPU visibility mask.
	// Cosmetic marks must not move a fighter's cached survey on one page only.
	removed = HashSet.empty<string>()
	get intact() {
		return HashSet.size(this.removed) === 0
	}
	tick = 0
	fields = HashMap.empty<number, readonly Scar[]>()
	active: readonly Scar[] = []
	get empty() {
		return HashMap.size(this.fields) === 0
	}
	private inField(key: number) {
		return Option.getOrUndefined(HashMap.get(this.fields, key)) ?? []
	}
	nearby(x: number, z: number) {
		const i = Math.floor(x / FIELD)
		const j = Math.floor(z / FIELD)
		return Array.flatMap(NEIGHBOURS, offset => this.inField(fieldKey(i + offset[0], j + offset[1])))
	}
	find(at: Spot & {readonly key: string}) {
		for (const one of this.inField(field(at))) if (one.key === at.key) return one
		return undefined
	}
	take(other: Wreckage) {
		this.fields = other.fields
		this.removed = other.removed
		this.active = other.active
		this.tick = other.tick
	}
	protected remember(one: Scar) {
		if (one.length > TRACE.chip) this.removed = HashSet.add(this.removed, one.key)
		const key = field(one)
		const others = Array.filter(this.inField(key), old => old.key !== one.key)
		this.fields = HashMap.set(this.fields, key, [...others, one])
		this.active = Array.filter(this.active, s => s.key !== one.key)
		// Restoring in field order must not change which fire gets there first.
		if (this.recent(one)) {
			this.active = Array.sort(
				[...this.active, one],
				Order.combineAll([
					Order.mapInput(Number.Order, (s: Scar) => s.tick),
					Order.mapInput(String.Order, (s: Scar) => s.key)
				])
			)
		}
	}
	private recent(s: Scar) {
		return this.tick - s.changed < 2 * HZ || s.out >= this.tick - HZ
	}
	protected prune() {
		if (Array.some(this.active, s => !this.recent(s))) this.active = Array.filter(this.active, s => this.recent(s))
	}
	// Compact changes after the input journal, including those outside the seat's replay horizon.
	changes(since: number) {
		const changed = Array.filter(this.active, s => s.changed > since)
		if (Array.isArrayEmpty(changed)) return Option.none<Uint8Array<ArrayBuffer>>()
		const writer = new Writer(1 + changed.length * 37)
		writer.u8(WRECKAGE)
		for (const s of changed) {
			Array.forEach(values(s), (n, k) => {
				if (k < 6) writer.f32(n)
				else if (k === 6) writer.u8(n)
				else writer.u32(n)
			})
		}
		return Option.some(writer.bytes)
	}
	receive(bytes: Uint8Array) {
		const reader = new Reader(bytes)
		reader.u8()
		while (!reader.over) {
			const cursor = {at: 0}
			const one = scar(() => {
				const i = cursor.at
				cursor.at += 1
				if (i < 6) return reader.f32()
				return i === 6 ? reader.u8() : reader.u32()
			})
			const old = this.find(one)
			if (
				Predicate.isUndefined(old) ||
				old.ground !== one.ground ||
				old.fire !== one.fire ||
				old.out !== one.out ||
				old.tick !== one.tick ||
				old.angle !== one.angle
			) {
				this.remember(one)
			}
		}
	}
	// The variable tail precedes the two rules words. No history on the hot rollback tape.
	snapshot(page: Float64Array) {
		if (HashMap.size(this.fields) === 0) return page
		const list = pipe(HashMap.values(this.fields), Array.fromIterable, Array.flatten)
		const result = new Float64Array(page.length + list.length * SCAR_WORDS)
		result.set(page)
		Array.forEach(list, (s, i) => result.set(values(s), page.length - 2 + i * SCAR_WORDS))
		result.set(page.subarray(-2), result.length - 2)
		return result
	}
	restore(tail: Float64Array, tick: number) {
		this.fields = HashMap.empty()
		this.removed = HashSet.empty()
		this.tick = tick
		this.active = []
		forRange(0, tail.length / SCAR_WORDS, i => {
			const cursor = {at: i * SCAR_WORDS}
			this.remember(
				scar(() => {
					const n = f64(tail, cursor.at)
					cursor.at = Number.increment(cursor.at)
					return n
				})
			)
		})
	}
}
