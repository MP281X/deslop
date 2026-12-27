// The mesh all strokes of blades share: enough for eight knights, their dashes and the enemy, and never more.
import {Array, Number, Record} from 'effect'

import {BufferAttribute, BufferGeometry, DynamicDrawUsage} from 'three'

import type {Shine} from './daylight.ts'

import type {Vec3} from '#rules/math.ts'

export const STROKES = 18
// How many cuts across one stroke is drawn from.
export const COLUMNS = 28

const NOTHING = new Float32Array(COLUMNS * 6)

export type Cut = {readonly along: number; readonly behind: number; readonly lower: Vec3; readonly upper: Vec3}

export type Look = {readonly clip: number; readonly share: number; readonly shine: Shine; readonly stuff: number}

function numbers(each: number) {
	const attribute = new BufferAttribute(new Float32Array(STROKES * COLUMNS * 2 * each), each)
	attribute.setUsage(DynamicDrawUsage)
	return attribute
}

export class Strip {
	readonly geometry = new BufferGeometry()
	private readonly parts = {aF: numbers(4), aG: numbers(4), aQ: numbers(2), aT: numbers(3), position: numbers(3)}

	constructor() {
		for (const name of Record.keys(this.parts)) this.geometry.setAttribute(name, this.parts[name])
		this.geometry.setIndex(
			Array.flatMap(Array.range(0, Number.decrement(STROKES)), stroke =>
				Array.flatMap(Array.range(0, COLUMNS - 2), column => {
					const at = (stroke * COLUMNS + column) * 2
					return [at, Number.increment(at), at + 2, Number.increment(at), at + 3, at + 2]
				})
			)
		)
	}

	write(slot: number, column: number, cut: Cut, look: Look) {
		const vertex = (slot * COLUMNS + column) * 2
		this.parts.position.array.set([...cut.lower, ...cut.upper], vertex * 3)
		this.parts.aQ.array.set([cut.along * 4, -0.12, cut.along * 4, 1.12], vertex * 2)
		const key = [...look.shine.colour, look.stuff]
		const shade = [...look.shine.shade, slot * 0.37]
		const step = [look.clip, look.share, cut.behind]
		this.parts.aF.array.set([...key, ...key], vertex * 4)
		this.parts.aG.array.set([...shade, ...shade], vertex * 4)
		this.parts.aT.array.set([...step, ...step], vertex * 3)
	}

	hide(slot: number) {
		this.parts.position.array.set(NOTHING, slot * COLUMNS * 6)
		this.send(slot)
	}

	// Only this stroke goes to the chip.
	send(slot: number) {
		for (const part of Record.values(this.parts)) {
			const size = COLUMNS * 2 * part.itemSize
			if (part.updateRanges.length > STROKES * 4) {
				// Nobody has drawn for long.
				part.clearUpdateRanges()
				part.addUpdateRange(0, STROKES * size)
			} else {
				part.addUpdateRange(slot * size, size)
			}
			part.needsUpdate = true
		}
	}
}
