import {Grid, indexFaces} from '#render/faces.ts'
import type {Face, Terrain} from '#render/faces.ts'
import {Vec} from '#rules/vector.ts'

export class Surface {
	private readonly grid: Grid
	readonly point = new Vec()
	readonly normal = new Vec()
	private readonly near = new Vec()
	private readonly far = new Vec()
	constructor(terrain: Terrain) {
		this.grid = new Grid(indexFaces(terrain))
	}
	around(radius: number, see: (face: Face) => void) {
		this.near.put(this.point.x - radius, this.point.y - radius, this.point.z - radius)
		this.far.put(this.point.x + radius, this.point.y + radius, this.point.z + radius)
		this.grid.visit(this.near, this.far, see)
	}
	ray(from: Vec, way: Vec, length: number) {
		this.near.set(from)
		this.far.sum(from, way, length)
		const best = {distance: length, found: false}
		this.grid.visit(this.near, this.far, face => {
			const distance = face.hit(from, way, best.distance)
			if (distance <= best.distance) {
				this.normal.set(face.normal)
				best.distance = distance
				best.found = true
			}
		})
		if (best.found) this.point.sum(from, way, best.distance)
		return best.found
	}
}
