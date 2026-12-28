// Two grounds never meet on the side of a triangle. Every corner learns what lies around it; a triangle then knows two
// grounds and each of its corners how much of the second, so the brush can lay one over the other. A corner that serves two
// pairs of grounds is doubled.
import {Array, MutableHashMap, Number, Option, Tuple, pipe} from 'effect'

import {atNum, forRange, larger} from '#rules/math.ts'

const CORNER_BYTES = 32
// The same in floats and whole numbers.
const CORNER_WORDS = 8
// Kinds of ground in one stretch.
const GROUNDS = 8
// In a corner's bytes: how much of the second ground, its colour, and the number of both.
const SHARE = 15
const TONE = 24
const PAIR = 28

type Pair = readonly [one: number, two: number]

export class MeetingGrounds {
	private readonly bytes: Uint8Array<ArrayBuffer>
	private readonly copies = MutableHashMap.empty<number, number>()
	private readonly corners: number
	private readonly floats: Float32Array
	private readonly index: Uint32Array<ArrayBuffer>
	private readonly made = Array.empty<Uint8Array>()
	private readonly shares: Float32Array
	private readonly signed: Int8Array
	private readonly sums: Float32Array
	private readonly tones: Float32Array
	// The place of every corner: those within 5 cm are one.
	private readonly where: Uint32Array

	constructor(vertex: Uint8Array, index: Uint32Array) {
		this.bytes = Uint8Array.from(vertex)
		this.floats = new Float32Array(this.bytes.buffer)
		this.signed = new Int8Array(this.bytes.buffer)
		this.index = Uint32Array.from(index)
		this.corners = vertex.byteLength / CORNER_BYTES
		this.where = new Uint32Array(this.corners)
		const places = this.settle()
		this.shares = new Float32Array(places * GROUNDS)
		this.tones = new Float32Array(places * 3)
		this.sums = new Float32Array(places)
	}

	private settle() {
		const places = MutableHashMap.empty<number, number>()
		forRange(0, this.corners, corner => {
			const key = Array.reduce(
				[0, 1, 2],
				0,
				(sum, axis) => sum * 131_072 + Number.round(atNum(this.floats, corner * CORNER_WORDS + axis) * 20, 0) + 65_536
			)
			this.where[corner] = pipe(
				places,
				MutableHashMap.get(key),
				Option.getOrElse(() => {
					const place = MutableHashMap.size(places)
					MutableHashMap.set(places, key, place)
					return place
				})
			)
		})
		return MutableHashMap.size(places)
	}

	private pairOf(triangle: number) {
		const both = atNum(this.bytes, atNum(this.index, triangle * 3) * CORNER_BYTES + PAIR)
		return Array.make(both % GROUNDS, Math.floor(both / 16) % GROUNDS)
	}

	private gather(triangle: number) {
		const [one, two] = this.pairOf(triangle)
		forRange(triangle * 3, triangle * 3 + 3, at => {
			const corner = atNum(this.index, at)
			const place = atNum(this.where, corner)
			const share = larger(0, atNum(this.signed, corner * CORNER_BYTES + SHARE) / 127)
			this.shares[place * GROUNDS + one] = atNum(this.shares, place * GROUNDS + one) + (1 - share)
			this.shares[place * GROUNDS + (two ?? 0)] = atNum(this.shares, place * GROUNDS + (two ?? 0)) + share
			forRange(0, 3, c => {
				this.tones[place * 3 + c] =
					atNum(this.tones, place * 3 + c) + atNum(this.bytes, corner * CORNER_BYTES + TONE + c)
			})
			this.sums[place] = Number.increment(atNum(this.sums, place))
		})
	}

	// The two grounds there is most of; where there is but one, none.
	private strongest(triangle: number) {
		const amounts = Array.makeBy(GROUNDS, ground =>
			Array.reduce([0, 1, 2], 0, (sum, side) => {
				const place = atNum(this.where, atNum(this.index, triangle * 3 + side))
				return sum + atNum(this.shares, place * GROUNDS + ground) / atNum(this.sums, place)
			})
		)
		function most(but: number, least: number) {
			return Array.reduce(amounts, {amount: least, ground: -1}, (best, amount, ground) =>
				ground !== but && amount > best.amount ? {amount, ground} : best
			).ground
		}
		const one = most(-1, -1)
		const two = most(one, 0.02)
		return two < 0 ? Option.none() : Option.some(Tuple.make(one, two))
	}

	// The number of a corner that serves this pair.
	private corner(at: number, pair: Pair) {
		const corner = atNum(this.index, at)
		const side = at % 3 === 0 ? 0 : 1
		return pipe(
			this.copies,
			MutableHashMap.get(corner * 4096 + side * 2048 + pair[0] * 64 + pair[1]),
			Option.getOrElse(() => {
				const place = atNum(this.where, corner)
				const row = Uint8Array.from(this.bytes.subarray(corner * CORNER_BYTES, Number.increment(corner) * CORNER_BYTES))
				const one = atNum(this.shares, place * GROUNDS + pair[0])
				const two = atNum(this.shares, place * GROUNDS + pair[1])
				row[SHARE] = Number.round((127 * two) / larger(one + two, 1e-6), 0)
				forRange(0, 3, c => {
					row[TONE + c] = Number.round(atNum(this.tones, place * 3 + c) / atNum(this.sums, place), 0)
				})
				row[PAIR] = pair[0] + pair[1] * 16
				const made = this.corners + this.made.length
				this.made[this.made.length] = row
				MutableHashMap.set(this.copies, corner * 4096 + side * 2048 + pair[0] * 64 + pair[1], made)
				return made
			})
		)
	}

	// The same land, with the corners that were doubled at its end.
	meet() {
		const triangles = Math.floor(this.index.length / 3)
		forRange(0, triangles, triangle => {
			this.gather(triangle)
		})
		const index = Uint32Array.from(this.index)
		forRange(0, triangles, triangle => {
			const own = this.pairOf(triangle)
			pipe(
				this.strongest(triangle),
				Option.filter(pair => !(Array.contains(own, pair[0]) && Array.contains(own, pair[1]))),
				Option.map(pair => {
					forRange(triangle * 3, triangle * 3 + 3, at => {
						index[at] = this.corner(at, pair)
					})
				})
			)
		})
		const vertex = new Uint8Array((this.corners + this.made.length) * CORNER_BYTES)
		vertex.set(this.bytes)
		Array.forEach(this.made, (row, nth) => {
			vertex.set(row, (this.corners + nth) * CORNER_BYTES)
		})
		return {index, vertex}
	}
}
