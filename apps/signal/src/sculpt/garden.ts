// Makes the garden over the city, by hand: `node src/sculpt/garden.ts` from this app writes what the page loads and what the rules stand on.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Run by hand on a developer's machine: a dependency for two files is one too many.
import {writeFileSync} from 'node:fs'
import {gzipSync} from 'node:zlib'

import {Bed} from './garden-bed.ts'
import {buildBench, buildFloor, buildHouse, buildPergola} from './garden-first.ts'
import {buildBehind, buildOrangery, buildSwallows} from './garden-last.ts'
import {Stairs} from './garden-stairs.ts'
import {COURT, buildCourt, buildManor, buildNursery} from './garden-upper.ts'
import {placeText} from './numbers.ts'

// Three counts, nine numbers for each corner, then the triangles: what is opaque, what is not, and what is solid.
function pack(bed: Bed) {
	const drawn = [...bed.drawn.plain(), ...bed.air.plain()]
	const solid = bed.solid.plain()
	const corners = bed.corners.plain()
	const file = new Uint8Array(12 + (corners.length + drawn.length + solid.length) * 4)
	const lists = new Uint32Array(file.buffer)
	lists.set([corners.length / 9, drawn.length, bed.drawn.length])
	new Float32Array(file.buffer).set(corners, 3)
	for (const part of [
		{from: 3 + corners.length, list: drawn},
		{from: 3 + corners.length + drawn.length, list: solid}
	]) {
		lists.set(part.list, part.from)
	}
	return file
}

// Each file it is made of, by its path from this app.
export function gardenFiles() {
	const bed = new Bed()
	buildFloor(bed)
	const stairs = new Stairs(bed)
	stairs.build()
	buildHouse(bed)
	buildPergola(bed)
	buildBench(bed)
	const nursery = buildNursery(bed, stairs.top, stairs.exit)
	const manor = buildManor(bed, stairs.top)
	buildCourt(bed, stairs.top)
	const orangery = buildOrangery(bed, stairs.top)
	buildBehind(bed)
	buildSwallows(bed)
	return [
		{content: gzipSync(pack(bed), {level: 9}), path: 'src/garden/garden.bin'},
		{
			content: placeText({
				flues: [],
				gardeners: [nursery, manor, orangery],
				points: [
					[0, 0, 0],
					[0.44, 0, -4.44],
					[3.54, stairs.top, -stairs.exit],
					[2.26, stairs.top, -17],
					[0.24, stairs.top, -22.5],
					[0.12, stairs.top, -31],
					[COURT, stairs.top, -37.5],
					[COURT, stairs.top, -54.7],
					[COURT, stairs.top + 1.539, -59.11],
					[COURT, stairs.top + 1.539, -69.98]
				],
				slabs: bed.slabs,
				start: [0, 0, 0, 0, -0.087]
			}),
			path: 'src/places/garden.json'
		}
	]
}

for (const file of gardenFiles()) writeFileSync(file.path, file.content)
