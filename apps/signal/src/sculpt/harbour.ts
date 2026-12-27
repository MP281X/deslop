// Makes the ink harbour, by hand: `node src/sculpt/harbour.ts` from this app writes what the page loads and what the rules stand on.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Run by hand on a developer's machine: a dependency for two files is one too many.
import {writeFileSync} from 'node:fs'
import {gzipSync} from 'node:zlib'

import {Array, Function, Record, Tuple} from 'effect'

import {Clay} from './harbour-clay.ts'
import {buildBay, buildCarcass, buildFork, buildLast, buildYard} from './harbour-coast.ts'
import {buildWays} from './harbour-far.ts'
import {buildNear} from './harbour-near.ts'
import {GATE, GROYNE, OUTER, SLOPE} from './harbour-ways.ts'
import {placeText, toJson} from './numbers.ts'
import {frame} from './vectors.ts'

// What each number of a face is multiplied with to be kept as a byte: its kind, its shade, its sway and its corner.
const FACE = [1, 80, 254, 1]

// A lens is wider than a gap under a rope, so it meets both sides of a low rim from the planks to the rope.
function raiseRims(clay: Clay) {
	for (const slab of Array.filter(clay.slabs, one => one[8] === 'rim')) {
		const spot = frame([slab[0], slab[1], slab[2]], slab[6])
		for (const side of [-0.5, 0.5]) {
			const x = side * slab[3]
			const z = slab[4] * 0.5
			const top = 1.3 - slab[5]
			const a = clay.hidden(spot(x, 0, -z))
			const b = clay.hidden(spot(x, 0, z))
			const c = clay.hidden(spot(x, top, z))
			const d = clay.hidden(spot(x, top, -z))
			clay.solid.add(a, b, c, a, c, d)
		}
	}
}

// A header that says where each list starts, how long it is and of which kind, then the lists, each on a multiple of four bytes.
function pack(clay: Clay) {
	const [size, placed] = Array.mapAccum(
		[
			Tuple.make('p', new Int32Array(clay.corners.rounded(Function.constant(1000)))),
			Tuple.make('u', new Uint16Array(clay.places.rounded(Function.constant(65_000)))),
			Tuple.make('k', new Uint8Array(clay.info.rounded(index => FACE[index % 4] ?? 1))),
			Tuple.make('i', new Uint32Array(clay.drawn.rounded(Function.constant(1)))),
			Tuple.make('s', new Uint32Array(clay.solid.rounded(Function.constant(1))))
		],
		0,
		(start, list) => Tuple.make(start + Math.ceil(list[1].byteLength / 4) * 4, Tuple.make(start, list))
	)
	const header = new TextEncoder().encode(
		toJson(Record.fromIterableWith(placed, one => [one[1][0], [one[0], one[1][1].length, one[1][1].constructor.name]]))
	)
	const start = 4 + Math.ceil(header.length / 4) * 4
	const file = new Uint8Array(start + size)
	new DataView(file.buffer).setUint32(0, header.length, true)
	file.set(header, 4)
	for (const one of placed) file.set(new Uint8Array(one[1][1].buffer), start + one[0])
	return file
}

// Each file it is made of, by its path from this app.
export function harbourFiles() {
	const harbour = new Clay()
	buildNear(harbour)
	buildWays(harbour)
	buildYard(harbour)
	buildCarcass(harbour)
	buildFork(harbour)
	buildBay(harbour)
	buildLast(harbour)
	raiseRims(harbour)
	return [
		{content: gzipSync(pack(harbour), {level: 9}), path: 'src/harbour/harbour.bin'},
		{
			content: placeText({
				flues: [],
				lamps: harbour.lamps,
				mouth: GATE,
				parts: harbour.parts,
				points: [...GROYNE, ...SLOPE, ...OUTER, [4.51, 1.47, -64.5]],
				slabs: harbour.slabs,
				start: [0, 0, 0, 0, -0.077],
				workers: harbour.workers
			}),
			path: 'src/places/harbour.json'
		}
	]
}

for (const file of harbourFiles()) writeFileSync(file.path, file.content)
