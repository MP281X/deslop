import {Array, MutableHashMap, Number, Option, Predicate} from 'effect'

import type {Engine} from './engine.ts'

import type {Country} from '#rules/country.ts'
import {f32, forRange, larger} from '#rules/math.ts'
import type {Solid} from '#rules/solid.ts'
import {FIELD, PITCH, scatter} from '#rules/watershed.ts'

// Every child covers exactly one quarter of a parent's samples. Odd
// vertices move onto the parent's diagonal before the coarser tile replaces
// them. Both sides of a boundary use global lattice coordinates, even at -1.
const CELLS = 25
const STRIDE = 12
const GRID = 26 * 26
const ROOT = 16
const SIDE = CELLS * PITCH

type Tile = {readonly buffer: GPUBuffer; count: number; last: number; wet: boolean}
type View = (x: number, z: number, r: number) => boolean
type Upload = (values: Float32Array) => void

export function elevation(country: Country, values: Float32Array, x: number, z: number, step: number) {
	const state = {wet: false}
	forRange(0, GRID, k => {
		const i = x + (k % 26) * step
		const j = z + Math.floor(k / 26) * step
		const a = i - step * 2 * Math.floor(i / (step * 2))
		const b = j - step * 2 * Math.floor(j / (step * 2))
		const point = country.map.node(i, j)
		const lo = country.map.node(i - a, j - b)
		const hi = country.map.node(i + a, j + b)
		const h = (lo.bed + hi.bed) * 0.5
		const w = (lo.water + hi.water) * 0.5
		if (point.bed <= point.water || h <= w) state.wet = true
		const dx = (country.map.node(i - step, j).bed - country.map.node(i + step, j).bed) / (2 * step * PITCH)
		const dz = (country.map.node(i, j - step).bed - country.map.node(i, j + step).bed) / (2 * step * PITCH)
		values.set(
			[
				i * PITCH,
				point.bed,
				j * PITCH,
				step * SIDE,
				dx,
				dz,
				point.grove,
				point.snow,
				h,
				w,
				point.water,
				scatter(i, j, country.map.seed)
			],
			k * STRIDE
		)
	})
	return state.wet
}

// A timber, a broken pilaster, the trunk or one lobe of a crown. The GPU
// expands the same dimensions and axes that the foot and blade query.
function structure(s: Solid, seed: number, snow: number, emit: Upload) {
	const axis = s.axes[0]
	const tree = s.name === 'pine' || s.name === 'oak' || s.name === 'orchard'
	const rough = s.name === 'ruin' || s.name === 'outcrop' || s.name === 'column' || s.name === 'causeway'
	const timber = tree ? 8 : 1
	const kind = rough ? 2 : timber
	function piece(x: number, y: number, z: number, r: number, t: number, material: number) {
		emit(new Float32Array([x, y, z, material, r, t, r, seed, axis.x, axis.z, snow, 0]))
	}
	emit(
		new Float32Array([
			s.centre.x,
			s.centre.y,
			s.centre.z,
			kind,
			s.half.x,
			s.half.y,
			s.half.z,
			seed,
			axis.x,
			axis.z,
			snow,
			s.name === 'outcrop' ? 1 : 0
		])
	)
	if (s.name === 'column') {
		piece(s.centre.x, s.y1 - 0.17, s.centre.z, s.half.x * 1.48, 0.24, 2)
		piece(s.centre.x, s.y1 - 0.56, s.centre.z, s.half.x * 1.22, 0.13, 2)
	}
	if (s.name === 'pier' && seed > 0.47) {
		piece(s.centre.x, s.y1 + 0.16, s.centre.z, 0.12, 0.17, 6)
		piece(s.centre.x, s.y1 + 0.36, s.centre.z, 0.17, 0.035, 1)
	}
	if (!tree) return
	const pine = s.name === 'pine'
	const count = Math.floor(8 + seed * 6)
	forRange(0, count, k => {
		const u = k / count
		const turn = seed * 47 + k * 2.39
		const size = s.half.y * (0.55 + 0.21 * seed)
		const radius = pine ? size * (1 - u * 0.68) : size * (0.69 + 0.22 * Math.sin(turn * 3))
		const reach = pine ? 0.13 : size * (0.58 + 0.31 * Math.cos(turn * 2))
		const y = s.centre.y + s.half.y * (u * (pine ? 1.18 : 0.58) + (pine ? -0.04 : 0.47))
		if (!pine && k % 2 === 0) {
			const dx = Math.sin(turn)
			const dz = Math.cos(turn)
			const length = reach / 2
			const lift = s.half.y * 0.24
			const girth = s.half.x * 0.56
			emit(
				new Float32Array([
					s.centre.x + dx * length,
					y - lift,
					s.centre.z + dz * length,
					9,
					girth,
					lift,
					girth,
					seed,
					dx,
					dz,
					snow,
					length
				])
			)
		}
		const material = s.name === 'orchard' && k % 3 === 0 ? 5 : 3
		piece(
			s.centre.x + reach * Math.sin(turn),
			y,
			s.centre.z + reach * Math.cos(turn),
			radius,
			pine ? s.half.y * 0.31 : radius * 0.73,
			pine ? 4 : material
		)
	})
}

export function highlands(engine: Engine, country: Country) {
	const device = engine.device
	const cache = MutableHashMap.empty<string, Tile>()
	const bank = Array.empty<Tile>()
	const terrain = Array.empty<Tile>()
	const rivers = Array.empty<Tile>()
	const grass = Array.empty<Tile>()
	const trees = Array.empty<Tile>()
	const shade = Array.empty<Tile>()
	const shadeTrees = Array.empty<Tile>()
	const eye = {tick: 0, x: 0, z: 0}
	const values = new Float32Array(1024 * STRIDE)
	const indices = new Uint16Array(CELLS * CELLS * 6)
	forRange(0, CELLS * CELLS, k => {
		const i = k + Math.floor(k / CELLS)
		indices.set([i, i + 26, i + 27, i, i + 27, Number.increment(i)], k * 6)
	})
	const order = device.createBuffer({size: indices.byteLength, usage: GPUBufferUsage.INDEX + GPUBufferUsage.COPY_DST})
	device.queue.writeBuffer(order, 0, indices)
	engine.stats.addBuffer(order.size)

	function obtain(key: string, fill: () => {count: number; wet: boolean}) {
		const known = Option.getOrUndefined(MutableHashMap.get(cache, key))
		if (Predicate.isNotUndefined(known)) {
			known.last = eye.tick
			return known
		}
		const index = Number.decrement(bank.length)
		const spare = bank[index]
		if (Predicate.isNotUndefined(spare)) bank.length = index
		const buffer =
			spare?.buffer ??
			device.createBuffer({size: values.byteLength, usage: GPUBufferUsage.COPY_DST + GPUBufferUsage.VERTEX})
		if (Predicate.isUndefined(spare)) engine.stats.addBuffer(buffer.size)
		const slot = {buffer, last: eye.tick, ...fill()}
		if (slot.count > 0) device.queue.writeBuffer(buffer, 0, values, 0, slot.count * STRIDE)
		MutableHashMap.set(cache, key, slot)
		return slot
	}
	function distance(x: number, z: number, size: number) {
		return larger(Math.abs(x + size / 2 - eye.x), Math.abs(z + size / 2 - eye.z)) - size / 2
	}
	function patch(x: number, z: number, step: number, visible: View) {
		const size = step * SIDE
		const a = x * PITCH
		const b = z * PITCH
		const d = distance(a, b, size)
		if (d > 720) return
		const cove = larger(Math.abs(eye.x), Math.abs(eye.z)) < 190 && a <= 0 && b <= 0 && a >= -size && b >= -size
		if (step > 1 && (d < size * 1.65 || cove)) {
			const half = step * 0.5
			const next = x + CELLS * half
			const down = z + CELLS * half
			patch(x, z, half, visible)
			patch(next, z, half, visible)
			patch(x, down, half, visible)
			patch(next, down, half, visible)
			return
		}
		if (cove && step === 1) return
		const tile = obtain(`${x}:${z}:${step}`, () => ({count: GRID, wet: elevation(country, values, x, z, step)}))
		if (d < 48) shade[shade.length] = tile
		if (!visible(a + size / 2, b + size / 2, size * 0.72)) return
		terrain[terrain.length] = tile
		if (tile.wet) rivers[rivers.length] = tile
		if (d < 23) grass[grass.length] = tile
	}
	function draw(pass: GPURenderPassEncoder, program: GPURenderPipeline, tiles: readonly Tile[], vertices: number) {
		pass.setPipeline(program)
		for (const tile of tiles) {
			pass.setVertexBuffer(0, tile.buffer)
			if (vertices === 0) pass.drawIndexed(indices.length)
			else pass.draw(vertices, tile.count)
		}
	}
	return {
		destroy() {
			for (const tile of [...bank, ...MutableHashMap.values(cache)]) {
				tile.buffer.destroy()
				engine.stats.addBuffer(-tile.buffer.size)
			}
			order.destroy()
			engine.stats.addBuffer(-order.size)
		},
		draw(
			pass: GPURenderPassEncoder,
			programs: {
				readonly blade: GPURenderPipeline
				readonly earth: GPURenderPipeline
				readonly object: GPURenderPipeline
				readonly river: GPURenderPipeline
			}
		) {
			pass.setIndexBuffer(order, 'uint16')
			draw(pass, programs.earth, terrain, 0)
			draw(pass, programs.river, rivers, 0)
			draw(pass, programs.object, trees, 72)
			draw(pass, programs.blade, grass, 36)
		},
		shadow(pass: GPURenderPassEncoder, earth: GPURenderPipeline, object: GPURenderPipeline) {
			pass.setIndexBuffer(order, 'uint16')
			draw(pass, earth, shade, 0)
			draw(pass, object, shadeTrees, 72)
		},
		step(x: number, z: number, view: Float32Array) {
			for (const batch of [terrain, rivers, grass, trees, shade, shadeTrees]) batch.length = 0
			eye.tick += 1
			eye.x = x
			eye.z = z
			function visible(u: number, v: number, r: number) {
				const dx = u - x
				const dz = v - z
				const depth = f32(view, 3) * dx + f32(view, 11) * dz
				const side = f32(view, 0) * dx + f32(view, 8) * dz
				return (
					Math.abs(side) <= depth + r * (1 + Math.hypot(f32(view, 0), f32(view, 8))) + 12 + Math.abs(f32(view, 7)) * 120
				)
			}
			const i = Math.floor(x / (SIDE * ROOT))
			const j = Math.floor(z / (SIDE * ROOT))
			forRange(i - 3, i + 4, a => forRange(j - 3, j + 4, b => patch(a * CELLS * ROOT, b * CELLS * ROOT, ROOT, visible)))
			const u = Math.floor(x / FIELD)
			const v = Math.floor(z / FIELD)
			forRange(0, 121, k => {
				const a = u - 5 + (k % 11)
				const b = v - 5 + Math.floor(k / 11)
				const d = distance(a * FIELD, b * FIELD, FIELD)
				if (d > 172) return
				const tile = obtain(`g:${a}:${b}`, () => {
					const count = {n: 0}

					for (const item of country.field(a, b).features) {
						structure(
							item.solid,
							item.seed,
							country.map.read(item.solid.centre.x, item.solid.centre.z, 'snow'),
							piece => {
								values.set(piece, count.n * STRIDE)
								count.n += 1
							}
						)
					}
					return {count: count.n, wet: false}
				})
				if (tile.count === 0) return
				if (d < 48) shadeTrees[shadeTrees.length] = tile
				if (visible(a * FIELD + 20, b * FIELD + 20, 36)) trees[trees.length] = tile
			})
			MutableHashMap.forEach(cache, (tile, key) => {
				if (tile.last !== eye.tick) {
					MutableHashMap.remove(cache, key)
					bank[bank.length] = tile
				}
			})
			return larger(Math.abs(x), Math.abs(z)) < 190
		}
	}
}
