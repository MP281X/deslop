// Draw lists cover a slightly wider lens. Reuse them only while the whole visible
// scene stays inside it. The mask remembers the view it was built from.
import {Array, MutableHashMap, Number, Option, pipe} from 'effect'

import {Mask, TRAVEL} from './mask.ts'
import type {BlockModel} from './pack.ts'
import type {ResidentSlot} from './streams.ts'
import {apart, dot} from './triple.ts'

import {atNum} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const TURN = 0.99863
const WATCH = [55, 57, 157, 159] as const

export type View = {
	readonly angle: number
	readonly areas: MutableHashMap.MutableHashMap<string, ResidentSlot>
	readonly aspect: number
	readonly door: boolean
	readonly eye: Vec3
	readonly frame: Float32Array
	readonly height: number
	readonly revision: number
	readonly sink: number
	readonly split: boolean
	readonly view: Float32Array
}

function widen(scale: number) {
	return 1 / (1 + 0.055 * (scale + 1 / scale))
}

export class Lists {
	readonly mask: Mask
	readonly wide = new Float32Array(16)
	private eye: Vec3 = [0, 0, 0]
	private forward: Vec3 = [0, 0, 0]
	private right: Vec3 = [0, 0, 0]
	private revision = -1
	private angle = 0
	private aspect = 0
	private height = 0
	private sink = 0
	private split = false
	private readonly status = new Float32Array(4)
	constructor(models: readonly BlockModel[]) {
		this.mask = new Mask(models)
	}
	private changed(next: View, forward: Vec3, right: Vec3) {
		if (Math.abs(this.sink - next.sink) > 0.02) return true
		if (this.split || next.split || next.door || next.revision !== this.revision) return true
		if (this.angle !== next.angle || this.aspect !== next.aspect || this.height !== next.height) return true
		if (apart(next.eye, this.eye) > TRAVEL || dot(forward, this.forward) < TURN || dot(right, this.right) < TURN) {
			return true
		}
		return Array.some(WATCH, (key, i) => this.status[i] !== next.frame[key])
	}
	refresh(next: View) {
		const forward: Vec3 = [atNum(next.view, 3), atNum(next.view, 7), atNum(next.view, 11)]
		const x = atNum(next.view, 0)
		const z = atNum(next.view, 8)
		const h = Math.hypot(x, z)
		const right: Vec3 = [x / h, 0, z / h]
		if (!this.changed(next, forward, right)) {
			this.mask.drift(next.eye)
			return false
		}
		this.eye = next.eye
		this.forward = forward
		this.right = right
		this.revision = next.revision
		this.angle = next.angle
		this.aspect = next.aspect
		this.height = next.height
		this.sink = next.sink
		this.split = next.split
		this.status.set(Array.map(WATCH, key => atNum(next.frame, key)))
		const wx = widen(h)
		const wy = widen(Math.hypot(atNum(next.view, 1), atNum(next.view, 5), atNum(next.view, 9)))
		this.wide.set(next.view)
		for (const i of [0, 4, 8, 12]) {
			this.wide.set([atNum(next.view, i) * wx, atNum(next.view, Number.increment(i)) * wy], i)
		}
		const walls = pipe(
			next.areas,
			MutableHashMap.values,
			Array.fromIterable,
			Array.flatMap(area => Array.map(Option.toArray(area.block), b => ({origin: area.origin, walls: b.regions.walls})))
		)
		this.mask.begin(walls, next.revision, this.wide, next.eye, next.frame)
		return true
	}
}
