// Drawn pieces are laid out as patches: rows of points with triangles between them.
import {Array, Number, Schema, Struct} from 'effect'

// The six corners of a cell's two triangles, as places in [behind above, above, behind, here].
const CUTS = {fronts: [0, 2, 1, 1, 2, 3], spirit: [0, 2, 3, 0, 3, 1], tails: [0, 1, 2, 2, 1, 3]} as const

export type Patch<Point> = {readonly faces: readonly number[]; readonly points: readonly Point[]}

// Which way a cell is cut in two.
export type Cut = typeof Cut.Type
const Cut = Schema.Literals(['fronts', 'spirit', 'tails'])

export type Grid<Point> = {
	readonly columns: number
	readonly cut: Cut
	readonly isHole: (column: number, row: number) => boolean
	readonly pointAt: (column: number, row: number) => Point
	readonly rows: number
}

// `columns` and `rows` count the cells: there is one point more each way.
export function patchOf<Point>(grid: Grid<Point>) {
	const wide = Number.increment(grid.columns)
	return {
		faces: Array.flatten(
			Array.makeBy(grid.columns * grid.rows, index => {
				const column = index % grid.columns
				const row = Math.floor(index / grid.columns)
				if (grid.isHole(column, row)) return []
				const first = row * wide + column
				return Array.map(CUTS[grid.cut], corner => first + (corner % 2) + (corner > 1 ? wide : 0))
			})
		),
		points: Array.makeBy(wide * Number.increment(grid.rows), index =>
			grid.pointAt(index % wide, Math.floor(index / wide))
		)
	} satisfies Patch<Point>
}

export function joinPatches<Point>(patches: readonly Patch<Point>[]) {
	return {
		faces: Array.flatten(
			Array.mapAccum(patches, 0, (start, patch) => [
				start + patch.points.length,
				Array.map(patch.faces, corner => start + corner)
			])[1]
		),
		points: Array.flatMap(patches, Struct.get('points'))
	} satisfies Patch<Point>
}
