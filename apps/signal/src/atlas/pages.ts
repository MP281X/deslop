// The painted pages of the map. A worker paints them one at a time, the nearest that is missing or out of date first.
import {Array, MutableHashMap, Number, Option, Predicate, pipe} from 'effect'

import type {View} from './navigation.ts'
import {address} from './trail.ts'
import type {Request, Trail} from './trail.ts'
import type {AtlasWork} from './worker.ts'

import {forRange} from '#rules/math.ts'
import {FIELD} from '#rules/watershed.ts'
import {hire} from '#stretch/workers.ts'
import {Workshop} from '#stretch/workshop.ts'

type Tile = {readonly bitmap: ImageBitmap; readonly count: number; frame: number}

// Pixels a metre is painted with.
function resolution(unit: number) {
	if (unit < 1.6) return 1
	return unit < 3 ? 3 : 6
}

export class Pages {
	private asked = Option.none<Request>()
	private readonly changed: () => void
	private frame = 0
	private readonly parcel: ArrayBuffer
	private readonly tiles = MutableHashMap.empty<string, Tile>()
	private readonly trail: Trail
	private readonly workshop = new Workshop<AtlasWork>(fails => {
		const worker = hire<AtlasWork>(new Worker(new URL('worker.ts', import.meta.url), {type: 'module'}), {
			answers: bitmap => {
				this.receive(bitmap)
			},
			fails: () => {
				fails(performance.now())
			}
		})
		worker.send(this.parcel, [])
		return worker
	})

	constructor(parcel: ArrayBuffer, trail: Trail, changed: () => void) {
		this.parcel = parcel
		this.trail = trail
		this.changed = changed
	}

	close() {
		this.workshop.close()
		for (const tile of MutableHashMap.values(this.tiles)) tile.bitmap.close()
	}

	// Every picture, or a page whose worker crashed would wait for the next pan.
	ask() {
		Option.map(this.asked, request => {
			this.workshop.ask(address(request.i, request.j), performance.now(), request)
		})
	}

	private receive(bitmap: ImageBitmap) {
		Option.map(this.asked, request => {
			const key = address(request.i, request.j)
			pipe(
				this.tiles,
				MutableHashMap.get(key),
				Option.map(old => old.bitmap.close())
			)
			MutableHashMap.set(this.tiles, key, {bitmap, count: request.marks.length, frame: this.frame})
			this.asked = Option.none()
			this.workshop.answers(key)
			this.changed()
		})
	}

	draw(g: CanvasRenderingContext2D, view: View, unit: number) {
		this.frame += 1
		const left = view.x - g.canvas.width / (2 * unit)
		const top = view.z - g.canvas.height / (2 * unit)
		const scale = resolution(unit)
		const next = {distance: Infinity, request: Option.none<Request>()}
		forRange(Math.floor(left / FIELD), Math.ceil((left + g.canvas.width / unit) / FIELD), i => {
			forRange(Math.floor(top / FIELD), Math.ceil((top + g.canvas.height / unit) / FIELD), j => {
				const marks = Option.getOrUndefined(MutableHashMap.get(this.trail.pages, address(i, j)))
				const tile = MutableHashMap.get(this.tiles, address(i, j))
				if (Predicate.isUndefined(marks)) return
				Option.map(tile, one => {
					this.lay(g, one, {x: (i * FIELD - left) * unit, z: (j * FIELD - top) * unit}, FIELD * unit)
				})
				if (Option.exists(tile, one => one.count === marks.length && one.bitmap.width >= scale * FIELD)) return
				const distance = Math.hypot((i + 0.5) * FIELD - view.x, (j + 0.5) * FIELD - view.z)
				if (distance >= next.distance) return
				next.distance = distance
				next.request = Option.some({i, j, marks, scale})
			})
		})
		// He walks on while it is painted: the page must know which marks it was painted from.
		if (Option.isNone(this.asked)) {
			this.asked = Option.map(next.request, request => ({...request, marks: Array.copy(request.marks)}))
		}
		if (MutableHashMap.size(this.tiles) > 96) this.forget()
	}

	private lay(g: CanvasRenderingContext2D, tile: Tile, at: {readonly x: number; readonly z: number}, size: number) {
		const shown = tile
		shown.frame = this.frame
		const x = Number.round(at.x, 0)
		const z = Number.round(at.z, 0)
		g.drawImage(tile.bitmap, x, z, Number.round(at.x + size, 0) - x, Number.round(at.z + size, 0) - z)
	}

	private forget() {
		MutableHashMap.forEach(this.tiles, (tile, key) => {
			if (tile.frame === this.frame) return
			tile.bitmap.close()
			MutableHashMap.remove(this.tiles, key)
		})
	}
}
