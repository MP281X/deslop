import {Array, MutableHashMap, MutableHashSet, Number, Option, Predicate, Schema} from 'effect'

import {forRange} from '#rules/math.ts'
import {FIELD, WORLD_SEED} from '#rules/watershed.ts'

export type Footprint = {readonly x: number; readonly z: number}
export type Request = {
	readonly i: number
	readonly j: number
	readonly marks: readonly Footprint[]
	readonly scale: number
}
export const REACH = 44
export function address(i: number, j: number) {
	return `${i}:${j}`
}

function across(value: number, visit: (index: number) => void) {
	forRange(Math.floor((value - REACH) / FIELD), Number.increment(Math.floor((value + REACH) / FIELD)), visit)
}
// Only footprints survive a reload, never pixels or invented links across a teleport.
export class Trail {
	revision = 0
	private readonly seen = MutableHashSet.empty<string>()
	readonly pages = MutableHashMap.empty<string, Footprint[]>()
	private readonly pending = Array.empty<Footprint>()
	private book = Option.none<IDBDatabase>()
	private last: Footprint = {x: Infinity, z: Infinity}

	constructor(signal: AbortSignal) {
		Option.map(Option.liftThrowable(() => indexedDB.open(`signal-atlas-${WORLD_SEED}`, 1))(), request => {
			request.addEventListener('upgradeneeded', () => {
				request.result.createObjectStore('trail', {keyPath: ['x', 'z']})
			})
			request.addEventListener('success', () => {
				const db: IDBDatabase = request.result
				if (signal.aborted) {
					db.close()
					return
				}
				signal.addEventListener('abort', () => {
					db.close()
				})
				this.book = Option.some(db)
				const read = db.transaction('trail').objectStore('trail').getAll()
				read.addEventListener('success', () => {
					const marks: readonly unknown[] = read.result
					for (const mark of Array.filter(marks, Schema.is(Schema.Struct({x: Schema.Int, z: Schema.Int})))) {
						this.add(mark)
					}
				})
				for (const mark of this.pending) this.save(mark)
				this.pending.length = 0
			})
		})
	}
	private save(mark: Footprint) {
		Option.match(this.book, {
			onNone: () => {
				this.pending[this.pending.length] = mark
			},
			onSome: db => {
				db.transaction('trail', 'readwrite').objectStore('trail').put(mark)
			}
		})
	}
	walk(at: Footprint) {
		const x = Number.round(at.x / 3, 0) * 3
		const z = Number.round(at.z / 3, 0) * 3
		if (x === this.last.x && z === this.last.z) return
		this.last = {x, z}
		if (this.add(this.last)) this.save(this.last)
	}
	private add(mark: Footprint) {
		const key = address(mark.x, mark.z)
		if (MutableHashSet.has(this.seen, key)) return false
		this.revision += 1
		MutableHashSet.add(this.seen, key)
		across(mark.x, i =>
			across(mark.z, j => {
				const page = address(i, j)
				const points = Option.getOrUndefined(MutableHashMap.get(this.pages, page))
				if (Predicate.isUndefined(points)) MutableHashMap.set(this.pages, page, [mark])
				else points[points.length] = mark
			})
		)
		return true
	}
}
